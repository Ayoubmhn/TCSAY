import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, NotFoundException, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { EmailKind, MatchStatus, PointKind, Prisma, Role } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsBoolean, IsEnum, IsIn, IsInt, IsNotEmpty, Max, Min, IsOptional, IsString, IsUUID, Matches, MaxLength, ValidateIf } from 'class-validator';
import { AccessService } from '../access/access.service';
import { AuditService } from '../audit/audit.service';
import { AuthUser, can, CurrentUser, Roles } from '../auth/auth-user';
import { dayFromIso, isoDay } from '../common/dates';
import { fullName } from '../common/rules';
import { PrismaService } from '../prisma/prisma.service';
import { ReservationsService } from '../reservations/reservations.service';
import { TBD, TournamentsService } from '../tournaments/tournaments.service';
import { randomBytes } from 'node:crypto';
import { ExternalPlayersService } from './external-players';
import { AnnotatedPoint, computeMatch, matchStats, MatchFormat, PointInput, scoreLine, Side } from './score-engine';

const KINDS = ['INTERNAL', 'FRIENDLY', 'TOURNAMENT'] as const;
export const MATCH_KIND_LABEL: Record<(typeof KINDS)[number], string> = { INTERNAL: 'Match interne', FRIENDLY: 'Match amical', TOURNAMENT: 'Tournoi' };
const SHOTS = ['Coup droit', 'Revers', 'Service', 'Retour', 'Volée', 'Smash', 'Amorti', 'Lob', 'Passing'];

class CreateMatchDto {
  @IsIn(KINDS)
  kind: (typeof KINDS)[number];

  @IsOptional() @IsString() @MaxLength(80) title?: string;

  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  date: string;

  @IsOptional() @IsString() @MaxLength(40) court?: string;

  /** Réserver le terrain (direction, entraîneur) : le créneau apparaît dans le planning des terrains. */
  @IsOptional() @IsUUID() courtId?: string;
  @ValidateIf((o: CreateMatchDto) => Boolean(o.courtId)) @Matches(/^\d{2}:\d{2}$/, { message: 'Heure du match (HH:MM) obligatoire pour réserver le terrain.' }) time?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(60) @Max(240) duration?: number;

  @IsOptional() @IsUUID() playerAId?: string;
  @ValidateIf((o: CreateMatchDto) => !o.playerAId && !o.playerAExternalId) @IsString() @IsNotEmpty({ message: 'Joueur A obligatoire.' }) @MaxLength(80) playerAName?: string;
  @IsOptional() @IsUUID() playerBId?: string;
  @ValidateIf((o: CreateMatchDto) => !o.playerBId && !o.playerBExternalId) @IsString() @IsNotEmpty({ message: 'Joueur B obligatoire.' }) @MaxLength(80) playerBName?: string;

  /** Joueur extérieur déjà connu (liste « Joueurs extérieurs ») ; sinon le nom saisi crée la fiche. */
  @IsOptional() @IsUUID() playerAExternalId?: string;
  @IsOptional() @IsUUID() playerBExternalId?: string;

  /** Qui voit le résultat : tout le club, ou les concernés (défaut pour un match créé par une famille). */
  @IsOptional() @IsIn(['CLUB', 'CONCERNED']) visibility?: 'CLUB' | 'CONCERNED';
  /** Lien de suivi sans compte pour une famille hors club. */
  @IsOptional() @IsBoolean() share?: boolean;

  @Type(() => Number) @IsIn([2, 3]) setsToWin: number;
  @Type(() => Number) @IsIn([4, 6]) games: number;
  @IsBoolean() tiebreak: boolean;
  @IsBoolean() superTB: boolean;
  @IsBoolean() noAd: boolean;
}

class StartDto {
  @Type(() => Number)
  @IsIn([0, 1], { message: 'Choisissez qui sert en premier.' })
  firstServer: Side;
}

class PointDto {
  @Type(() => Number) @IsIn([0, 1]) winner: Side;
  @IsBoolean() firstIn: boolean;
  @IsOptional() @IsEnum(PointKind) kind?: PointKind;
  @IsOptional() @IsIn(SHOTS) shot?: string;
}

class ReasonDto {
  @IsString()
  @IsNotEmpty({ message: 'Motif obligatoire.' })
  @MaxLength(200)
  reason: string;
}

class ListQuery {
  @IsOptional() @IsEnum(MatchStatus) status?: MatchStatus;
  @IsOptional() @IsUUID() playerId?: string;
}

class VisibilityDto {
  @IsIn(['CLUB', 'CONCERNED']) visibility: 'CLUB' | 'CONCERNED';
}

class PlayerQuery {
  @IsOptional() @IsUUID() playerId?: string;
}

type MatchRow = Prisma.MatchGetPayload<{ include: { points: true; createdBy: { select: { firstName: true; lastName: true } } } }>;

const formatOf = (m: { setsToWin: number; games: number; tiebreak: boolean; superTB: boolean; noAd: boolean }): MatchFormat => ({
  setsToWin: m.setsToWin,
  games: m.games,
  tiebreak: m.tiebreak,
  superTB: m.superTB,
  noAd: m.noAd,
});
const inputsOf = (m: MatchRow): PointInput[] =>
  [...m.points].sort((a, b) => a.seq - b.seq).map((p) => ({ winner: p.winner as Side, firstIn: p.firstIn, kind: p.kind, shot: p.shot }));

/** Au-delà de 15 minutes entre deux points saisis : interruption (pluie, pause), pas un point. */
const PAUSE_SEC = 15 * 60;

/**
 * Durées en secondes, d'après l'heure de chaque point saisi : match (début → fin), chaque set (fin du set précédent →
 * dernier point du set), temps moyen et point le plus long (temps entre deux points saisis, interruptions exclues).
 */
function timing(m: MatchRow, points: AnnotatedPoint[]) {
  if (!m.startedAt) return null;
  const at = new Map(m.points.map((p) => [p.seq, p.createdAt.getTime()]));
  const start = m.startedAt.getTime();
  const end = m.finishedAt?.getTime() ?? (m.status === MatchStatus.LIVE ? Date.now() : (at.get(points.at(-1)?.seq ?? -1) ?? start));
  const sets: { set: number; seconds: number }[] = [];
  let from = start;
  let prev = start;
  let longest: { seconds: number; seq: number; set: number; game: string } | null = null;
  const gaps: number[] = [];
  points.forEach((p, i) => {
    const t = at.get(p.seq) ?? prev;
    const gap = Math.round((t - prev) / 1000);
    if (gap > 0 && gap <= PAUSE_SEC) {
      gaps.push(gap);
      if (!longest || gap > longest.seconds) longest = { seconds: gap, seq: p.seq, set: p.set, game: p.game };
    }
    const last = points[i + 1]?.set !== p.set;
    if (last) {
      sets.push({ set: p.set, seconds: Math.max(0, Math.round(((points[i + 1] ? t : m.status === MatchStatus.LIVE ? end : t) - from) / 1000)) });
      from = t;
    }
    prev = t;
  });
  return {
    match: Math.max(0, Math.round((end - start) / 1000)),
    sets,
    averagePoint: gaps.length ? Math.round(gaps.reduce((a, b) => a + b, 0) / gaps.length) : null,
    longestPoint: longest,
  };
}

/** Jeton d'un lien sans compte : 16 octets aléatoires, impossible à deviner. */
export const shareToken = () => randomBytes(16).toString('base64url');

/** Une partie se rejoue après 30 minutes : au-delà, seule la direction corrige un match terminé. */
const UNDO_AFTER_END_MIN = 30;

/**
 * Matchs suivis point par point : tous les acteurs du club consultent (liste, score en direct, statistiques) ;
 * tout acteur crée un match (spectateur compris) et en saisit les points ; l'entraîneur des joueurs et la direction
 * (« matches.manage ») saisissent aussi.
 * Le score et les statistiques sont recalculés depuis les points (moteur score-engine).
 */
@ApiTags('Matchs')
@ApiBearerAuth()
@Controller('matches')
export class MatchesController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly tournaments: TournamentsService,
    private readonly reservations: ReservationsService,
    private readonly externals: ExternalPlayersService,
  ) {}

  /**
   * Saisie des points : le créateur du match (tout acteur, même simple spectateur) ; l'entraîneur de l'un des joueurs ;
   * la direction avec « matches.manage ».
   */
  private async assertScorer(user: AuthUser, m: { createdById: string; playerAId: string | null; playerBId: string | null; refereeUserId?: string | null }) {
    if (m.createdById === user.id) return;
    if (m.refereeUserId && m.refereeUserId === user.id) return;
    if (user.role === Role.ADMIN && can(user, 'matches.manage')) return;
    if (user.role === Role.COACH && (await this.coachesOne(user, [m.playerAId, m.playerBId]))) return;
    throw new ForbiddenException('Seul l’arbitre, le créateur du match, l’entraîneur des joueurs ou la direction saisit les points.');
  }

  private async coachesOne(user: AuthUser, ids: (string | null)[]) {
    const players = ids.filter((x): x is string => Boolean(x));
    if (!players.length || !user.coachId) return false;
    const season = await this.access.activeSeason();
    const n = await this.prisma.groupMember.count({
      where: {
        enrollment: { playerId: { in: players }, seasonId: season.id },
        group: { archivedAt: null, slots: { some: { coaches: { some: { coachId: user.coachId } } } } },
      },
    });
    return n > 0;
  }

  /**
   * Qui voit quoi. Matchs de tournoi : réglages du tournoi (résultats publics ou réservés, direct ou à la fin).
   * Autres matchs : « Tout le club » ou « Les concernés » (joueurs, familles, entraîneurs des joueurs, arbitre,
   * créateur, direction) ; un match réservé n'apparaît pas pour les autres.
   */
  private async seer(user: AuthUser) {
    const own = user.role === Role.PARENT || user.role === Role.PLAYER ? await this.access.ownPlayerIds(user) : [];
    const manage = user.role === Role.ADMIN && (can(user, 'matches.manage') || can(user, 'tournaments.manage'));
    const cache = new Map<string, { resultsPublic: boolean; liveScoring: boolean } | null>();
    return async (m: { tournamentId: string | null; playerAId: string | null; playerBId: string | null; refereeUserId: string | null; visibility?: string; createdById?: string }) => {
      if (!m.tournamentId) {
        if (m.visibility !== 'CONCERNED') return { result: true, live: true, visible: true };
        const concerned =
          manage ||
          m.createdById === user.id ||
          m.refereeUserId === user.id ||
          Boolean((m.playerAId && own.includes(m.playerAId)) || (m.playerBId && own.includes(m.playerBId))) ||
          (user.role === Role.COACH && (await this.coachesOne(user, [m.playerAId, m.playerBId])));
        return { result: concerned, live: concerned, visible: concerned };
      }
      if (!cache.has(m.tournamentId)) cache.set(m.tournamentId, await this.prisma.tournament.findUnique({ where: { id: m.tournamentId }, select: { resultsPublic: true, liveScoring: true } }));
      const t = cache.get(m.tournamentId);
      return { ...(t ? this.tournaments.visibility(t, m, { manage, user, own }) : { result: true, live: true }), visible: true };
    };
  }

  private async load(id: string): Promise<MatchRow> {
    const m = await this.prisma.match.findUnique({
      where: { id },
      include: { points: true, createdBy: { select: { firstName: true, lastName: true } } },
    });
    if (!m) throw new NotFoundException('Match introuvable.');
    return m;
  }

  private summary(m: MatchRow | Prisma.MatchGetPayload<{ include: { points: true } }>, v: { result: boolean; live: boolean } = { result: true, live: true }) {
    const state = m.firstServer === null ? null : computeMatch(formatOf(m), m.firstServer as Side, inputsOf(m as MatchRow));
    const liveOk = m.status !== MatchStatus.LIVE || (v.live && v.result);
    return {
      id: m.id,
      kind: m.kind,
      kindLabel: MATCH_KIND_LABEL[m.kind as keyof typeof MATCH_KIND_LABEL] ?? m.kind,
      title: m.title,
      date: isoDay(m.date),
      court: m.court,
      playerA: { id: m.playerAId, name: m.playerAName },
      playerB: { id: m.playerBId, name: m.playerBName },
      format: formatOf(m),
      status: m.status,
      winner: v.result ? m.winner : null,
      score: !v.result || !liveOk ? null : m.status === MatchStatus.LIVE && state ? scoreLine(state) : m.score,
      live: liveOk && m.status === MatchStatus.LIVE && state ? { point: state.point, server: state.server, tiebreak: state.tiebreak } : null,
      // Résultat réservé aux concernés, ou direct désactivé : affiché « Résultat non public » / « Résultat à la fin du match ».
      hidden: !v.result ? 'private' : !liveOk ? 'after' : null,
      referee: m.refereeUserId || m.refereeName ? { userId: m.refereeUserId, name: m.refereeName } : null,
      endReason: m.endReason,
      visibility: m.tournamentId ? 'TOURNAMENT' : m.visibility,
    };
  }

  /** Joueurs du club sélectionnables pour un match (inscrits cette saison, noms seulement), pour tous les acteurs. */
  @Get('players')
  @Roles(Role.ADMIN, Role.COACH, Role.PARENT, Role.PLAYER)
  async players() {
    const season = await this.access.activeSeason();
    const rows = await this.prisma.player.findMany({
      where: {
        archivedAt: null,
        enrollments: { some: { seasonId: season.id } },
      },
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
      select: { id: true, firstName: true, lastName: true },
    });
    return rows.map((p) => ({ id: p.id, name: `${p.firstName} ${p.lastName}`.trim() }));
  }

  /** Liste : en cours, à venir et terminés (90 derniers jours), ou les matchs d'un joueur. Tous les acteurs. */
  @Get()
  @Roles(Role.ADMIN, Role.COACH, Role.PARENT, Role.PLAYER)
  async list(@CurrentUser() user: AuthUser, @Query() q: ListQuery) {
    const since = new Date(Date.now() - 90 * 86_400_000);
    const rows = await this.prisma.match.findMany({
      where: {
        ...(q.status ? { status: q.status } : {}),
        ...(q.playerId ? { OR: [{ playerAId: q.playerId }, { playerBId: q.playerId }] } : { OR: [{ status: { in: [MatchStatus.LIVE, MatchStatus.SCHEDULED] } }, { date: { gte: since } }] }),
        // Matchs de tournoi dont les joueurs ne sont pas encore connus : visibles dans le tableau du tournoi seulement.
        NOT: [{ playerAName: { startsWith: TBD } }, { playerBName: { startsWith: TBD } }],
        // Tableau d'un tournoi pas encore publié : invisible dans la liste.
        AND: [{ OR: [{ tournamentId: null }, { tournament: { drawPublished: true } }] }],
      },
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
      take: 100,
      include: { points: true },
    });
    const see = await this.seer(user);
    const out = [];
    for (const m of rows) {
      const v = await see(m);
      if (v.visible) out.push(this.summary(m, v));
    }
    return out;
  }

  /** Détail : score courant, sets, statistiques (match et par set), points annotés (point par point). */
  @Get(':id')
  @Roles(Role.ADMIN, Role.COACH, Role.PARENT, Role.PLAYER)
  async detail(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    const m = await this.load(id);
    const state = m.firstServer === null ? null : computeMatch(formatOf(m), m.firstServer as Side, inputsOf(m));
    let canScore = false;
    try {
      await this.assertScorer(user, m);
      canScore = true;
    } catch {
      canScore = false;
    }
    const setsPlayed = state ? [...new Set(state.points.map((p) => p.set))] : [];
    // Arbitre ou marqueur : tout voir ; sinon réglages du tournoi (résultat réservé, pas de direct).
    const v = canScore ? { result: true, live: true, visible: true } : await (await this.seer(user))(m);
    if (!v.visible) throw new ForbiddenException('Match réservé aux joueurs concernés, à leurs familles et à leurs entraîneurs.');
    const open = v.result && (m.status !== MatchStatus.LIVE || v.live);
    return {
      ...this.summary(m, v),
      scorer: `${m.createdBy.firstName} ${m.createdBy.lastName}`.trim(),
      canScore,
      // Lien de suivi (famille hors club) : montré à ceux qui saisissent.
      shareToken: canScore ? m.shareToken : null,
      state: open && state && {
        sets: state.sets,
        setsWon: state.setsWon,
        point: state.point,
        server: state.server,
        tiebreak: state.tiebreak,
        breakPoint: state.breakPoint,
        decisivePoint: state.decisivePoint,
      },
      stats: open && state ? { all: matchStats(state.points), sets: setsPlayed.map((s) => ({ set: s, stats: matchStats(state.points, s) })) } : null,
      points: open ? (state?.points ?? []) : [],
      timing: open && state ? timing(m, state.points) : null,
    };
  }

  @Post()
  @Roles(Role.ADMIN, Role.COACH, Role.PARENT, Role.PLAYER)
  async create(@CurrentUser() user: AuthUser, @Body() dto: CreateMatchDto) {
    if (dto.playerAId && dto.playerAId === dto.playerBId) throw new BadRequestException('Deux joueurs différents.');
    const ids = [dto.playerAId, dto.playerBId].filter((x): x is string => Boolean(x));
    const players = await this.prisma.player.findMany({ where: { id: { in: ids }, archivedAt: null }, select: { id: true, firstName: true, lastName: true } });
    if (players.length !== ids.length) throw new NotFoundException('Joueur introuvable.');
    const nameOf = (id?: string, fallback?: string) => {
      const p = players.find((x) => x.id === id);
      return p ? `${p.firstName} ${p.lastName}`.trim() : (fallback ?? '').trim();
    };
    if (dto.superTB && !dto.tiebreak) dto.tiebreak = true;
    // Adversaires hors club : fiche « Joueurs extérieurs » retrouvée ou créée (pas de doublon).
    const extA = dto.playerAId ? null : await this.externals.resolve(user.id, { id: dto.playerAExternalId, text: dto.playerAName });
    const extB = dto.playerBId ? null : await this.externals.resolve(user.id, { id: dto.playerBExternalId, text: dto.playerBName });
    if (extA && extB && extA.id === extB.id) throw new BadRequestException('Deux joueurs différents.');
    const family = user.role === Role.PARENT || user.role === Role.PLAYER;
    // Terrain réservé (direction, entraîneur) : créneau bloqué, visible dans le planning.
    let booking: Awaited<ReturnType<ReservationsService['blockForMatch']>> | null = null;
    if (dto.courtId) {
      if (user.role !== Role.ADMIN && user.role !== Role.COACH) throw new ForbiddenException('Réservez le terrain depuis « Réserver un terrain ».');
      booking = await this.reservations.blockForMatch(user, { courtId: dto.courtId, date: dto.date, time: dto.time!, duration: dto.duration ?? 90 });
    }
    const m = await this.prisma.match.create({
      data: {
        kind: dto.kind,
        title: dto.title?.trim() || null,
        date: dayFromIso(dto.date),
        court: booking?.court ?? (dto.court?.trim() || null),
        scheduledAt: booking?.start ?? null,
        reservationId: booking?.id ?? null,
        playerAId: dto.playerAId ?? null,
        playerAName: extA?.label ?? nameOf(dto.playerAId, dto.playerAName),
        playerBId: dto.playerBId ?? null,
        playerBName: extB?.label ?? nameOf(dto.playerBId, dto.playerBName),
        externalAId: extA?.id ?? null,
        externalBId: extB?.id ?? null,
        visibility: dto.visibility ?? (family ? 'CONCERNED' : 'CLUB'),
        shareToken: dto.share ? shareToken() : null,
        setsToWin: dto.setsToWin,
        games: dto.games,
        tiebreak: dto.tiebreak,
        superTB: dto.superTB,
        noAd: dto.noAd,
        createdById: user.id,
      },
    });
    await this.audit.log(user.id, { action: 'Match créé', entity: 'Match', entityId: m.id, target: `${m.playerAName} – ${m.playerBName}`, after: `${MATCH_KIND_LABEL[dto.kind]} · ${booking?.label ?? dto.date}` });
    return { id: m.id };
  }

  /** Lancer le match : qui sert en premier ; notification aux familles des joueurs du club. */
  @Post(':id/start')
  @Roles(Role.ADMIN, Role.COACH, Role.PARENT, Role.PLAYER)
  async start(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: StartDto) {
    const m = await this.load(id);
    await this.assertScorer(user, m);
    if (m.status !== MatchStatus.SCHEDULED) throw new BadRequestException('Match déjà lancé.');
    if (m.playerAName.startsWith(TBD) || m.playerBName.startsWith(TBD)) throw new BadRequestException('Tournoi : les deux joueurs de ce match ne sont pas encore connus.');
    await this.prisma.match.update({ where: { id }, data: { firstServer: dto.firstServer, status: MatchStatus.LIVE, startedAt: new Date() } });
    await this.notify(m, `Match en cours : ${m.playerAName} – ${m.playerBName}`, 'Suivez le score en direct dans Matchs.');
    return { ok: true };
  }

  /** Saisir un point (dans l'ordre) ; le match se termine tout seul au dernier point. */
  @Post(':id/points')
  @Roles(Role.ADMIN, Role.COACH, Role.PARENT, Role.PLAYER)
  async point(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PointDto) {
    const m = await this.load(id);
    await this.assertScorer(user, m);
    if (m.status !== MatchStatus.LIVE || m.firstServer === null) throw new BadRequestException('Le match n’est pas en cours.');
    const kind = dto.kind ?? PointKind.NONE;
    const before = computeMatch(formatOf(m), m.firstServer as Side, inputsOf(m));
    if (kind === PointKind.ACE && dto.winner !== before.server) throw new BadRequestException('Un ace est gagné par le serveur.');
    if (kind === PointKind.DF && (dto.winner === before.server || dto.firstIn)) throw new BadRequestException('Une double faute est perdue par le serveur, sur 2e balle.');
    const seq = m.points.length;
    await this.prisma.matchPoint.create({
      data: { matchId: id, seq, winner: dto.winner, firstIn: dto.firstIn, kind, shot: dto.shot ?? null, createdById: user.id },
    });
    const state = computeMatch(formatOf(m), m.firstServer as Side, [...inputsOf(m), { winner: dto.winner, firstIn: dto.firstIn, kind, shot: dto.shot }]);
    if (state.winner !== null) await this.finish(user, m, state.winner, scoreLine(state), matchStats(state.points));
    return { finished: state.winner !== null, score: scoreLine(state) };
  }

  private async finish(user: AuthUser, m: MatchRow, winner: Side, score: string, stats: unknown) {
    await this.prisma.match.update({
      where: { id: m.id },
      data: { status: MatchStatus.FINISHED, winner, score, stats: stats as Prisma.InputJsonValue, finishedAt: new Date(), version: { increment: 1 } },
    });
    const name = winner === 0 ? m.playerAName : m.playerBName;
    await this.audit.log(user.id, { action: 'Match terminé', entity: 'Match', entityId: m.id, target: `${m.playerAName} – ${m.playerBName}`, after: `${name} gagne ${score}` });
    await this.notify(m, `Match terminé : ${name} gagne ${score}`, `${m.playerAName} – ${m.playerBName}. Statistiques dans Matchs.`);
    await this.tournaments.afterMatch(m.id);
  }

  /** Annuler le dernier point (erreur de saisie). Match terminé : seulement dans les 30 minutes, sinon la direction. */
  @Delete(':id/points/last')
  @Roles(Role.ADMIN, Role.COACH, Role.PARENT, Role.PLAYER)
  async undo(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    const m = await this.load(id);
    await this.assertScorer(user, m);
    if (!m.points.length) throw new BadRequestException('Aucun point à annuler.');
    if (m.status === MatchStatus.ABANDONED || m.status === MatchStatus.SCHEDULED) throw new BadRequestException('Match non en cours.');
    if (m.status === MatchStatus.FINISHED) {
      const late = !m.finishedAt || Date.now() - m.finishedAt.getTime() > UNDO_AFTER_END_MIN * 60_000;
      if (late && !(user.role === Role.ADMIN && can(user, 'matches.manage'))) throw new BadRequestException('Match terminé depuis plus de 30 minutes : correction par la direction.');
    }
    if (m.status === MatchStatus.FINISHED) await this.tournaments.beforeReopen(m);
    const last = m.points.reduce((a, b) => (a.seq > b.seq ? a : b));
    await this.prisma.$transaction([
      this.prisma.matchPoint.delete({ where: { id: last.id } }),
      ...(m.status === MatchStatus.FINISHED
        ? [this.prisma.match.update({ where: { id }, data: { status: MatchStatus.LIVE, winner: null, score: null, stats: Prisma.DbNull, finishedAt: null } })]
        : []),
    ]);
    if (m.status === MatchStatus.FINISHED) {
      await this.audit.log(user.id, { action: 'Match rouvert (point annulé)', entity: 'Match', entityId: id, target: `${m.playerAName} – ${m.playerBName}`, before: m.score ?? undefined });
    }
    return { ok: true };
  }

  /** Abandon ou annulation (motif obligatoire) ; le score atteint est conservé. */
  @Post(':id/abandon')
  @Roles(Role.ADMIN, Role.COACH, Role.PARENT, Role.PLAYER)
  async abandon(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReasonDto) {
    const m = await this.load(id);
    await this.assertScorer(user, m);
    if (m.status === MatchStatus.FINISHED || m.status === MatchStatus.ABANDONED) throw new BadRequestException('Match déjà terminé.');
    const state = m.firstServer === null ? null : computeMatch(formatOf(m), m.firstServer as Side, inputsOf(m));
    await this.prisma.match.update({
      where: { id },
      data: {
        status: MatchStatus.ABANDONED,
        endReason: dto.reason.trim(),
        score: state ? scoreLine(state) || null : null,
        stats: state ? (matchStats(state.points) as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
        finishedAt: new Date(),
      },
    });
    // Match annulé avant de commencer (hors tournoi) : le terrain réservé est libéré.
    if (m.status === MatchStatus.SCHEDULED && m.reservationId && m.kind !== 'TOURNAMENT') {
      await this.prisma.reservation.updateMany({
        where: { id: m.reservationId, activeKey: { not: null }, endTime: { gt: new Date() } },
        data: { activeKey: null, cancelledAt: new Date(), cancelledById: user.id, cancelReason: `Match annulé : ${dto.reason.trim()}` },
      });
    }
    await this.audit.log(user.id, { action: m.status === MatchStatus.SCHEDULED ? 'Match annulé' : 'Match abandonné', entity: 'Match', entityId: id, target: `${m.playerAName} – ${m.playerBName}`, reason: dto.reason });
    return { ok: true };
  }

  /** Qui voit le résultat (hors tournoi) : créateur, arbitre, entraîneur des joueurs, direction. */
  @Post(':id/visibility')
  @Roles(Role.ADMIN, Role.COACH, Role.PARENT, Role.PLAYER)
  async setVisibility(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: VisibilityDto) {
    const m = await this.load(id);
    await this.assertScorer(user, m);
    if (m.tournamentId) throw new BadRequestException('Match de tournoi : la visibilité se règle sur le tournoi.');
    await this.prisma.match.update({ where: { id }, data: { visibility: dto.visibility } });
    await this.audit.log(user.id, { action: 'Visibilité du match', entity: 'Match', entityId: id, target: `${m.playerAName} – ${m.playerBName}`, before: m.visibility, after: dto.visibility });
    return { ok: true };
  }

  /**
   * Lien de suivi sans compte (famille d'un joueur hors club) : ce match seulement, lecture seule, valable jusqu'à 48 h
   * après la fin. Un nouveau lien remplace l'ancien ; « DELETE » le coupe.
   */
  @Post(':id/share')
  @Roles(Role.ADMIN, Role.COACH, Role.PARENT, Role.PLAYER)
  async share(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    const m = await this.load(id);
    await this.assertScorer(user, m);
    const token = shareToken();
    await this.prisma.match.update({ where: { id }, data: { shareToken: token } });
    await this.audit.log(user.id, { action: 'Lien de suivi du match créé', entity: 'Match', entityId: id, target: `${m.playerAName} – ${m.playerBName}` });
    return { token };
  }

  @Delete(':id/share')
  @Roles(Role.ADMIN, Role.COACH, Role.PARENT, Role.PLAYER)
  async unshare(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    const m = await this.load(id);
    await this.assertScorer(user, m);
    await this.prisma.match.update({ where: { id }, data: { shareToken: null } });
    await this.audit.log(user.id, { action: 'Lien de suivi du match coupé', entity: 'Match', entityId: id, target: `${m.playerAName} – ${m.playerBName}` });
    return { ok: true };
  }

  /**
   * Historique complet d'un joueur (toutes saisons) : bilan, titres, face à face, derniers matchs avec leur visibilité.
   * Toujours complet pour le joueur, sa famille, ses entraîneurs et la direction.
   */
  @Get('player/history')
  @Roles(Role.ADMIN, Role.COACH, Role.PARENT, Role.PLAYER)
  async history(@CurrentUser() user: AuthUser, @Query() q: PlayerQuery) {
    let playerId: string;
    if (user.role === Role.PARENT || user.role === Role.PLAYER) playerId = await this.access.resolvePlayer(user, q.playerId);
    else {
      if (!q.playerId) throw new BadRequestException('Précisez le joueur.');
      playerId = q.playerId;
      if (user.role === Role.COACH && !(await this.coachesOne(user, [playerId]))) throw new ForbiddenException('Joueur hors de vos groupes.');
      if (user.role === Role.ADMIN && !can(user, 'matches.manage') && !can(user, 'tournaments.manage') && !can(user, 'players.manage')) throw new ForbiddenException('Autorisation manquante.');
    }
    const p = await this.prisma.player.findUnique({ where: { id: playerId }, select: { firstName: true, lastName: true } });
    if (!p) throw new NotFoundException('Joueur introuvable.');
    const rows = await this.prisma.match.findMany({
      where: { status: { in: [MatchStatus.FINISHED, MatchStatus.ABANDONED] }, OR: [{ playerAId: playerId }, { playerBId: playerId }] },
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
      select: { id: true, date: true, kind: true, title: true, score: true, winner: true, status: true, endReason: true, visibility: true, tournamentId: true, playerAId: true, playerBId: true, playerAName: true, playerBName: true, externalAId: true, externalBId: true, tournament: { select: { resultsPublic: true, publicSlug: true } } },
    });
    const h2h = new Map<string, { name: string; club: boolean; wins: number; losses: number }>();
    let wins = 0;
    let losses = 0;
    const list = rows.map((m) => {
      const side: Side = m.playerAId === playerId ? 0 : 1;
      const oppName = side === 0 ? m.playerBName : m.playerAName;
      const oppKey = (side === 0 ? (m.playerBId ?? m.externalBId) : (m.playerAId ?? m.externalAId)) ?? oppName;
      const won = m.status === MatchStatus.FINISHED ? m.winner === side : null;
      if (won !== null) {
        won ? wins++ : losses++;
        const x = h2h.get(oppKey) ?? { name: oppName, club: Boolean(side === 0 ? m.playerBId : m.playerAId), wins: 0, losses: 0 };
        won ? x.wins++ : x.losses++;
        h2h.set(oppKey, x);
      }
      return {
        id: m.id,
        date: isoDay(m.date),
        opponent: oppName,
        won,
        score: m.score,
        abandoned: m.status === MatchStatus.ABANDONED,
        title: m.title ?? MATCH_KIND_LABEL[m.kind as keyof typeof MATCH_KIND_LABEL] ?? m.kind,
        // Qui peut voir ce match : public (lien du tournoi), club, ou concernés.
        visibility: m.tournament ? (m.tournament.publicSlug ? 'PUBLIC' : m.tournament.resultsPublic ? 'CLUB' : 'CONCERNED') : m.visibility,
      };
    });
    const titles = await this.prisma.tournament.count({ where: { status: 'FINISHED', winnerName: fullName(p).trim(), entries: { some: { playerId } } } });
    return {
      player: fullName(p).trim(),
      played: wins + losses,
      wins,
      losses,
      titles,
      headToHead: [...h2h.values()].sort((a, b) => b.wins + b.losses - (a.wins + a.losses)).slice(0, 8),
      matches: list.slice(0, 40),
    };
  }

  /** Bilan des matchs d'un joueur (saison) : victoires, défaites, statistiques cumulées. Famille, entraîneur, direction. */
  @Get('player/summary')
  @Roles(Role.ADMIN, Role.COACH, Role.PARENT, Role.PLAYER)
  async playerSummary(@CurrentUser() user: AuthUser, @Query() q: PlayerQuery) {
    const playerId = user.role === Role.PARENT || user.role === Role.PLAYER ? await this.access.resolvePlayer(user, q.playerId) : q.playerId;
    if (!playerId) throw new BadRequestException('Précisez le joueur.');
    const season = await this.access.activeSeason();
    const rows = await this.prisma.match.findMany({
      where: {
        status: MatchStatus.FINISHED,
        date: { gte: season.startDate },
        OR: [{ playerAId: playerId }, { playerBId: playerId }],
      },
      orderBy: { date: 'desc' },
      include: { points: true },
    });
    const totals = { aces: 0, doubleFaults: 0, firstIn: [0, 0], firstWon: [0, 0], secondWon: [0, 0], bpSaved: [0, 0], bpWon: [0, 0], winners: 0, unforced: 0 };
    let wins = 0;
    const add = (t: number[], r: [number, number]) => {
      t[0] += r[0];
      t[1] += r[1];
    };
    for (const m of rows) {
      const side: Side = m.playerAId === playerId ? 0 : 1;
      if (m.winner === side) wins++;
      const state = computeMatch(formatOf(m), (m.firstServer ?? 0) as Side, inputsOf(m as MatchRow));
      const s = matchStats(state.points)[side];
      totals.aces += s.aces;
      totals.doubleFaults += s.doubleFaults;
      add(totals.firstIn, s.firstServeIn);
      add(totals.firstWon, s.firstServeWon);
      add(totals.secondWon, s.secondServeWon);
      add(totals.bpSaved, s.breakPointsSaved);
      add(totals.bpWon, s.breakPointsWon);
      totals.winners += s.winners;
      totals.unforced += s.unforcedErrors;
    }
    return {
      played: rows.length,
      wins,
      losses: rows.length - wins,
      totals,
      recent: rows.slice(0, 5).map((m) => ({
        id: m.id,
        date: isoDay(m.date),
        opponent: m.playerAId === playerId ? m.playerBName : m.playerAName,
        won: m.winner === (m.playerAId === playerId ? 0 : 1),
        score: m.score,
        kind: MATCH_KIND_LABEL[m.kind as keyof typeof MATCH_KIND_LABEL] ?? m.kind,
      })),
    };
  }

  /** Notification aux parents (et aux joueurs avec compte) des joueurs du club du match. */
  private async notify(m: { id: string; playerAId: string | null; playerBId: string | null }, title: string, body: string) {
    const ids = [m.playerAId, m.playerBId].filter((x): x is string => Boolean(x));
    if (!ids.length) return;
    const [links, players] = await Promise.all([
      this.prisma.parentLink.findMany({ where: { playerId: { in: ids }, parent: { isActive: true } }, select: { parentId: true } }),
      this.prisma.player.findMany({ where: { id: { in: ids }, userId: { not: null } }, select: { userId: true } }),
    ]);
    const users = [...new Set([...links.map((l) => l.parentId), ...players.map((p) => p.userId!)])];
    if (users.length) {
      await this.prisma.notification.createMany({ data: users.map((userId) => ({ userId, kind: EmailKind.OTHER, title, body, link: `/matchs/${m.id}` })) });
    }
  }
}
