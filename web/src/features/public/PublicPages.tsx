import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { useParams } from 'react-router';
import { Card, EmptyState } from '../../components/ui/Card';
import { QueryState } from '../../components/ui/Loading';
import { Pill, Pills } from '../../components/ui/Pill';
import { api } from '../../lib/api';
import { fD } from '../../lib/format';

type Who = { name: string; club: string | null };
type Live = { sets: [number, number][]; point: [string, string]; server: 0 | 1; score: string; lastPoints?: { winner: 0 | 1; kind: string; set: number; game: string }[] } | null;

type PublicTournament = {
  name: string;
  startDate: string;
  endDate: string;
  courts: string[];
  format: 'KNOCKOUT' | 'ROUND_ROBIN';
  status: string;
  winner: string | null;
  matches: {
    id: string;
    round: number | null;
    roundLabel: string | null;
    scheduledAt: string | null;
    court: string | null;
    playerA: Who;
    playerB: Who;
    status: 'SCHEDULED' | 'LIVE' | 'LIVE_HIDDEN' | 'FINISHED' | 'ABANDONED';
    winner: 0 | 1 | null;
    score: string | null;
    live: Live;
  }[];
};

type PublicMatch = {
  title: string | null;
  date: string;
  court: string | null;
  playerA: Who;
  playerB: Who;
  status: 'SCHEDULED' | 'LIVE' | 'FINISHED' | 'ABANDONED';
  winner: 0 | 1 | null;
  score: string | null;
  live: Live;
  expiresAt: string | null;
};

const hour = (iso: string) => new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
const KIND: Record<string, string> = { ACE: 'Ace', DF: 'Double faute', WINNER: 'Coup gagnant', UNFORCED: 'Faute directe', FORCED: 'Faute provoquée', NONE: 'Point' };

/** Cadre d'une page publique : logo du club, sous-titre, contenu, rappel « aucune donnée personnelle ». */
function Frame({ sub, children, foot }: { sub: string; children: ReactNode; foot?: string }) {
  return (
    <div className="min-h-dvh bg-bg text-fg">
      <div className="mx-auto max-w-[620px] px-4 pb-8">
        <header className="flex items-center gap-3 border-b-[1.5px] border-line pt-[calc(16px+env(safe-area-inset-top,0px))] pb-3">
          <img src="/logo-tcsay.png" alt="" className="size-[46px] object-contain" />
          <div>
            <b className="text-[16px] font-semibold">Tennis Club de Sayada</b>
            <div className="text-[12.5px] text-mut">{sub}</div>
          </div>
        </header>
        {children}
        <p className="mt-6 text-center text-xs leading-relaxed text-mut">
          {foot && (
            <>
              {foot}
              <br />
            </>
          )}
          Page publique · aucune statistique, aucune photo, aucun contact
        </p>
      </div>
    </div>
  );
}

/** Score d'un match : titres des sets, noms et club, jeu en cours. */
function Score({ a, b, live, winner, finalScore }: { a: Who; b: Who; live: Live; winner: 0 | 1 | null; finalScore: string | null }) {
  const sets = live?.sets ?? [];
  const cols = `minmax(0,1fr) repeat(${Math.max(1, sets.length)}, 30px)${live ? ' 48px' : ''}`;
  const row = (w: Who, i: 0 | 1) => (
    <div className="grid items-center gap-1 py-1.5" style={{ gridTemplateColumns: cols }}>
      <span className={`min-w-0 ${winner === i ? 'font-semibold' : 'font-medium'}`}>
        {live?.server === i && <span className="me-1.5 inline-block size-2 rounded-full border-2 border-ink bg-pg align-middle" />}
        {w.name}
        {w.club && <span className="ms-1.5 text-[12px] font-medium text-mut">{w.club}</span>}
        {winner === i && <span className="text-pri"> ✓</span>}
      </span>
      {live ? (
        <>
          {sets.map((s, k) => (
            <b key={k} className={`text-center tabular-nums ${k === sets.length - 1 ? '' : 'font-medium text-mut'}`}>
              {s[i]}
            </b>
          ))}
          <b className="rounded-[10px] bg-fld py-0.5 text-center tabular-nums">{live.point[i] || ' '}</b>
        </>
      ) : (
        <span />
      )}
    </div>
  );
  return (
    <div>
      {live && (
        <div className="grid gap-1 text-center text-[10.5px] text-mut" style={{ gridTemplateColumns: cols }}>
          <span />
          {sets.map((_, k) => (
            <span key={k}>Set {k + 1}</span>
          ))}
          <span>Jeu</span>
        </div>
      )}
      {row(a, 0)}
      <div className="border-t-[1.5px] border-line" />
      {row(b, 1)}
      {!live && finalScore && <div className="mt-1 text-[13px] text-mut">{finalScore}</div>}
    </div>
  );
}

/** Lien public d'un tournoi : programme du jour, tableau et résultats, sans compte (actualisé toutes les 15 s). */
export function PublicTournamentPage() {
  const { slug = '' } = useParams();
  const q = useQuery({ queryKey: ['public-tournament', slug], queryFn: () => api.get<PublicTournament>(`/public/tournaments/${slug}`), refetchInterval: 15_000, retry: false });
  const [tab, setTab] = useState<'program' | 'board'>('program');
  const t = q.data;
  const days = [...new Set((t?.matches ?? []).filter((m) => m.scheduledAt).map((m) => m.scheduledAt!.slice(0, 10)))];
  const today = new Date().toISOString().slice(0, 10);
  const [day, setDay] = useState<string>();
  const d = day ?? (days.includes(today) ? today : days[0]);
  const live = (t?.matches ?? []).filter((m) => m.status === 'LIVE' || m.status === 'LIVE_HIDDEN');
  const ofDay = (t?.matches ?? []).filter((m) => m.scheduledAt?.slice(0, 10) === d).sort((a, b) => (a.scheduledAt! < b.scheduledAt! ? -1 : 1));
  const rounds = [...new Set((t?.matches ?? []).map((m) => m.roundLabel ?? ''))];
  const state = (m: PublicTournament['matches'][number]) =>
    m.status === 'FINISHED' ? <Pill tone="g">{m.score ?? 'Terminé'}</Pill> : m.status === 'LIVE' || m.status === 'LIVE_HIDDEN' ? <Pill tone="r">● En direct</Pill> : m.status === 'ABANDONED' ? <Pill tone="s">Abandon</Pill> : m.court ? <Pill tone="b">{m.court}</Pill> : null;

  return (
    <Frame sub="Résultats du tournoi · sans compte" foot="Mineurs : prénom et initiale du nom.">
      <QueryState isPending={q.isPending} error={q.error} refetch={q.refetch}>
        {t && (
          <>
            <h1 className="mt-4 text-[23px] font-semibold">{t.name}</h1>
            <p className="mt-1 text-[13.5px] text-mut">
              {t.startDate === t.endDate ? fD(t.startDate, { weekday: 'short', day: 'numeric', month: 'short' }) : `${fD(t.startDate, { day: 'numeric', month: 'short' })} – ${fD(t.endDate, { day: 'numeric', month: 'short' })}`} · {t.courts.join(', ')}
            </p>
            {t.winner && (
              <Pills className="mt-2">
                <Pill tone="g">🏆 {t.winner}</Pill>
              </Pills>
            )}
            {!t.matches.length ? (
              <div className="mt-5">
                <EmptyState>Le tableau sera affiché ici après le tirage au sort.</EmptyState>
              </div>
            ) : (
              <>
                {live.length > 0 && (
                  <>
                    <h2 className="mt-5 mb-2 text-[18px] font-medium">En ce moment</h2>
                    <div className="flex flex-col gap-2">
                      {live.map((m) => (
                        <Card key={m.id} className="gap-1.5">
                          <span className="text-[13px] text-mut">
                            {m.roundLabel} · {m.court} · <b className="font-semibold text-[#d33]">● En direct</b>
                          </span>
                          <Score a={m.playerA} b={m.playerB} live={m.live} winner={null} finalScore={null} />
                        </Card>
                      ))}
                    </div>
                  </>
                )}
                <div className="mt-5 flex gap-1.5">
                  {(
                    [
                      ['program', 'Programme du jour'],
                      ['board', t.format === 'KNOCKOUT' ? 'Tableau' : 'Journées'],
                    ] as const
                  ).map(([v, l]) => (
                    <button key={v} type="button" aria-pressed={tab === v} onClick={() => setTab(v)} className={`rounded-full px-3.5 py-2 text-sm font-medium ${tab === v ? 'bg-toggle text-bg' : 'bg-btn'}`}>
                      {l}
                    </button>
                  ))}
                </div>
                {tab === 'program' ? (
                  <>
                    {days.length > 1 && (
                      <div className="mt-3 flex flex-wrap gap-1.5">
                        {days.map((x) => (
                          <button key={x} type="button" aria-pressed={x === d} onClick={() => setDay(x)} className={`rounded-full px-3 py-1.5 text-sm ${x === d ? 'bg-sel text-white' : 'bg-fld'}`}>
                            {fD(x, { weekday: 'short', day: 'numeric' })}
                          </button>
                        ))}
                      </div>
                    )}
                    <div className="mt-3 flex flex-col gap-2">
                      {ofDay.map((m) => (
                        <div key={m.id} className="flex items-center justify-between gap-2 rounded-[20px] border-[1.5px] border-line bg-card px-4 py-2.5">
                          <span className="min-w-0">
                            <span className="text-[13px] text-mut">{hour(m.scheduledAt!)} · </span>
                            <b className="font-semibold">
                              {m.playerA.name} – {m.playerB.name}
                            </b>
                            <span className="block text-[12.5px] text-mut">{m.roundLabel}</span>
                          </span>
                          <span className="flex-none">{state(m)}</span>
                        </div>
                      ))}
                    </div>
                  </>
                ) : (
                  rounds.map((r) => (
                    <div key={r} className="mt-4">
                      <h2 className="mb-2 text-[17px] font-medium">{r}</h2>
                      <div className="flex flex-col gap-2">
                        {t.matches
                          .filter((m) => (m.roundLabel ?? '') === r)
                          .map((m) => (
                            <Card key={m.id} className="gap-1">
                              <Score a={m.playerA} b={m.playerB} live={null} winner={m.winner} finalScore={m.status === 'FINISHED' ? m.score : m.status === 'ABANDONED' ? 'Abandon' : m.scheduledAt ? `${fD(m.scheduledAt.slice(0, 10), { weekday: 'short', day: 'numeric' })} ${hour(m.scheduledAt)}${m.court ? ` · ${m.court}` : ''}` : null} />
                            </Card>
                          ))}
                      </div>
                    </div>
                  ))
                )}
                <p className="mt-3 text-xs text-mut">Mise à jour automatique.</p>
              </>
            )}
          </>
        )}
      </QueryState>
    </Frame>
  );
}

/** Lien de suivi d'un match (famille d'un joueur hors club) : score en direct, derniers points, sans compte. */
export function PublicMatchPage() {
  const { token = '' } = useParams();
  const q = useQuery({
    queryKey: ['public-match', token],
    queryFn: () => api.get<PublicMatch>(`/public/matches/${token}`),
    refetchInterval: (query) => (query.state.data?.status === 'LIVE' ? 5_000 : 30_000),
    retry: false,
  });
  const m = q.data;
  const name = (i: 0 | 1) => (i === 0 ? m!.playerA.name : m!.playerB.name).split(' ')[0];
  return (
    <Frame sub="Suivi du match · lien personnel">
      <QueryState isPending={q.isPending} error={q.error} refetch={q.refetch}>
        {m && (
          <>
            <Pills className="mt-4">
              {m.status === 'LIVE' ? <Pill tone="r">● En direct</Pill> : m.status === 'FINISHED' ? <Pill tone="g">Terminé</Pill> : m.status === 'ABANDONED' ? <Pill tone="s">Abandon</Pill> : <Pill tone="s">À venir</Pill>}
              {m.title && <Pill tone="s">{m.title}</Pill>}
              <Pill tone="b">{fD(m.date, { weekday: 'short', day: 'numeric', month: 'short' })}</Pill>
              {m.court && <Pill tone="g">{m.court}</Pill>}
            </Pills>
            <Card className="mt-3">
              <Score a={m.playerA} b={m.playerB} live={m.live} winner={m.winner} finalScore={m.status === 'LIVE' ? null : m.score} />
            </Card>
            {m.live?.lastPoints && m.live.lastPoints.length > 0 && (
              <Card className="mt-3 gap-0">
                <span className="mb-1 text-[13px] font-semibold text-mut">Derniers points</span>
                {m.live.lastPoints.map((p, k) => (
                  <div key={k} className="flex justify-between gap-3 border-t-[1.5px] border-line py-1.5 text-sm">
                    <span>
                      <b className="font-semibold">{name(p.winner)}</b> · {KIND[p.kind] ?? 'Point'}
                    </span>
                    <span className="whitespace-nowrap text-mut">
                      Set {p.set + 1} · {p.game}
                    </span>
                  </div>
                ))}
              </Card>
            )}
            <div className="mt-3 rounded-[18px] bg-fld px-4 py-3 text-[13px] text-mut">
              Lien envoyé par le TCSAY pour ce match seulement.
              {m.expiresAt && ` Valable jusqu’au ${new Date(m.expiresAt).toLocaleString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}.`}
            </div>
          </>
        )}
      </QueryState>
    </Frame>
  );
}
