import { Controller, Get, GoneException, NotFoundException, Param } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { MatchStatus } from '@prisma/client';
import { Public } from '../auth/auth-user';
import { isoDay } from '../common/dates';
import { PrismaService } from '../prisma/prisma.service';
import { roundLabel, TBD } from '../tournaments/tournaments.service';
import { splitClub } from './external-players';
import { computeMatch, MatchFormat, scoreLine, Side } from './score-engine';

/** Lien de suivi : valable jusqu'à 48 h après la fin du match. */
const SHARE_HOURS = 48;

/**
 * Nom montré sans compte : « Prénom N. (Club) ». Rien d'autre sur le joueur (ni âge, ni catégorie, ni photo).
 * Le club du joueur du club est « TCSAY ».
 */
export function publicName(name: string, clubPlayer: boolean): { name: string; club: string | null } {
  if (name.startsWith(TBD)) return { name: 'À déterminer', club: null };
  const { name: n, club } = splitClub(name);
  const [first, ...rest] = n.split(/\s+/);
  const last = rest.join(' ');
  return { name: last ? `${first} ${last[0].toUpperCase()}.` : first, club: club ?? (clubPlayer ? 'TCSAY' : null) };
}

type Row = {
  id: string;
  status: MatchStatus;
  winner: number | null;
  score: string | null;
  firstServer: number | null;
  setsToWin: number;
  games: number;
  tiebreak: boolean;
  superTB: boolean;
  noAd: boolean;
  playerAId: string | null;
  playerBId: string | null;
  playerAName: string;
  playerBName: string;
  points: { seq: number; winner: number; firstIn: boolean; kind: never; shot: string | null }[];
};

/** Score courant d'un match en direct (sets, points du jeu, serveur) sans statistiques. */
function live(m: Row, withPoints: number) {
  if (m.firstServer === null) return null;
  const format: MatchFormat = { setsToWin: m.setsToWin, games: m.games, tiebreak: m.tiebreak, superTB: m.superTB, noAd: m.noAd };
  const s = computeMatch(
    format,
    m.firstServer as Side,
    [...m.points].sort((a, b) => a.seq - b.seq).map((p) => ({ winner: p.winner as Side, firstIn: p.firstIn, kind: p.kind, shot: p.shot })),
  );
  const pts = s.points.slice(-withPoints).reverse();
  return {
    sets: s.sets.map((x) => x.games),
    point: s.point,
    server: s.server,
    score: scoreLine(s),
    lastPoints: pts.map((p) => ({ winner: p.winner, kind: p.kind, set: p.set, game: p.game })),
  };
}

/**
 * Pages publiques sans compte : lien public d'un tournoi (tableau, programme, scores) et lien de suivi d'un match
 * (famille d'un joueur hors club). Lecture seule, noms abrégés, aucune statistique, aucune photo, aucun contact.
 */
@ApiTags('Public')
@Public()
@Controller('public')
export class PublicResultsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('tournaments/:slug')
  async tournament(@Param('slug') slug: string) {
    if (!/^[A-Za-z0-9_-]{3,80}$/.test(slug)) throw new NotFoundException('Lien introuvable.');
    const t = await this.prisma.tournament.findUnique({
      where: { publicSlug: slug },
      include: { matches: { include: { points: true }, orderBy: [{ round: 'asc' }, { position: 'asc' }] } },
    });
    if (!t || t.status === 'CANCELLED') throw new NotFoundException('Ce lien n’est plus actif.');
    const visible = t.drawPublished;
    const rounds = Math.max(0, ...t.matches.map((m) => m.round ?? 0));
    const courts = await this.prisma.court.findMany({ where: { id: { in: t.courtIds } }, select: { name: true }, orderBy: { name: 'asc' } });
    return {
      name: t.name,
      startDate: isoDay(t.startDate),
      endDate: isoDay(t.endDate),
      courts: courts.map((c) => c.name),
      format: t.format,
      status: t.status,
      liveScoring: t.liveScoring,
      winner: t.winnerName ? publicName(t.winnerName, true).name : null,
      matches: visible
        ? t.matches.map((m) => {
            const a = publicName(m.playerAName, Boolean(m.playerAId));
            const b = publicName(m.playerBName, Boolean(m.playerBId));
            const isLive = m.status === MatchStatus.LIVE && t.liveScoring;
            return {
              id: m.id,
              round: m.round,
              roundLabel: m.round ? roundLabel(t.format, m.round, rounds) : null,
              scheduledAt: m.scheduledAt?.toISOString() ?? null,
              court: m.court,
              playerA: a,
              playerB: b,
              status: m.status === MatchStatus.LIVE && !t.liveScoring ? 'LIVE_HIDDEN' : m.status,
              winner: m.status === MatchStatus.FINISHED ? m.winner : null,
              score: m.status === MatchStatus.FINISHED || m.status === MatchStatus.ABANDONED ? m.score : null,
              live: isLive ? live(m as unknown as Row, 0) : null,
            };
          })
        : [],
    };
  }

  @Get('matches/:token')
  async match(@Param('token') token: string) {
    if (!/^[A-Za-z0-9_-]{16,40}$/.test(token)) throw new NotFoundException('Lien introuvable.');
    const m = await this.prisma.match.findUnique({ where: { shareToken: token }, include: { points: true } });
    if (!m) throw new NotFoundException('Ce lien n’est plus actif.');
    const end = m.finishedAt ?? null;
    const expires = end ? new Date(end.getTime() + SHARE_HOURS * 3600_000) : null;
    if (expires && expires < new Date()) throw new GoneException('Ce lien a expiré (48 h après la fin du match).');
    const a = splitClub(m.playerAName);
    const b = splitClub(m.playerBName);
    return {
      title: m.title,
      date: isoDay(m.date),
      court: m.court,
      // Lien envoyé à la famille : nom entier, club du joueur.
      playerA: { name: a.name, club: a.club ?? (m.playerAId ? 'TCSAY' : null) },
      playerB: { name: b.name, club: b.club ?? (m.playerBId ? 'TCSAY' : null) },
      status: m.status,
      winner: m.status === MatchStatus.FINISHED ? m.winner : null,
      score: m.score,
      live: m.status === MatchStatus.LIVE ? live(m as unknown as Row, 5) : null,
      startedAt: m.startedAt?.toISOString() ?? null,
      expiresAt: expires?.toISOString() ?? null,
    };
  }
}
