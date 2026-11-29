import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Prisma, Role, SeasonStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsArray, IsBoolean, IsIn, IsInt, IsNotEmpty, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { AccessService } from '../access/access.service';
import { AiImportService } from '../ai/ai-import.service';
import { geminiJson, GeminiSchema } from '../ai/gemini';
import { AuditService } from '../audit/audit.service';
import { AuthUser, can, CurrentUser, Perm, Roles } from '../auth/auth-user';
import { dayFromIso, isoDay, todayIso } from '../common/dates';
import { num } from '../common/money';
import { pl } from '../common/plural';
import { fullName } from '../common/rules';
import { PrismaService } from '../prisma/prisma.service';
import { TournamentsService } from '../tournaments/tournaments.service';
import { CategoryKey, detectCategories, parseCalendar, ParsedTournament } from './calendar-parser';

/** Mots de catégorie du calendrier → paires de catégories du club. */
const PAIRS: Record<CategoryKey, string[]> = {
  LUTINS: ['J6', 'J7', 'J8'],
  POUSSINS: ['J9', 'J10'],
  BENJAMINS: ['J11', 'J12'],
  MINIMES: ['J14'],
  CADETS: ['J16'],
  JUNIORS: ['J18'],
  SENIORS: ['A1'],
  VETERANS: ['V35', 'V45'],
};

const STATUSES = ['TO_CHECK', 'PUBLISHED', 'IGNORED', 'CANCELLED'] as const;
const ENTRY_STATUS = ['REQUESTED', 'ACCEPTED', 'REGISTERED', 'REFUSED', 'WITHDRAWN', 'DONE'] as const;
const ENTRY_LABEL: Record<(typeof ENTRY_STATUS)[number], string> = {
  REQUESTED: 'Demande envoyée',
  ACCEPTED: 'Acceptée',
  REGISTERED: 'Inscrit à la fédération',
  REFUSED: 'Refusée',
  WITHDRAWN: 'Retirée',
  DONE: 'Terminé',
};
const OPINION_LABEL: Record<string, string> = { FAVORABLE: 'favorable', RESERVED: 'réservé', UNFAVORABLE: 'défavorable' };

/** Lecture automatique du site : deux fois par jour (heures de Tunis), si elle est allumée dans l'application. */
const READ_HOURS = [3, 15];
const AUTO_KEY = 'federal.auto';
const LAST_KEY = 'federal.lastRun';
export const DEFAULT_CALENDAR_URL = 'http://www.ftt.tn/calendrierNational.php';

/** Réglages de la lecture du site (direction technique) : lire, adresse, publier tout seul, prévenir les familles. */
export type FederalAuto = { read: boolean; url: string; autoPublish: boolean; notify: boolean };
export type FederalLastRun = { at: string; ok: boolean; read: number; created: number; changed: number; published: number; error: string | null; auto: boolean };

class AutoDto {
  @IsBoolean() read: boolean;
  @IsString() @Matches(/^https?:\/\/[^\s]{4,290}$/, { message: 'Adresse du calendrier (http:// ou https://).' }) url: string;
  @IsBoolean() autoPublish: boolean;
  @IsBoolean() notify: boolean;
}

class SearchQuery {
  @IsOptional() @IsIn(STATUSES) status?: (typeof STATUSES)[number];
}

class FederalDto {
  @IsString() @IsNotEmpty({ message: 'Nom du tournoi obligatoire.' }) @MaxLength(120) name: string;
  @IsOptional() @IsString() @MaxLength(80) organizer?: string;
  @IsOptional() @IsString() @MaxLength(80) place?: string;
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Date de début (AAAA-MM-JJ).' }) startDate: string;
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Date de fin (AAAA-MM-JJ).' }) endDate: string;
  @IsOptional() @IsArray() @IsUUID('all', { each: true }) categoryIds?: string[];
  @IsOptional() @IsIn(['M', 'F', null]) gender?: 'M' | 'F' | null;
  @IsOptional() @ValidateIf((o: FederalDto) => o.deadline !== null) @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Date limite (AAAA-MM-JJ).' }) deadline?: string | null;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(10000) fee?: number | null;
  @IsOptional() @IsString() @MaxLength(500) notes?: string;
  @IsOptional() @IsString() @MaxLength(300) sourceUrl?: string;
  @IsOptional() @IsIn(['MANUAL', 'POSTER']) source?: 'MANUAL' | 'POSTER';
  @IsOptional() @Type(() => Number) @IsInt() version?: number;
}

class PublishDto {
  @IsOptional() @IsBoolean() notify?: boolean;
}

class ReasonDto {
  @IsString() @IsNotEmpty({ message: 'Motif obligatoire.' }) @MaxLength(300) reason: string;
}

class ImportHtmlDto {
  @IsString() @IsNotEmpty({ message: 'Page du calendrier vide.' }) @MaxLength(3_000_000) html: string;
  @IsOptional() @IsString() @MaxLength(300) url?: string;
}

class RequestDto {
  @IsUUID() playerId: string;
}

class OpinionDto {
  @IsIn(['FAVORABLE', 'RESERVED', 'UNFAVORABLE']) opinion: 'FAVORABLE' | 'RESERVED' | 'UNFAVORABLE';
  @IsOptional() @IsString() @MaxLength(300) comment?: string;
}

class DecisionDto {
  @IsBoolean() accept: boolean;
  @IsOptional() @IsString() @MaxLength(300) reason?: string;
}

class EntryUpdateDto {
  @IsOptional() @IsIn(['ACCEPTED', 'REGISTERED', 'DONE']) status?: 'ACCEPTED' | 'REGISTERED' | 'DONE';
  @IsOptional() @IsBoolean() feePaid?: boolean;
  @IsOptional() @IsString() @MaxLength(200) convocation?: string;
  @IsOptional() @IsString() @MaxLength(200) result?: string;
}

type Row = Prisma.FederalTournamentGetPayload<{ include: { entries: { include: { player: { select: { id: true; firstName: true; lastName: true } } } } } }>;

@Injectable()
export class FederalTournamentsService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Tournois fédéraux');
  private timer: NodeJS.Timeout | null = null;
  private lastRun: string | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly tournaments: TournamentsService,
  ) {}

  onModuleInit() {
    this.timer = setInterval(() => void this.scheduled(), 15 * 60_000);
    this.timer.unref?.();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  private async readSetting<T>(key: string, fallback: T): Promise<T> {
    const row = await this.prisma.setting.findUnique({ where: { key } });
    try {
      return row ? { ...fallback, ...(JSON.parse(row.value) as T) } : fallback;
    } catch {
      return fallback;
    }
  }

  private writeSetting(key: string, value: unknown) {
    const v = JSON.stringify(value);
    return this.prisma.setting.upsert({ where: { key }, create: { key, value: v }, update: { value: v } });
  }

  /** Réglages : éteints par défaut ; `FTT_CALENDAR_URL` (serveur) allume la lecture avec cette adresse. */
  async autoConfig(): Promise<FederalAuto> {
    const env = process.env.FTT_CALENDAR_URL?.trim();
    const cfg = await this.readSetting<FederalAuto>(AUTO_KEY, { read: Boolean(env), url: env || DEFAULT_CALENDAR_URL, autoPublish: false, notify: true });
    return cfg;
  }

  async saveAutoConfig(actorId: string, next: FederalAuto) {
    const before = await this.autoConfig();
    await this.writeSetting(AUTO_KEY, next);
    await this.audit.log(actorId, {
      action: 'Lecture du calendrier fédéral réglée',
      entity: 'FederalTournament',
      target: next.url,
      before: `lecture ${before.read ? 'oui' : 'non'} · publication auto ${before.autoPublish ? 'oui' : 'non'}`,
      after: `lecture ${next.read ? 'oui' : 'non'} · publication auto ${next.autoPublish ? 'oui' : 'non'} · familles ${next.notify ? 'prévenues' : 'non prévenues'}`,
    });
    return { ...next, lastRun: await this.lastRunInfo() };
  }

  lastRunInfo() {
    return this.readSetting<FederalLastRun | null>(LAST_KEY, null);
  }

  /** Deux fois par jour (3 h et 15 h) : lit le site si la lecture est allumée. */
  private async scheduled() {
    const cfg = await this.autoConfig();
    if (!cfg.read) return;
    const now = new Date(new Date().toLocaleString('en-US', { timeZone: 'Africa/Tunis' }));
    const slot = `${todayIso()}-${now.getHours()}`;
    if (!READ_HOURS.includes(now.getHours()) || this.lastRun === slot) return;
    this.lastRun = slot;
    try {
      const r = await this.fetchCalendar(null, true);
      this.log.log(`Calendrier fédéral lu : ${r.created} nouveau(x), ${r.published} publié(s), ${r.changed} modifié(s).`);
    } catch (e) {
      this.log.warn(`Calendrier fédéral illisible : ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /** Télécharge la page du calendrier (une requête, en s'annonçant comme le club) puis l'importe. */
  async fetchCalendar(actorId: string | null, auto = false) {
    const cfg = await this.autoConfig();
    const url = cfg.url;
    try {
      const res = await fetch(url, { headers: { 'user-agent': 'TCSAY-tennis-club/1.0 (calendrier, deux lectures par jour)' }, signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new BadRequestException(`Site de la fédération injoignable (${res.status}).`);
      const r = await this.importHtml(await res.text(), url, actorId, { autoPublish: cfg.autoPublish, notify: cfg.notify });
      if (!r.read) throw new BadRequestException('Aucun tournoi daté trouvé sur la page : le site a peut-être changé de présentation.');
      await this.writeSetting(LAST_KEY, { at: new Date().toISOString(), ok: true, read: r.read, created: r.created, changed: r.changed, published: r.published, error: null, auto } satisfies FederalLastRun);
      return r;
    } catch (e) {
      const error = e instanceof Error ? e.message.replace(/^fetch failed$/, 'site de la fédération injoignable') : String(e);
      await this.writeSetting(LAST_KEY, { at: new Date().toISOString(), ok: false, read: 0, created: 0, changed: 0, published: 0, error, auto } satisfies FederalLastRun);
      if (auto) await this.tournaments.notify(await this.tournaments.managers(), 'Calendrier fédéral illisible', `${error}. Importez la page enregistrée en attendant.`, '/admin/tournois-federaux');
      throw e instanceof BadRequestException ? e : new BadRequestException(`Lecture impossible : ${error}.`);
    }
  }

  /** Publie un tournoi et prévient (au choix) les familles des joueurs concernés ; renvoie le nombre de comptes prévenus. */
  async publishTournament(t: { id: string; name: string; organizer: string | null; startDate: Date; deadline: Date | null; categoryIds: string[]; gender: string | null; publishedAt: Date | null }, notify: boolean) {
    await this.prisma.federalTournament.update({ where: { id: t.id }, data: { status: 'PUBLISHED', publishedAt: t.publishedAt ?? new Date(), changedAt: null, changeNote: null, version: { increment: 1 } } });
    if (!notify) return 0;
    const players = await this.eligiblePlayers(t);
    const users = await this.tournaments.familyOf(players.map((p) => p.id));
    const limit = t.deadline ? ` · inscription avant le ${t.deadline.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', timeZone: 'UTC' })}` : '';
    await this.tournaments.notify(users, `Tournoi fédéral : ${t.name}`, `${t.organizer ? `${t.organizer} · ` : ''}${t.startDate.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', timeZone: 'UTC' })}${limit}. Demandez à participer dans Tournois.`, `/tournois-federaux/${t.id}`);
    return users.length;
  }

  /** Catégories du club pour des mots du calendrier (« Benjamines » → Benjamines -11 et -12). */
  async categoriesFor(parsed: Pick<ParsedTournament, 'categories'>): Promise<string[]> {
    if (!parsed.categories.length) return [];
    const cats = await this.prisma.category.findMany({ where: { archivedAt: null }, select: { id: true, pairCode: true, gender: true } });
    return cats
      .filter((c) => parsed.categories.some((p) => PAIRS[p.key].includes(c.pairCode) && (!p.gender || c.gender === p.gender || c.gender === 'MIXED')))
      .map((c) => c.id);
  }

  /**
   * Importe les lignes datées d'une page du calendrier : nouveaux tournois « à vérifier » ; déjà connus et publiés dont les
   * dates ont changé → « modifié par la fédération ». Les tournois passés depuis plus de 7 jours sont laissés de côté.
   */
  async importHtml(html: string, url: string | null, actorId: string | null, opts: { autoPublish?: boolean; notify?: boolean } = {}) {
    const parsed = parseCalendar(html, url ?? undefined);
    const from = new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10);
    let created = 0;
    let changed = 0;
    let same = 0;
    let published = 0;
    for (const p of parsed.filter((x) => x.endDate >= from)) {
      const known = await this.prisma.federalTournament.findUnique({ where: { sourceKey: p.sourceKey } });
      if (!known) {
        const t = await this.prisma.federalTournament.create({
          data: {
            source: 'SITE',
            sourceUrl: p.url ?? url,
            sourceKey: p.sourceKey,
            name: p.name,
            organizer: p.organizer,
            startDate: dayFromIso(p.startDate),
            endDate: dayFromIso(p.endDate),
            categoryIds: await this.categoriesFor(p),
            gender: p.gender,
            rawLabel: p.rawLabel,
            createdById: actorId,
          },
        });
        created++;
        // Publication automatique (réglage de la direction) : seulement si les catégories ont été reconnues ; sinon « à vérifier ».
        if (opts.autoPublish && t.categoryIds.length) {
          await this.publishTournament(t, opts.notify !== false);
          published++;
        }
        continue;
      }
      const moved = isoDay(known.startDate) !== p.startDate || isoDay(known.endDate) !== p.endDate;
      if (!moved) {
        same++;
        continue;
      }
      const note = `Dates : ${isoDay(known.startDate)} → ${p.startDate}${p.endDate !== p.startDate ? ` au ${p.endDate}` : ''}`;
      await this.prisma.federalTournament.update({
        where: { id: known.id },
        data: {
          startDate: dayFromIso(p.startDate),
          endDate: dayFromIso(p.endDate),
          ...(known.status === 'PUBLISHED' ? { changedAt: new Date(), changeNote: note } : {}),
          version: { increment: 1 },
        },
      });
      changed++;
    }
    if (actorId) {
      await this.audit.log(actorId, {
        action: 'Calendrier fédéral importé',
        entity: 'FederalTournament',
        target: url ?? 'Page enregistrée',
        after: `${parsed.length}${pl(parsed.length, ' ligne(s) lue(s)')} · ${created}${pl(created, ' nouveau(x)')} · ${published}${pl(published, ' publié(s)')} · ${changed}${pl(changed, ' modifié(s)')}`,
      });
    }
    // Direction technique prévenue des nouveautés (une notification par lecture).
    if (created || changed) {
      const toCheck = created - published;
      await this.tournaments.notify(
        await this.tournaments.managers(),
        `Calendrier fédéral : ${[created ? `${created}${pl(created, ' nouveau(x) tournoi(s)')}` : '', published ? `${published}${pl(published, ' publié(s) automatiquement')}` : '', changed ? `${changed}${pl(changed, ' modifié(s)')}` : ''].filter(Boolean).join(', ')}`,
        toCheck > 0 ? `${toCheck}${pl(toCheck, ' tournoi(s)')} à vérifier (catégories non reconnues).` : 'Voir la liste des tournois fédéraux.',
        '/admin/tournois-federaux',
      );
    }
    return { read: parsed.length, created, changed, same, published };
  }

  /** Joueurs du club concernés (inscrits dans la saison active, catégorie et genre du tournoi). */
  async eligiblePlayers(t: { categoryIds: string[]; gender: string | null }, among?: string[]) {
    if (!t.categoryIds.length) return [];
    return this.prisma.player.findMany({
      where: {
        archivedAt: null,
        ...(among ? { id: { in: among } } : {}),
        ...(t.gender === 'M' || t.gender === 'F' ? { gender: t.gender } : {}),
        enrollments: { some: { season: { status: SeasonStatus.ACTIVE }, categoryId: { in: t.categoryIds } } },
      },
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
      select: { id: true, firstName: true, lastName: true, birthDate: true, level: true, enrollments: { where: { season: { status: SeasonStatus.ACTIVE } }, select: { category: { select: { name: true } } } } },
    });
  }

  /** Comptes des entraîneurs qui ont ce joueur dans un de leurs groupes (saison active). */
  async coachUsersOf(playerId: string): Promise<string[]> {
    const coaches = await this.prisma.coach.findMany({
      where: {
        slots: { some: { slot: { group: { archivedAt: null, members: { some: { enrollment: { playerId, season: { status: SeasonStatus.ACTIVE } } } } } } } },
      },
      select: { userId: true },
    });
    return [...new Set(coaches.map((c) => c.userId))];
  }
}

const POSTER_SCHEMA: GeminiSchema = {
  type: 'OBJECT',
  properties: {
    name: { type: 'STRING' },
    organizer: { type: 'STRING' },
    place: { type: 'STRING' },
    startDate: { type: 'STRING' },
    endDate: { type: 'STRING' },
    categories: { type: 'STRING' },
    deadline: { type: 'STRING' },
    fee: { type: 'STRING' },
    doubts: { type: 'ARRAY', items: { type: 'OBJECT', properties: { field: { type: 'STRING' }, reason: { type: 'STRING' } } } },
  },
} as unknown as GeminiSchema;

const POSTER_PROMPT = `Tu lis l'affiche d'un tournoi de tennis en Tunisie (français ou arabe).
Rends en JSON : name (nom du tournoi), organizer (club organisateur), place (ville), startDate et endDate (AAAA-MM-JJ),
categories (catégories telles qu'écrites : Poussins, Benjamines, -12 ans, filles…), deadline (date limite d'inscription,
AAAA-MM-JJ), fee (frais d'inscription en dinars, nombre seul). Laisse vide ce qui n'est pas écrit : n'invente rien.
Dans doubts, liste chaque champ incertain (field = nom du champ) avec la raison courte.`;

/**
 * Tournois fédéraux : calendrier national lu (page enregistrée ou lecture automatique la nuit), affiche lue par IA ou
 * saisie ; la direction technique (`tournaments.manage`) vérifie et publie ; les familles des joueurs concernés demandent
 * à participer ; l'entraîneur donne son avis ; la direction accepte ou refuse, inscrit officiellement et suit la suite.
 */
@ApiTags('Tournois fédéraux')
@ApiBearerAuth()
@Controller('federal-tournaments')
export class FederalTournamentsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly tournaments: TournamentsService,
    private readonly federal: FederalTournamentsService,
    private readonly ai: AiImportService,
  ) {}

  private manager(user: AuthUser) {
    return user.role === Role.ADMIN && can(user, 'tournaments.manage');
  }

  private async load(id: string): Promise<Row> {
    const t = await this.prisma.federalTournament.findUnique({
      where: { id },
      include: { entries: { orderBy: { createdAt: 'asc' }, include: { player: { select: { id: true, firstName: true, lastName: true } } } } },
    });
    if (!t || t.archivedAt) throw new NotFoundException('Tournoi introuvable.');
    return t;
  }

  private async categoryNames(ids: string[]) {
    if (!ids.length) return [];
    const cats = await this.prisma.category.findMany({ where: { id: { in: ids } }, orderBy: { sortOrder: 'asc' }, select: { id: true, name: true } });
    return cats;
  }

  private view(t: Row | Prisma.FederalTournamentGetPayload<object>, categories: { id: string; name: string }[]) {
    return {
      id: t.id,
      source: t.source,
      sourceUrl: t.sourceUrl,
      name: t.name,
      organizer: t.organizer,
      place: t.place,
      startDate: isoDay(t.startDate),
      endDate: isoDay(t.endDate),
      categories,
      gender: t.gender,
      deadline: t.deadline ? isoDay(t.deadline) : null,
      deadlinePassed: Boolean(t.deadline && isoDay(t.deadline) < todayIso()),
      fee: t.fee === null ? null : num(t.fee),
      notes: t.notes,
      rawLabel: t.rawLabel,
      status: t.status,
      changedAt: t.changedAt?.toISOString() ?? null,
      changeNote: t.changeNote,
      version: t.version,
    };
  }

  private entryView(e: Row['entries'][number]) {
    return {
      id: e.id,
      player: { id: e.player.id, name: fullName(e.player).trim() },
      status: e.status,
      statusLabel: ENTRY_LABEL[e.status as keyof typeof ENTRY_LABEL] ?? e.status,
      coachOpinion: e.coachOpinion,
      coachComment: e.coachComment,
      decisionReason: e.decisionReason,
      registeredAt: e.registeredAt?.toISOString() ?? null,
      feePaid: e.feePaid,
      convocation: e.convocation,
      result: e.result,
      createdAt: e.createdAt.toISOString(),
    };
  }

  /** Comptes de la famille d'un joueur (parents, joueur) : notifications. */
  private family(playerId: string) {
    return this.tournaments.familyOf([playerId]);
  }

  /** Joueurs que ce compte suit (famille) ou entraîne (coach). */
  private async mine(user: AuthUser): Promise<{ family: string[]; coached: string[] }> {
    if (user.role === Role.PARENT || user.role === Role.PLAYER) return { family: await this.access.ownPlayerIds(user), coached: [] };
    if (user.role === Role.COACH && user.coachId) {
      const members = await this.prisma.groupMember.findMany({
        where: { enrollment: { season: { status: SeasonStatus.ACTIVE } }, group: { archivedAt: null, slots: { some: { coaches: { some: { coachId: user.coachId } } } } } },
        select: { enrollment: { select: { playerId: true } } },
      });
      return { family: [], coached: [...new Set(members.map((m) => m.enrollment.playerId))] };
    }
    return { family: [], coached: [] };
  }

  /** Liste : direction = tous (par état) ; familles et entraîneurs = tournois publiés à venir, avec leurs joueurs concernés. */
  @Get()
  @Roles(Role.ADMIN, Role.COACH, Role.PARENT, Role.PLAYER)
  async list(@CurrentUser() user: AuthUser, @Query() q: SearchQuery) {
    const manage = this.manager(user);
    const since = dayFromIso(new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10));
    const rows = await this.prisma.federalTournament.findMany({
      where: {
        archivedAt: null,
        ...(manage ? (q.status ? { status: q.status } : {}) : { status: 'PUBLISHED', endDate: { gte: since } }),
      },
      orderBy: [{ startDate: 'asc' }],
      take: 200,
      include: { entries: { include: { player: { select: { id: true, firstName: true, lastName: true } } } } },
    });
    const { family, coached } = await this.mine(user);
    const counts = manage
      ? Object.fromEntries(
          (await this.prisma.federalTournament.groupBy({ by: ['status'], where: { archivedAt: null }, _count: true })).map((r) => [r.status, r._count]),
        )
      : null;
    const changed = manage ? await this.prisma.federalTournament.count({ where: { archivedAt: null, status: 'PUBLISHED', changedAt: { not: null } } }) : 0;
    const out = [];
    for (const t of rows) {
      const cats = await this.categoryNames(t.categoryIds);
      const eligible = manage ? (await this.federal.eligiblePlayers(t)).length : null;
      const mineEligible = family.length ? await this.federal.eligiblePlayers(t, family) : [];
      const myEntries = t.entries.filter((e) => family.includes(e.playerId) || coached.includes(e.playerId) || manage);
      out.push({
        ...this.view(t, cats),
        eligible,
        // Famille : ses joueurs concernés (prénom) et ses demandes ; coach : demandes de ses joueurs.
        myPlayers: mineEligible.map((p) => ({ id: p.id, name: fullName(p).trim() })),
        entries: myEntries.map((e) => this.entryView(e)),
        requests: t.entries.filter((e) => e.status === 'REQUESTED').length,
      });
    }
    return { canManage: manage, counts, changed, tournaments: out };
  }

  @Get(':id')
  @Roles(Role.ADMIN, Role.COACH, Role.PARENT, Role.PLAYER)
  async detail(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    const t = await this.load(id);
    const manage = this.manager(user);
    if (!manage && t.status !== 'PUBLISHED') throw new NotFoundException('Tournoi introuvable.');
    const { family, coached } = await this.mine(user);
    const cats = await this.categoryNames(t.categoryIds);
    const eligible = manage ? await this.federal.eligiblePlayers(t) : [];
    const mineEligible = family.length ? await this.federal.eligiblePlayers(t, family) : [];
    return {
      ...this.view(t, cats),
      canManage: manage,
      eligible: eligible.map((p) => ({ id: p.id, name: fullName(p).trim(), category: p.enrollments[0]?.category.name ?? null, level: p.level })),
      myPlayers: mineEligible.map((p) => ({ id: p.id, name: fullName(p).trim() })),
      entries: t.entries.filter((e) => manage || family.includes(e.playerId) || coached.includes(e.playerId)).map((e) => this.entryView(e)),
      coach: user.role === Role.COACH,
    };
  }

  /** Saisie à la main ou après lecture d'une affiche. */
  @Post()
  @Perm('tournaments.manage')
  async create(@CurrentUser() user: AuthUser, @Body() dto: FederalDto) {
    if (dto.endDate < dto.startDate) throw new BadRequestException('La fin du tournoi est avant son début.');
    const t = await this.prisma.federalTournament.create({
      data: {
        source: dto.source ?? 'MANUAL',
        sourceUrl: dto.sourceUrl?.trim() || null,
        name: dto.name.trim(),
        organizer: dto.organizer?.trim() || null,
        place: dto.place?.trim() || null,
        startDate: dayFromIso(dto.startDate),
        endDate: dayFromIso(dto.endDate),
        categoryIds: dto.categoryIds ?? [],
        gender: dto.gender ?? null,
        deadline: dto.deadline ? dayFromIso(dto.deadline) : null,
        fee: dto.fee ?? null,
        notes: dto.notes?.trim() || null,
        createdById: user.id,
      },
    });
    await this.audit.log(user.id, { action: 'Tournoi fédéral ajouté', entity: 'FederalTournament', entityId: t.id, target: t.name, after: `${dto.startDate} · ${dto.source === 'POSTER' ? 'affiche' : 'saisie'}` });
    return { id: t.id };
  }

  @Patch(':id')
  @Perm('tournaments.manage')
  async update(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: FederalDto) {
    const t = await this.load(id);
    if (dto.version !== undefined && dto.version !== t.version) throw new ConflictException('R13 · Tournoi modifié entre-temps par un autre compte : rechargez.');
    if (dto.endDate < dto.startDate) throw new BadRequestException('La fin du tournoi est avant son début.');
    await this.prisma.federalTournament.update({
      where: { id },
      data: {
        name: dto.name.trim(),
        organizer: dto.organizer === undefined ? t.organizer : dto.organizer.trim() || null,
        place: dto.place === undefined ? t.place : dto.place.trim() || null,
        startDate: dayFromIso(dto.startDate),
        endDate: dayFromIso(dto.endDate),
        categoryIds: dto.categoryIds ?? t.categoryIds,
        gender: dto.gender === undefined ? t.gender : dto.gender,
        deadline: dto.deadline === undefined ? t.deadline : dto.deadline ? dayFromIso(dto.deadline) : null,
        fee: dto.fee === undefined ? t.fee : dto.fee,
        notes: dto.notes === undefined ? t.notes : dto.notes.trim() || null,
        sourceUrl: dto.sourceUrl === undefined ? t.sourceUrl : dto.sourceUrl.trim() || null,
        version: { increment: 1 },
      },
    });
    await this.audit.log(user.id, { action: 'Tournoi fédéral modifié', entity: 'FederalTournament', entityId: id, target: t.name, before: `${isoDay(t.startDate)} · limite ${t.deadline ? isoDay(t.deadline) : '—'}`, after: `${dto.startDate} · limite ${dto.deadline ?? '—'}` });
    return { ok: true };
  }

  /** Publier : visible des familles ; celles des joueurs concernés sont prévenues (au choix). */
  @Post(':id/publish')
  @HttpCode(200)
  @Perm('tournaments.manage')
  async publish(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PublishDto) {
    const t = await this.load(id);
    if (!t.categoryIds.length) throw new BadRequestException('Choisissez les catégories concernées avant de publier.');
    if (t.status === 'CANCELLED') throw new BadRequestException('Tournoi annulé.');
    const notified = await this.federal.publishTournament(t, dto.notify !== false);
    await this.audit.log(user.id, { action: 'Tournoi fédéral publié', entity: 'FederalTournament', entityId: id, target: t.name, after: `${notified}${pl(notified, ' compte(s) prévenu(s)')}` });
    return { ok: true, notified };
  }

  @Post(':id/ignore')
  @HttpCode(200)
  @Perm('tournaments.manage')
  async ignore(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    const t = await this.load(id);
    if (t.entries.some((e) => !['REFUSED', 'WITHDRAWN'].includes(e.status))) throw new BadRequestException('Des demandes sont en cours : annulez le tournoi (avec motif) au lieu de l’ignorer.');
    await this.prisma.federalTournament.update({ where: { id }, data: { status: 'IGNORED', version: { increment: 1 } } });
    await this.audit.log(user.id, { action: 'Tournoi fédéral ignoré', entity: 'FederalTournament', entityId: id, target: t.name });
    return { ok: true };
  }

  @Post(':id/restore')
  @HttpCode(200)
  @Perm('tournaments.manage')
  async restore(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    const t = await this.load(id);
    if (t.status !== 'IGNORED') throw new BadRequestException('Seul un tournoi ignoré se remet à vérifier.');
    await this.prisma.federalTournament.update({ where: { id }, data: { status: 'TO_CHECK', version: { increment: 1 } } });
    await this.audit.log(user.id, { action: 'Tournoi fédéral remis à vérifier', entity: 'FederalTournament', entityId: id, target: t.name });
    return { ok: true };
  }

  /** Changement relevé sur le calendrier : vu par la direction (familles prévenues si des demandes existent). */
  @Post(':id/ack-change')
  @HttpCode(200)
  @Perm('tournaments.manage')
  async ackChange(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    const t = await this.load(id);
    if (!t.changedAt) return { ok: true };
    await this.prisma.federalTournament.update({ where: { id }, data: { changedAt: null, changeNote: null } });
    const active = t.entries.filter((e) => !['REFUSED', 'WITHDRAWN'].includes(e.status)).map((e) => e.playerId);
    if (active.length) await this.tournaments.notify(await this.tournaments.familyOf(active), `Tournoi modifié : ${t.name}`, t.changeNote ?? 'Les dates ont changé.', `/tournois-federaux/${id}`);
    await this.audit.log(user.id, { action: 'Changement du calendrier fédéral vu', entity: 'FederalTournament', entityId: id, target: t.name, after: t.changeNote ?? undefined });
    return { ok: true };
  }

  /** Annulation (motif) : familles des demandes en cours prévenues. */
  @Post(':id/cancel')
  @HttpCode(200)
  @Perm('tournaments.manage')
  async cancel(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReasonDto) {
    const t = await this.load(id);
    await this.prisma.federalTournament.update({ where: { id }, data: { status: 'CANCELLED', version: { increment: 1 } } });
    const active = t.entries.filter((e) => !['REFUSED', 'WITHDRAWN'].includes(e.status)).map((e) => e.playerId);
    if (active.length) await this.tournaments.notify(await this.tournaments.familyOf(active), `Tournoi annulé : ${t.name}`, dto.reason.trim(), `/tournois-federaux/${id}`);
    await this.audit.log(user.id, { action: 'Tournoi fédéral annulé', entity: 'FederalTournament', entityId: id, target: t.name, reason: dto.reason });
    return { ok: true };
  }

  /** Page du calendrier enregistrée (Ctrl+S) ou copiée : lignes datées proposées « à vérifier ». */
  @Post('import/html')
  @HttpCode(200)
  @Perm('tournaments.manage')
  async importHtml(@CurrentUser() user: AuthUser, @Body() dto: ImportHtmlDto) {
    const cfg = await this.federal.autoConfig();
    return this.federal.importHtml(dto.html, dto.url?.trim() || null, user.id, { autoPublish: cfg.autoPublish, notify: cfg.notify });
  }

  /** Lecture immédiate du site de la fédération (adresse des réglages), avec la publication automatique si elle est allumée. */
  @Post('import/now')
  @HttpCode(200)
  @Perm('tournaments.manage')
  importNow(@CurrentUser() user: AuthUser) {
    return this.federal.fetchCalendar(user.id);
  }

  /** Réglages de la lecture du site : lire deux fois par jour, adresse, publier tout seul, prévenir les familles ; dernière lecture. */
  @Get('settings/auto')
  @Perm('tournaments.manage')
  async auto() {
    return { ...(await this.federal.autoConfig()), lastRun: await this.federal.lastRunInfo() };
  }

  @Post('settings/auto')
  @HttpCode(200)
  @Perm('tournaments.manage')
  saveAuto(@CurrentUser() user: AuthUser, @Body() dto: AutoDto) {
    return this.federal.saveAutoConfig(user.id, { read: dto.read, url: dto.url.trim(), autoPublish: dto.autoPublish, notify: dto.notify });
  }

  /** Affiche (photo, capture) lue par IA : champs proposés, rien n'est enregistré ; la direction vérifie puis crée. */
  @Post('import/poster')
  @HttpCode(200)
  @Perm('tournaments.manage')
  @UseInterceptors(FilesInterceptor('photos', 1, { limits: { fileSize: 8 * 1024 * 1024 } }))
  async poster(@CurrentUser() user: AuthUser, @UploadedFiles() files?: { buffer: Buffer; size: number; mimetype: string }[]) {
    const st = await this.ai.status();
    if (!st.enabled) throw new ForbiddenException('Lecture par IA désactivée : le président doit l’activer (écran Import des joueurs).');
    const f = files?.[0];
    if (!f) throw new BadRequestException('Ajoutez la photo de l’affiche.');
    const b = f.buffer;
    const mime = b[0] === 0xff && b[1] === 0xd8 ? 'image/jpeg' : b[0] === 0x89 && b[1] === 0x50 ? 'image/png' : b.slice(8, 12).toString() === 'WEBP' ? 'image/webp' : null;
    if (!mime) throw new BadRequestException('Format non reconnu (JPG, PNG ou WebP).');
    const { data } = await geminiJson<Record<string, unknown>>(POSTER_PROMPT, [{ mimeType: mime, data: b }], POSTER_SCHEMA);
    const s = (k: string, max = 120) => String(data?.[k] ?? '').trim().slice(0, max);
    const date = (k: string) => (/^\d{4}-\d{2}-\d{2}$/.test(s(k)) ? s(k) : '');
    const label = s('categories', 200);
    const detected = detectCategories(label);
    const fee = Number(s('fee').replace(',', '.').replace(/[^\d.]/g, ''));
    await this.audit.log(user.id, { action: 'Affiche de tournoi lue par IA', entity: 'FederalTournament', target: s('name') || 'Affiche' });
    return {
      name: s('name'),
      organizer: s('organizer', 80),
      place: s('place', 80),
      startDate: date('startDate'),
      endDate: date('endDate') || date('startDate'),
      deadline: date('deadline'),
      fee: Number.isFinite(fee) && fee > 0 ? fee : null,
      categoriesLabel: label,
      categoryIds: await this.federal.categoriesFor(detected),
      gender: detected.gender,
      doubts: (Array.isArray(data?.doubts) ? (data.doubts as { field?: string; reason?: string }[]) : []).map((d) => ({ field: String(d.field ?? ''), reason: String(d.reason ?? 'à vérifier').slice(0, 120) })),
    };
  }

  /** « Je veux participer » : la famille demande pour un joueur concerné ; direction et entraîneurs prévenus. */
  @Post(':id/request')
  @Roles(Role.PARENT, Role.PLAYER)
  async request(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RequestDto) {
    const t = await this.load(id);
    if (t.status !== 'PUBLISHED') throw new NotFoundException('Tournoi introuvable.');
    const own = await this.access.ownPlayerIds(user);
    if (!own.includes(dto.playerId)) throw new ForbiddenException('Ce joueur n’est pas lié à votre compte.');
    if (t.deadline && isoDay(t.deadline) < todayIso()) throw new BadRequestException('Date limite d’inscription dépassée : contactez la direction technique.');
    if (!(await this.federal.eligiblePlayers(t, [dto.playerId])).length) throw new BadRequestException('Ce joueur n’est pas dans les catégories du tournoi.');
    const existing = t.entries.find((e) => e.playerId === dto.playerId);
    if (existing && !['WITHDRAWN', 'REFUSED'].includes(existing.status)) throw new BadRequestException('Demande déjà envoyée pour ce joueur.');
    const e = existing
      ? await this.prisma.federalTournamentEntry.update({ where: { id: existing.id }, data: { status: 'REQUESTED', requestedById: user.id, coachOpinion: null, coachComment: null, coachUserId: null, decidedById: null, decisionReason: null } })
      : await this.prisma.federalTournamentEntry.create({ data: { tournamentId: id, playerId: dto.playerId, requestedById: user.id } });
    const p = await this.prisma.player.findUniqueOrThrow({ where: { id: dto.playerId }, select: { firstName: true, lastName: true } });
    const name = fullName(p).trim();
    await this.tournaments.notify(await this.tournaments.managers(), `Demande de participation : ${name}`, `${t.name} · avis de l’entraîneur puis décision.`, `/tournois-federaux/${id}`);
    await this.tournaments.notify(await this.federal.coachUsersOf(dto.playerId), `Avis demandé : ${name}`, `${name} veut participer à ${t.name}. Donnez votre avis.`, `/tournois-federaux/${id}`);
    await this.audit.log(user.id, { action: 'Demande de participation (tournoi fédéral)', entity: 'FederalTournament', entityId: id, target: `${t.name} · ${name}` });
    return { id: e.id, message: 'Demande envoyée : l’entraîneur donne son avis, puis la direction technique décide.' };
  }

  private async entry(id: string, entryId: string) {
    const t = await this.load(id);
    const e = t.entries.find((x) => x.id === entryId);
    if (!e) throw new NotFoundException('Demande introuvable.');
    return { t, e, name: fullName(e.player).trim() };
  }

  /** Retirer : la famille avant l'inscription officielle ; la direction à tout moment (motif). */
  @Delete(':id/entries/:entryId')
  @Roles(Role.ADMIN, Role.PARENT, Role.PLAYER)
  async withdraw(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('entryId', ParseUUIDPipe) entryId: string) {
    const { t, e, name } = await this.entry(id, entryId);
    const manage = this.manager(user);
    if (!manage) {
      const own = await this.access.ownPlayerIds(user);
      if (!own.includes(e.playerId)) throw new ForbiddenException('Ce joueur n’est pas lié à votre compte.');
      if (!['REQUESTED', 'ACCEPTED'].includes(e.status)) throw new BadRequestException('Déjà inscrit à la fédération : demandez le retrait à la direction technique.');
    }
    if (['WITHDRAWN', 'REFUSED', 'DONE'].includes(e.status)) throw new BadRequestException('Demande déjà close.');
    await this.prisma.federalTournamentEntry.update({ where: { id: entryId }, data: { status: 'WITHDRAWN' } });
    await this.tournaments.notify(manage ? await this.family(e.playerId) : await this.tournaments.managers(), `Participation retirée : ${name}`, t.name, `/tournois-federaux/${id}`);
    await this.audit.log(user.id, { action: 'Participation retirée (tournoi fédéral)', entity: 'FederalTournament', entityId: id, target: `${t.name} · ${name}`, before: e.status });
    return { ok: true };
  }

  /** Avis de l'entraîneur (un de ses joueurs) ; la direction peut aussi le noter. */
  @Post(':id/entries/:entryId/opinion')
  @HttpCode(200)
  @Roles(Role.ADMIN, Role.COACH)
  async opinion(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('entryId', ParseUUIDPipe) entryId: string, @Body() dto: OpinionDto) {
    const { t, e, name } = await this.entry(id, entryId);
    if (!this.manager(user)) {
      const { coached } = await this.mine(user);
      if (!coached.includes(e.playerId)) throw new ForbiddenException('Ce joueur n’est pas dans vos groupes.');
    }
    if (!['REQUESTED', 'ACCEPTED'].includes(e.status)) throw new BadRequestException('Demande déjà traitée.');
    await this.prisma.federalTournamentEntry.update({ where: { id: entryId }, data: { coachOpinion: dto.opinion, coachComment: dto.comment?.trim() || null, coachUserId: user.id } });
    await this.tournaments.notify(await this.tournaments.managers(), `Avis ${OPINION_LABEL[dto.opinion]} : ${name}`, `${t.name}${dto.comment ? ` · « ${dto.comment.trim()} »` : ''}`, `/tournois-federaux/${id}`);
    await this.audit.log(user.id, { action: 'Avis de l’entraîneur (tournoi fédéral)', entity: 'FederalTournament', entityId: id, target: `${t.name} · ${name}`, after: OPINION_LABEL[dto.opinion] });
    return { ok: true };
  }

  /** Décision de la direction : accepter, ou refuser avec motif (famille prévenue). */
  @Post(':id/entries/:entryId/decision')
  @HttpCode(200)
  @Perm('tournaments.manage')
  async decision(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('entryId', ParseUUIDPipe) entryId: string, @Body() dto: DecisionDto) {
    const { t, e, name } = await this.entry(id, entryId);
    if (e.status !== 'REQUESTED') throw new BadRequestException('Demande déjà traitée.');
    if (!dto.accept && !dto.reason?.trim()) throw new BadRequestException('Motif du refus obligatoire (il est envoyé à la famille).');
    await this.prisma.federalTournamentEntry.update({ where: { id: entryId }, data: { status: dto.accept ? 'ACCEPTED' : 'REFUSED', decidedById: user.id, decisionReason: dto.reason?.trim() || null } });
    await this.tournaments.notify(
      await this.family(e.playerId),
      dto.accept ? `Participation acceptée : ${name}` : `Participation refusée : ${name}`,
      dto.accept ? `${t.name} · le club fait l’inscription à la fédération.` : `${t.name} · ${dto.reason!.trim()}`,
      `/tournois-federaux/${id}`,
    );
    await this.audit.log(user.id, { action: dto.accept ? 'Participation acceptée (tournoi fédéral)' : 'Participation refusée (tournoi fédéral)', entity: 'FederalTournament', entityId: id, target: `${t.name} · ${name}`, reason: dto.reason });
    return { ok: true };
  }

  /** Suivi par la direction : inscrit à la fédération, frais payés, convocation, résultat (famille prévenue). */
  @Patch(':id/entries/:entryId')
  @Perm('tournaments.manage')
  async follow(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('entryId', ParseUUIDPipe) entryId: string, @Body() dto: EntryUpdateDto) {
    const { t, e, name } = await this.entry(id, entryId);
    if (['REFUSED', 'WITHDRAWN'].includes(e.status)) throw new BadRequestException('Demande close.');
    if (dto.status === 'REGISTERED' && !['ACCEPTED', 'REGISTERED'].includes(e.status)) throw new BadRequestException('Acceptez d’abord la demande.');
    if (dto.status === 'DONE' && !['REGISTERED', 'DONE'].includes(e.status)) throw new BadRequestException('Le joueur n’est pas inscrit à la fédération.');
    const data: Prisma.FederalTournamentEntryUpdateInput = {
      ...(dto.status ? { status: dto.status } : {}),
      ...(dto.status === 'REGISTERED' && e.status !== 'REGISTERED' ? { registeredAt: new Date() } : {}),
      ...(dto.feePaid !== undefined ? { feePaid: dto.feePaid } : {}),
      ...(dto.convocation !== undefined ? { convocation: dto.convocation.trim() || null } : {}),
      ...(dto.result !== undefined ? { result: dto.result.trim() || null } : {}),
    };
    await this.prisma.federalTournamentEntry.update({ where: { id: entryId }, data });
    const msg =
      dto.status === 'REGISTERED' && e.status !== 'REGISTERED'
        ? [`Inscrit à la fédération : ${name}`, t.name]
        : dto.convocation?.trim() && dto.convocation.trim() !== e.convocation
          ? [`Convocation : ${name}`, `${t.name} · ${dto.convocation.trim()}`]
          : dto.result?.trim() && dto.result.trim() !== e.result
            ? [`Résultat : ${name}`, `${t.name} · ${dto.result.trim()}`]
            : null;
    if (msg) await this.tournaments.notify(await this.family(e.playerId), msg[0], msg[1], `/tournois-federaux/${id}`);
    await this.audit.log(user.id, { action: 'Suivi de participation (tournoi fédéral)', entity: 'FederalTournament', entityId: id, target: `${t.name} · ${name}`, before: e.status, after: JSON.stringify(dto) });
    return { ok: true };
  }
}
