import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useMe } from '../../auth/AuthContext';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/Card';
import { SelectField, TextField } from '../../components/ui/Field';
import { QueryState } from '../../components/ui/Loading';
import { Modal } from '../../components/ui/Modal';
import { Note } from '../../components/ui/Note';
import { PageHeader } from '../../components/ui/PageHeader';
import { IconSearch } from '../../components/ui/Icons';
import { Pill } from '../../components/ui/Pill';
import { Section } from '../../components/ui/Section';
import { api } from '../../lib/api';
import { fD, todayIso } from '../../lib/format';
import type { Grid, SlotState } from '../../lib/types';
import { useAction } from '../../lib/useAction';
import { ExternalPicker, type ExternalValue } from './ExternalPicker';
import type { MatchSummary } from './types';

/** Tout acteur peut créer un match pour en suivre le score (spectateur compris) ; il en saisit ensuite les points. */
export function useCanManageMatches() {
  return Boolean(useMe());
}

export function LivePill() {
  return (
    <Pill tone="r">
      <span className="me-1.5 inline-block size-2 animate-pulse rounded-full bg-[#e5484d] align-middle" aria-hidden="true" />
      En direct
    </Pill>
  );
}

/** « Lina Haddad (CT Monastir) » → nom et club (joueur hors club saisi avec son club). */
export function splitClub(name: string): { name: string; club: string | null } {
  const m = /^(.*\S)\s*\(([^()]+)\)$/.exec(name.trim());
  return m ? { name: m[1], club: m[2] } : { name, club: null };
}

/** Carte compacte : noms (vainqueur en gras) et score à droite, puis tournoi, terrain et date en gris. */
function MatchCard({ m }: { m: MatchSummary }) {
  const shown = m.hidden !== 'private';
  const bold = (i: 0 | 1) => (shown && m.winner === i ? 'font-semibold' : 'font-medium');
  const date = fD(m.date, { weekday: 'short', day: 'numeric', month: 'short' });
  const right =
    m.status === 'LIVE' ? (
      <span className="flex items-center gap-1.5 whitespace-nowrap font-semibold text-[#d33]">
        <span className="inline-block size-2 animate-pulse rounded-full bg-[#e5484d]" aria-hidden="true" />
        {m.hidden === 'after' ? 'En direct' : m.score || 'En direct'}
      </span>
    ) : m.status === 'FINISHED' ? (
      <span className="whitespace-nowrap font-semibold tabular-nums">{shown ? m.score : ''}</span>
    ) : m.status === 'SCHEDULED' ? (
      <span className="whitespace-nowrap text-[13.5px]">{date}</span>
    ) : null;
  const info = [
    m.status === 'ABANDONED' ? null : m.title ?? m.kindLabel,
    m.court,
    m.status === 'SCHEDULED' ? null : date,
    m.status === 'LIVE' && m.live && m.hidden !== 'after' ? `${m.live.point[0] || 'AV'}-${m.live.point[1] || 'AV'}` : null,
    m.referee?.name ? `Arbitre : ${m.referee.name}` : null,
  ].filter(Boolean);
  return (
    <Link to={`/matchs/${m.id}`} className="block rounded-[24px] border-[1.5px] border-line bg-card px-4 py-3 hover:border-pri focus-visible:border-pri">
      <div className="flex items-start justify-between gap-3">
        <span className="min-w-0">
          <span className={bold(0)}>{m.playerA.name}</span> <span className="text-mut">–</span> <span className={bold(1)}>{m.playerB.name}</span>
        </span>
        {right}
      </div>
      <div className="mt-1 text-[13px] text-mut">
        {m.status === 'ABANDONED' && (
          <span className="text-[#b3541e]">
            Abandon{m.score ? ` à ${m.score}` : ''}
            {m.endReason ? ` (${m.endReason})` : ''} ·{' '}
          </span>
        )}
        {m.hidden === 'private' && 'Résultat non public · '}
        {m.status === 'ABANDONED' ? [m.title ?? m.kindLabel, ...info].join(' · ') : info.join(' · ')}
      </div>
    </Link>
  );
}

type Filter = 'all' | 'live' | 'mine' | 'tournament' | 'month';

/** Matchs : recherche, filtres, en direct, à venir, terminés (« Voir plus »). Tous les acteurs consultent et peuvent créer un match. */
export function MatchesPage() {
  const q = useQuery({ queryKey: ['matches'], queryFn: () => api.get<MatchSummary[]>('/matches'), refetchInterval: 15_000 });
  const me = useMe();
  const canManage = useCanManageMatches();
  const [creating, setCreating] = useState(false);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [more, setMore] = useState(10);
  const mine = new Set([...me.players.map((p) => p.id), ...(me.playerId ? [me.playerId] : [])]);
  const month = todayIso().slice(0, 7);
  const norm = (x: string) => x.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const words = norm(search).split(/\s+/).filter(Boolean);
  const all = q.data ?? [];
  const list = all.filter((m) => {
    if (filter === 'live' && m.status !== 'LIVE') return false;
    if (filter === 'mine' && !mine.has(m.playerA.id ?? '') && !mine.has(m.playerB.id ?? '')) return false;
    if (filter === 'tournament' && m.kind !== 'TOURNAMENT') return false;
    if (filter === 'month' && m.date.slice(0, 7) !== month) return false;
    const text = norm(`${m.playerA.name} ${m.playerB.name} ${m.title ?? ''} ${m.kindLabel} ${m.court ?? ''}`);
    return words.every((w) => text.includes(w));
  });
  const live = all.filter((m) => m.status === 'LIVE').length;
  const finished = list.filter((m) => m.status === 'FINISHED' || m.status === 'ABANDONED');
  const groups: [string, MatchSummary[]][] = [
    ['En direct', list.filter((m) => m.status === 'LIVE')],
    ['À venir', list.filter((m) => m.status === 'SCHEDULED')],
    ['Terminés', finished.slice(0, more)],
  ];
  const filters: [Filter, string][] = [
    ['all', 'Tous'],
    ['live', live ? `En direct · ${live}` : 'En direct'],
    ...(mine.size ? ([['mine', me.role === 'PARENT' ? 'Mes enfants' : 'Mes matchs']] as [Filter, string][]) : []),
    ['tournament', 'Tournois'],
    ['month', 'Ce mois'],
  ];

  return (
    <>
      <PageHeader
        title="Matchs"
        subtitle="Découvrez les matchs du club en direct et leurs statistiques."
        action={
          canManage && (
            <Button variant="primary" onClick={() => setCreating(true)}>
              + Nouveau match
            </Button>
          )
        }
      />
      <div className="mt-1 flex flex-col gap-2.5">
        <label className="flex items-center gap-2 rounded-[22px] bg-fld px-4 py-2.5 focus-within:outline-2 focus-within:outline-pri">
          <IconSearch size={16} />
          <span className="sr-only">Rechercher</span>
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Rechercher un joueur, un tournoi…"
            className="min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-mut"
          />
        </label>
        <div className="-me-4 flex gap-1.5 overflow-x-auto pe-4 [scrollbar-width:none]" role="group" aria-label="Filtrer les matchs">
          {filters.map(([v, l]) => (
            <button
              key={v}
              type="button"
              aria-pressed={filter === v}
              onClick={() => setFilter(v)}
              className={`flex-none rounded-full px-3.5 py-2 text-sm font-medium ${filter === v ? 'bg-toggle text-bg' : 'bg-btn'}`}
            >
              {l}
            </button>
          ))}
        </div>
      </div>
      <div className="mt-1">
        <QueryState isPending={q.isPending} error={q.error} refetch={q.refetch}>
          {list.length ? (
            groups
              .filter(([, ms]) => ms.length)
              .map(([title, ms]) => (
                <Section key={title} title={title === 'Terminés' ? `Terminés · ${finished.length}` : title}>
                  <div className="flex flex-col gap-2">
                    {ms.map((m) => (
                      <MatchCard key={m.id} m={m} />
                    ))}
                  </div>
                  {title === 'Terminés' && finished.length > more && (
                    <div className="mt-3 flex justify-center">
                      <Button onClick={() => setMore(more + 20)}>Voir plus</Button>
                    </div>
                  )}
                </Section>
              ))
          ) : (
            <div className="mt-5">
              <EmptyState>{all.length ? 'Aucun match ne correspond.' : 'Aucun match pour le moment.'}</EmptyState>
            </div>
          )}
        </QueryState>
      </div>
      <Note>
        Le score se met à jour tout seul pendant le match. Chacun peut créer un match et en saisir les points (même en spectateur) ;
        l’entraîneur des joueurs et la direction peuvent aussi saisir. Les parents sont prévenus au début et à la fin du match.
      </Note>
      {creating && <CreateMatchModal onClose={() => setCreating(false)} />}
    </>
  );
}

const chip = (on: boolean) => `flex-none rounded-full px-3.5 py-2 text-sm font-medium ${on ? 'bg-toggle text-bg' : 'bg-btn'}`;

/** Choix en pastilles (type, format). */
function Chips<T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-xs text-mut">{label}</span>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label={label}>
        {options.map(([v, l]) => (
          <button key={String(v)} type="button" aria-pressed={value === v} onClick={() => onChange(v)} className={chip(value === v)}>
            {l}
          </button>
        ))}
      </div>
    </div>
  );
}

type CourtState = { label: string; tone: 'g' | 'r' | 's'; free: boolean };
const STATE_LABEL: Record<SlotState, CourtState> = {
  free: { label: 'Libre', tone: 'g', free: true },
  short: { label: 'Libre', tone: 'g', free: true },
  mine: { label: 'Déjà réservé', tone: 'r', free: false },
  taken: { label: 'Pris', tone: 'r', free: false },
  group: { label: 'Entraînement', tone: 'r', free: false },
  maintenance: { label: 'Entretien', tone: 's', free: false },
  unlit: { label: 'Pas d’éclairage', tone: 's', free: false },
  closed: { label: 'Fermé', tone: 's', free: false },
  past: { label: 'Passé', tone: 's', free: false },
};

/** État d'un terrain sur toute la durée choisie (demi-heures de la grille de réservation). */
function courtState(grid: Grid | undefined, courtId: string, time: string, minutes: number): CourtState | null {
  const row = grid?.slots.find((r) => r.courtId === courtId);
  if (!row) return null;
  const [h, mi] = time.split(':').map(Number);
  const want = Array.from({ length: Math.max(1, minutes / 30) }, (_, k) => {
    const t = h * 60 + mi + k * 30;
    return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
  });
  for (const t of want) {
    const slot = row.times.find((x) => x.time === t);
    if (!slot) return { label: 'Hors horaires', tone: 's', free: false };
    if (slot.state !== 'free' && slot.state !== 'short') return STATE_LABEL[slot.state];
  }
  return STATE_LABEL.free;
}

/** Création d'un match en deux étapes : joueurs (club ou adversaire extérieur), puis format et terrain. */
function CreateMatchModal({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const players = useQuery({ queryKey: ['match-players'], queryFn: () => api.get<{ id: string; name: string }[]>('/matches/players') });
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [kind, setKind] = useState<'INTERNAL' | 'FRIENDLY' | 'TOURNAMENT'>('INTERNAL');
  const [title, setTitle] = useState('');
  const [date, setDate] = useState(todayIso());
  const [court, setCourt] = useState('');
  // Direction et entraîneurs : terrain réservé, créneau visible dans le planning des terrains.
  const me = useMe();
  const canBook = me.role === 'ADMIN' || me.role === 'COACH';
  const [courtId, setCourtId] = useState('');
  const [time, setTime] = useState('17:00');
  const [duration, setDuration] = useState(90);
  const grid = useQuery({
    queryKey: ['reservations', 'grid', date],
    queryFn: () => api.get<Grid>('/reservations/grid', { date }),
    enabled: canBook && step === 2,
  });
  const courts = (grid.data?.courts ?? []).filter((c) => c.active);
  const [a, setA] = useState('');
  const [aExt, setAExt] = useState<ExternalValue>({ text: '' });
  const [b, setB] = useState('');
  const [bExt, setBExt] = useState<ExternalValue>({ text: '' });
  const family = me.role === 'PARENT' || me.role === 'PLAYER';
  const [visibility, setVisibility] = useState<'CLUB' | 'CONCERNED'>(family ? 'CONCERNED' : 'CLUB');
  const [share, setShare] = useState(false);
  const [format, setFormat] = useState('2x6');
  const [superTB, setSuperTB] = useState(false);
  const [noAd, setNoAd] = useState(false);
  const [tiebreak, setTiebreak] = useState(true);
  const setsToWin = format === '3x6' ? 3 : 2;
  const games = format === '2x4' ? 4 : 6;
  const list = players.data ?? [];
  // Chaque joueur : du club (liste) ou saisi à la main (« EXT », hors club)
  const aSel = a || list[0]?.id || 'EXT';
  const bSel = b || list.find((p) => p.id !== aSel)?.id || 'EXT';
  const side = (sel: string, ext: ExternalValue) => (sel === 'EXT' ? { name: ext.text.trim(), ext: ext.id } : { id: sel });
  const chosen = courtId ? courtState(grid.data, courtId, time, duration) : null;
  const create = useAction(
    () =>
      api.post<{ id: string }>('/matches', {
        kind,
        title: title.trim() || undefined,
        date,
        court: courtId ? undefined : court.trim() || undefined,
        ...(courtId ? { courtId, time, duration } : {}),
        playerAId: side(aSel, aExt).id,
        playerAName: side(aSel, aExt).name,
        playerAExternalId: side(aSel, aExt).ext,
        playerBId: side(bSel, bExt).id,
        playerBName: side(bSel, bExt).name,
        playerBExternalId: side(bSel, bExt).ext,
        visibility,
        share,
        setsToWin,
        games,
        tiebreak: tiebreak || superTB,
        superTB,
        noAd,
      }),
    { invalidate: [['matches'], ['reservations']], success: 'Match créé.', onSuccess: (r) => navigate(`/matchs/${r.id}`) },
  );
  const ready = (aSel !== 'EXT' || aExt.text.trim()) && (bSel !== 'EXT' || bExt.text.trim()) && (aSel === 'EXT' || aSel !== bSel);
  const steps = (
    <div className="mb-1 text-[13px] text-mut">
      <span className={step === 1 ? 'font-semibold text-pri' : ''}>1. Joueurs</span> › <span className={step === 2 ? 'font-semibold text-pri' : ''}>2. Format et terrain</span> ›{' '}
      <span className={step === 3 ? 'font-semibold text-pri' : ''}>3. Qui peut voir</span>
    </div>
  );

  return (
    <Modal
      open
      title="Nouveau match"
      onClose={onClose}
      footer={
        step === 1 ? (
          <>
            <Button onClick={onClose}>Annuler</Button>
            <Button variant="primary" data-primary onClick={() => setStep(2)} disabled={!ready}>
              Suivant ›
            </Button>
          </>
        ) : step === 2 ? (
          <>
            <Button onClick={() => setStep(1)}>‹ Retour</Button>
            <Button variant="primary" data-primary onClick={() => setStep(3)} disabled={chosen !== null && !chosen.free}>
              Suivant ›
            </Button>
          </>
        ) : (
          <>
            <Button onClick={() => setStep(2)}>‹ Retour</Button>
            <Button variant="primary" data-primary onClick={() => create.mutate()} disabled={!ready || create.isPending || (chosen !== null && !chosen.free)}>
              Créer le match
            </Button>
          </>
        )
      }
    >
      {steps}
      {step === 1 ? (
        <div className="flex flex-col gap-3">
          <Chips
            label="Type"
            value={kind}
            onChange={setKind}
            options={[
              ['INTERNAL', 'Interne'],
              ['FRIENDLY', 'Amical'],
              ['TOURNAMENT', 'Tournoi'],
            ]}
          />
          {kind !== 'INTERNAL' && (
            <TextField label={kind === 'TOURNAMENT' ? 'Tournoi, tour' : 'Titre (facultatif)'} value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} placeholder="ex. Open de Sayada U14 · quart" />
          )}
          <SelectField label="Joueur A" value={aSel} onChange={(e) => setA(e.target.value)}>
            {list.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
            <option value="EXT">Joueur hors club…</option>
          </SelectField>
          {aSel === 'EXT' && <ExternalPicker label="Joueur A hors club" value={aExt} onChange={setAExt} />}
          <SelectField label="Joueur B" value={bSel} onChange={(e) => setB(e.target.value)}>
            {list
              .filter((p) => p.id !== aSel)
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            <option value="EXT">Joueur hors club…</option>
          </SelectField>
          {bSel === 'EXT' && <ExternalPicker label="Joueur B hors club" value={bExt} onChange={setBExt} />}
          <div className="grid grid-cols-[1fr_120px] gap-2">
            <TextField label="Date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            {canBook && <TextField label="Heure" type="time" step={1800} value={time} onChange={(e) => setTime(e.target.value)} />}
          </div>
        </div>
      ) : step === 3 ? (
        <div className="flex flex-col gap-2" role="radiogroup" aria-label="Résultat et score visibles par">
          <span className="text-xs text-mut">Résultat et score visibles par</span>
          {(
            [
              ['CLUB', 'Tout le club', 'Tous les comptes du club, dans Matchs et sur l’accueil.'],
              ['CONCERNED', 'Les concernés', 'Les 2 joueurs, leurs parents, leurs entraîneurs, l’arbitre et la direction.'],
            ] as const
          ).map(([v, t, sub]) => (
            <button
              key={v}
              type="button"
              role="radio"
              aria-checked={visibility === v}
              onClick={() => setVisibility(v)}
              className={`flex gap-3 rounded-[20px] border-[1.5px] px-3.5 py-3 text-start ${visibility === v ? 'border-sel bg-[color-mix(in_srgb,var(--sel)_9%,var(--card))]' : 'border-line'}`}
            >
              <span className={`mt-0.5 grid size-5 flex-none place-items-center rounded-full border-2 ${visibility === v ? 'border-sel' : 'border-mut'}`}>
                {visibility === v && <i className="size-2.5 rounded-full bg-sel" />}
              </span>
              <span>
                <b className="font-semibold">{t}</b>
                <span className="block text-[13px] text-mut">{sub}</span>
              </span>
            </button>
          ))}
          <span className="mt-2 text-xs text-mut">Hors du club</span>
          <label className="flex items-center justify-between gap-3 rounded-[20px] border-[1.5px] border-line px-3.5 py-3">
            <span>
              <b className="font-semibold">Lien de suivi</b>
              <span className="block text-[13px] text-mut">Pour une famille hors club : ce match seulement, expire 48 h après la fin.</span>
            </span>
            <input type="checkbox" className="size-5 flex-none" checked={share} onChange={(e) => setShare(e.target.checked)} />
          </label>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <Chips
            label="Format"
            value={format}
            onChange={setFormat}
            options={[
              ['2x6', '2 sets de 6 jeux'],
              ['2x4', '2 sets de 4 jeux'],
              ['3x6', '3 sets de 6 jeux'],
            ]}
          />
          <div className="flex flex-col gap-2 text-sm">
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={superTB} onChange={(e) => setSuperTB(e.target.checked)} /> Dernier set : super tie-break à 10 points
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={tiebreak || superTB} disabled={superTB} onChange={(e) => setTiebreak(e.target.checked)} /> Tie-break à égalité de jeux
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={noAd} onChange={(e) => setNoAd(e.target.checked)} /> Point décisif à 40-40
            </label>
          </div>
          {canBook ? (
            <>
              <div className="flex items-end justify-between gap-2">
                <span className="text-xs text-mut">Terrain · {fD(date, { weekday: 'short', day: 'numeric', month: 'short' })} à {time}</span>
                <select aria-label="Durée réservée" value={duration} onChange={(e) => setDuration(Number(e.target.value))} className="rounded-full bg-fld px-3 py-1.5 text-sm">
                  {[60, 90, 120, 150, 180, 240].map((d) => (
                    <option key={d} value={d}>
                      {d % 60 ? `${Math.floor(d / 60)} h 30` : `${d / 60} h`}
                    </option>
                  ))}
                </select>
              </div>
              <QueryState isPending={grid.isPending} error={grid.error} refetch={grid.refetch}>
                <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Terrain">
                  {courts.map((c) => {
                    const st = courtState(grid.data, c.id, time, duration);
                    const on = courtId === c.id;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        role="radio"
                        aria-checked={on}
                        disabled={!st?.free}
                        onClick={() => setCourtId(on ? '' : c.id)}
                        className={`flex flex-col items-start gap-1.5 rounded-[20px] border-[1.5px] px-3 py-2.5 text-start disabled:opacity-70 ${on ? 'border-sel bg-[color-mix(in_srgb,var(--sel)_9%,var(--card))]' : 'border-line'}`}
                      >
                        <b className="font-semibold">{c.name}</b>
                        {st && <Pill tone={st.tone}>{st.label}</Pill>}
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    role="radio"
                    aria-checked={!courtId}
                    onClick={() => setCourtId('')}
                    className={`flex flex-col items-start justify-center gap-1 rounded-[20px] border-[1.5px] px-3 py-2.5 text-start ${!courtId ? 'border-sel bg-[color-mix(in_srgb,var(--sel)_9%,var(--card))]' : 'border-line'}`}
                  >
                    <b className="font-semibold">Sans réservation</b>
                    <span className="text-[12.5px] text-mut">Terrain noté à la main</span>
                  </button>
                </div>
              </QueryState>
              {courtId ? (
                <span className="text-sm">
                  Le terrain est réservé de {time} pour {duration % 60 ? `${Math.floor(duration / 60)} h 30` : `${duration / 60} h`} (créneau dans le planning des terrains).
                </span>
              ) : (
                <TextField label="Terrain (facultatif)" value={court} maxLength={40} onChange={(e) => setCourt(e.target.value)} placeholder="ex. Court 2" />
              )}
            </>
          ) : (
            <TextField label="Terrain (facultatif)" value={court} maxLength={40} onChange={(e) => setCourt(e.target.value)} placeholder="ex. Court 2" />
          )}
        </div>
      )}
    </Modal>
  );
}
