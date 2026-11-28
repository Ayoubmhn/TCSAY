import { BadRequestException, Body, ConflictException, Controller, Delete, Get, Injectable, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Prisma, Role } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';
import { AuditService } from '../audit/audit.service';
import { AuthUser, CurrentUser, Perm, Roles } from '../auth/auth-user';
import { fullName } from '../common/rules';
import { PrismaService } from '../prisma/prisma.service';

/** « Lina Haddad (CT Monastir) » → nom et club. */
export function splitClub(text: string): { name: string; club: string | null } {
  const m = /^(.*\S)\s*\(([^()]+)\)\s*$/.exec(text.trim());
  return m ? { name: m[1].trim(), club: m[2].trim() } : { name: text.trim(), club: null };
}

/** Nom affiché d'un joueur extérieur : « Prénom Nom (Club) ». */
export const externalLabel = (e: { name: string; club: string | null }) => (e.club ? `${e.name} (${e.club})` : e.name);

/** Comparaison sans accents, casse ni espaces doubles. */
export const norm = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Distance d'édition (fautes de frappe : « Sara » / « Sarah »). */
function distance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}

/** Même personne probable : noms presque identiques (2 fautes au plus) et même club (ou club inconnu). */
export function looksSame(a: { name: string; club: string | null }, b: { name: string; club: string | null }): boolean {
  const na = norm(a.name);
  const nb = norm(b.name);
  if (!na || !nb) return false;
  const clubOk = !a.club || !b.club || norm(a.club) === norm(b.club);
  return clubOk && distance(na, nb) <= Math.min(2, Math.floor(Math.max(na.length, nb.length) / 5));
}

@Injectable()
export class ExternalPlayersService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Joueur extérieur d'un match ou d'un tournoi : celui choisi (id), sinon celui qui porte exactement ce nom et ce club,
   * sinon un nouveau. Suit les fusions. Renvoie l'identifiant et le nom affiché.
   */
  async resolve(actorId: string, input: { id?: string | null; text?: string | null }): Promise<{ id: string; label: string }> {
    if (input.id) {
      let e = await this.prisma.externalPlayer.findUnique({ where: { id: input.id } });
      for (let i = 0; e?.mergedIntoId && i < 5; i++) e = await this.prisma.externalPlayer.findUnique({ where: { id: e.mergedIntoId } });
      if (!e || e.archivedAt) throw new NotFoundException('Joueur extérieur introuvable.');
      return { id: e.id, label: externalLabel(e) };
    }
    const { name, club } = splitClub(input.text ?? '');
    if (!name) throw new BadRequestException('Nom du joueur extérieur obligatoire.');
    const same = await this.prisma.externalPlayer.findMany({ where: { archivedAt: null, mergedIntoId: null, name: { equals: name, mode: 'insensitive' } } });
    const found = same.find((e) => norm(e.club ?? '') === norm(club ?? ''));
    if (found) return { id: found.id, label: externalLabel(found) };
    const e = await this.prisma.externalPlayer.create({ data: { name, club, createdById: actorId } });
    return { id: e.id, label: externalLabel(e) };
  }
}

class SearchQuery {
  @IsOptional() @IsString() @MaxLength(60) q?: string;
}

class ExternalDto {
  @IsString() @IsNotEmpty({ message: 'Nom obligatoire.' }) @MaxLength(60) name: string;
  @IsOptional() @IsString() @MaxLength(40) club?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1940) @Max(2030) birthYear?: number | null;
  @IsOptional() @Type(() => Number) @IsInt() version?: number;
}

class MergeDto {
  @IsUUID() intoId: string;
}

class AttachDto {
  @IsUUID() playerId: string;
}

const MANAGE = ['matches.manage', 'tournaments.manage'];

/**
 * Joueurs extérieurs (adversaires d'autres clubs) : nom, club, année de naissance si connue, rien d'autre.
 * Tous les acteurs les retrouvent en créant un match (pas de doublon) ; la direction corrige, fusionne les doublons,
 * rattache à un joueur du club (ses anciens matchs passent sur sa fiche) et archive (R8).
 */
@ApiTags('Matchs')
@ApiBearerAuth()
@Controller('external-players')
export class ExternalPlayersController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private async counts(ids: string[]) {
    const [a, b, t] = await Promise.all([
      this.prisma.match.groupBy({ by: ['externalAId'], where: { externalAId: { in: ids } }, _count: true, _max: { date: true } }),
      this.prisma.match.groupBy({ by: ['externalBId'], where: { externalBId: { in: ids } }, _count: true, _max: { date: true } }),
      this.prisma.tournamentEntry.groupBy({ by: ['externalPlayerId'], where: { externalPlayerId: { in: ids } }, _count: true }),
    ]);
    const out = new Map<string, { matches: number; tournaments: number; last: Date | null }>();
    const get = (id: string) => out.get(id) ?? (out.set(id, { matches: 0, tournaments: 0, last: null }), out.get(id)!);
    for (const r of a) if (r.externalAId) Object.assign(get(r.externalAId), { matches: get(r.externalAId).matches + r._count, last: r._max.date });
    for (const r of b)
      if (r.externalBId) {
        const x = get(r.externalBId);
        x.matches += r._count;
        if (r._max.date && (!x.last || r._max.date > x.last)) x.last = r._max.date;
      }
    for (const r of t) if (r.externalPlayerId) get(r.externalPlayerId).tournaments = r._count;
    return out;
  }

  /** Recherche (création d'un match) : tous les acteurs. Nom, club, année, nombre de matchs. */
  @Get()
  @Roles(Role.ADMIN, Role.COACH, Role.PARENT, Role.PLAYER)
  async search(@Query() q: SearchQuery) {
    const words = norm(q.q ?? '').split(' ').filter(Boolean);
    const rows = await this.prisma.externalPlayer.findMany({
      where: {
        archivedAt: null,
        mergedIntoId: null,
        AND: words.map((w) => ({ OR: [{ name: { contains: w, mode: Prisma.QueryMode.insensitive } }, { club: { contains: w, mode: Prisma.QueryMode.insensitive } }] })),
      },
      orderBy: { name: 'asc' },
      take: words.length ? 12 : 300,
    });
    const n = await this.counts(rows.map((r) => r.id));
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      club: r.club,
      birthYear: r.birthYear,
      label: externalLabel(r),
      playerId: r.playerId,
      version: r.version,
      matches: n.get(r.id)?.matches ?? 0,
      tournaments: n.get(r.id)?.tournaments ?? 0,
      lastMatch: n.get(r.id)?.last?.toISOString().slice(0, 10) ?? null,
    }));
  }

  /** Doublons probables (direction) : noms presque identiques, même club. */
  @Get('duplicates')
  @Perm(...MANAGE)
  async duplicates() {
    const rows = await this.prisma.externalPlayer.findMany({ where: { archivedAt: null, mergedIntoId: null, playerId: null }, orderBy: { createdAt: 'asc' }, take: 500 });
    const pairs: { a: { id: string; label: string }; b: { id: string; label: string } }[] = [];
    for (let i = 0; i < rows.length && pairs.length < 20; i++)
      for (let j = i + 1; j < rows.length && pairs.length < 20; j++)
        if (looksSame(rows[i], rows[j])) pairs.push({ a: { id: rows[i].id, label: externalLabel(rows[i]) }, b: { id: rows[j].id, label: externalLabel(rows[j]) } });
    return pairs;
  }

  @Post()
  @Roles(Role.ADMIN, Role.COACH, Role.PARENT, Role.PLAYER)
  async create(@CurrentUser() user: AuthUser, @Body() dto: ExternalDto) {
    const name = dto.name.trim();
    const club = dto.club?.trim() || null;
    const same = await this.prisma.externalPlayer.findMany({ where: { archivedAt: null, mergedIntoId: null, name: { equals: name, mode: 'insensitive' } } });
    const found = same.find((e) => norm(e.club ?? '') === norm(club ?? ''));
    if (found) return { id: found.id, label: externalLabel(found) };
    const e = await this.prisma.externalPlayer.create({ data: { name, club, birthYear: dto.birthYear ?? null, createdById: user.id } });
    return { id: e.id, label: externalLabel(e) };
  }

  /** Correction (direction) : nom et club recopiés sur ses matchs (R13). */
  @Patch(':id')
  @Perm(...MANAGE)
  async update(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ExternalDto) {
    const e = await this.prisma.externalPlayer.findUnique({ where: { id } });
    if (!e || e.archivedAt) throw new NotFoundException('Joueur extérieur introuvable.');
    if (dto.version !== undefined && dto.version !== e.version) throw new ConflictException('R13 · Fiche modifiée entre-temps par un autre compte : rechargez.');
    const next = { name: dto.name.trim(), club: dto.club?.trim() || null };
    const label = externalLabel(next);
    await this.prisma.$transaction([
      this.prisma.externalPlayer.update({ where: { id }, data: { ...next, birthYear: dto.birthYear ?? null, version: { increment: 1 } } }),
      this.prisma.match.updateMany({ where: { externalAId: id }, data: { playerAName: label } }),
      this.prisma.match.updateMany({ where: { externalBId: id }, data: { playerBName: label } }),
      this.prisma.tournamentEntry.updateMany({ where: { externalPlayerId: id }, data: { name: label } }),
    ]);
    await this.audit.log(user.id, { action: 'Joueur extérieur modifié', entity: 'ExternalPlayer', entityId: id, target: label, before: externalLabel(e), after: label });
    return { ok: true };
  }

  /** Fusion d'un doublon : ses matchs et inscriptions passent sur l'autre fiche, le doublon est archivé. */
  @Post(':id/merge')
  @Perm(...MANAGE)
  async merge(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: MergeDto) {
    if (id === dto.intoId) throw new BadRequestException('Choisissez une autre fiche.');
    const [from, into] = await Promise.all([this.prisma.externalPlayer.findUnique({ where: { id } }), this.prisma.externalPlayer.findUnique({ where: { id: dto.intoId } })]);
    if (!from || !into || from.archivedAt || into.archivedAt) throw new NotFoundException('Joueur extérieur introuvable.');
    const label = externalLabel(into);
    await this.prisma.$transaction([
      this.prisma.match.updateMany({ where: { externalAId: id }, data: { externalAId: into.id, playerAName: label, playerAId: into.playerId } }),
      this.prisma.match.updateMany({ where: { externalBId: id }, data: { externalBId: into.id, playerBName: label, playerBId: into.playerId } }),
      this.prisma.tournamentEntry.updateMany({ where: { externalPlayerId: id }, data: { externalPlayerId: into.id, name: label } }),
      this.prisma.externalPlayer.update({ where: { id }, data: { mergedIntoId: into.id, archivedAt: new Date(), version: { increment: 1 } } }),
    ]);
    await this.audit.log(user.id, { action: 'Joueurs extérieurs fusionnés', entity: 'ExternalPlayer', entityId: into.id, target: label, before: externalLabel(from), after: label });
    return { ok: true };
  }

  /**
   * Rattacher à un joueur du club (il s'est inscrit) : ses anciens matchs passent sur sa fiche (historique, bilan).
   * La fiche extérieure reste (archivée) pour la trace.
   */
  @Post(':id/attach')
  @Perm(...MANAGE)
  async attach(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AttachDto) {
    const [e, p] = await Promise.all([
      this.prisma.externalPlayer.findUnique({ where: { id } }),
      this.prisma.player.findUnique({ where: { id: dto.playerId }, select: { id: true, firstName: true, lastName: true, memberCode: true, archivedAt: true } }),
    ]);
    if (!e || e.archivedAt) throw new NotFoundException('Joueur extérieur introuvable.');
    if (!p || p.archivedAt) throw new NotFoundException('Joueur du club introuvable.');
    const name = fullName(p).trim();
    // Même joueur des deux côtés d'un match : impossible (il aurait joué contre lui-même).
    const clash = await this.prisma.match.count({ where: { OR: [{ externalAId: id, playerBId: p.id }, { externalBId: id, playerAId: p.id }] } });
    if (clash) throw new BadRequestException('Ce joueur du club a joué contre ce joueur extérieur : ce n’est pas la même personne.');
    await this.prisma.$transaction([
      this.prisma.match.updateMany({ where: { externalAId: id }, data: { playerAId: p.id, playerAName: name } }),
      this.prisma.match.updateMany({ where: { externalBId: id }, data: { playerBId: p.id, playerBName: name } }),
      this.prisma.externalPlayer.update({ where: { id }, data: { playerId: p.id, archivedAt: new Date(), version: { increment: 1 } } }),
    ]);
    // Inscriptions aux tournois : rattachées si le joueur n'y est pas déjà inscrit.
    const entries = await this.prisma.tournamentEntry.findMany({ where: { externalPlayerId: id } });
    for (const en of entries) {
      const dup = await this.prisma.tournamentEntry.findUnique({ where: { tournamentId_playerId: { tournamentId: en.tournamentId, playerId: p.id } } });
      if (!dup) await this.prisma.tournamentEntry.update({ where: { id: en.id }, data: { playerId: p.id, name } });
    }
    await this.audit.log(user.id, { action: 'Joueur extérieur rattaché au club', entity: 'ExternalPlayer', entityId: id, target: externalLabel(e), before: externalLabel(e), after: `${name}${p.memberCode ? ` (${p.memberCode})` : ''}` });
    return { ok: true, name };
  }

  /** Archivage (R8) : les matchs gardent son nom. */
  @Delete(':id')
  @Perm(...MANAGE)
  async archive(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    const e = await this.prisma.externalPlayer.findUnique({ where: { id } });
    if (!e || e.archivedAt) throw new NotFoundException('Joueur extérieur introuvable.');
    await this.prisma.externalPlayer.update({ where: { id }, data: { archivedAt: new Date(), version: { increment: 1 } } });
    await this.audit.log(user.id, { action: 'Joueur extérieur archivé', entity: 'ExternalPlayer', entityId: id, target: externalLabel(e) });
    return { ok: true };
  }
}
