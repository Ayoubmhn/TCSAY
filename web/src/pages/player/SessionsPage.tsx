import { useQueries, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useAuth, useMe } from '../../auth/AuthContext';
import { KidSelect } from '../../components/KidSelect';
import { IconButton } from '../../components/ui/Button';
import { Calendar } from '../../components/ui/Calendar';
import { Card, CardRow, CardSubtitle, EmptyState } from '../../components/ui/Card';
import { Filters } from '../../components/ui/Field';
import { QueryState } from '../../components/ui/Loading';
import { PageHeader } from '../../components/ui/PageHeader';
import { Pill, Pills } from '../../components/ui/Pill';
import { api } from '../../lib/api';
import { addDays, DAY_NAMES, fD, todayIso, weekdayOf } from '../../lib/format';
import type { PersonRef, PlayerSession, Slot } from '../../lib/types';
import { Segmented } from '../../components/ui/Segmented';
import { PlayerCounterCard } from '../../features/counter/PlayerCounterCard';

type Data = {
  groups: { id: string; name: string; slots: Slot[] }[];
  sessions: PlayerSession[];
};

/** Couleur de chaque personne de la famille (calendrier, grille). */
const FAMILY_COLORS = ['#7f9cf5', '#f19ac0', '#5fbf7a', '#f0b35a', '#9a8cf0'];

type Person = PersonRef & { self?: boolean; color: string; label: string };

/** Séance annulée ou reportée : barrée dans la grille, avec son libellé. */
const isOff = (s: PlayerSession) => s.change?.kind === 'CANCELLED' || s.change?.kind === 'POSTPONED' || s.resolution === 'CANCELLED';
const offLabel = (s: PlayerSession) => (s.change?.kind === 'POSTPONED' ? 'Reportée' : isOff(s) ? 'Annulée' : null);

/** Affichage « Semaine » (grille) ou « Calendrier » (mois + jour), mémorisé sur l'appareil. */
function usePlanVue(): ['week' | 'cal', (v: 'week' | 'cal') => void] {
  const key = 'tcsay-seances-plan';
  const [vue, setVue] = useState<'week' | 'cal'>(() => {
    try {
      return localStorage.getItem(key) === 'cal' ? 'cal' : 'week';
    } catch {
      return 'week';
    }
  });
  const set = (v: 'week' | 'cal') => {
    setVue(v);
    try {
      localStorage.setItem(key, v);
    } catch {
      /* stockage indisponible : choix gardé pour la session */
    }
  };
  return [vue, set];
}

const WD = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'];

/**
 * Grille de la semaine (lecture seule) : 7 colonnes Lun → Dim, les séances de chaque jour en blocs.
 * Famille : une couleur par personne ; joueur seul : indigo. Même grille pour parent et joueur.
 */
function WeekGrid({ sessions, day, onDay, multi }: { sessions: (PlayerSession & { who?: Person })[]; day: string; onDay: (d: string) => void; multi?: boolean }) {
  const start = addDays(day, -((weekdayOf(day) + 6) % 7));
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  const today = todayIso();
  const byDay = (d: string) => sessions.filter((s) => s.date === d).sort((a, b) => a.startTime.localeCompare(b.startTime));

  return (
    <Card>
      <CardRow>
        <div className="flex min-w-0 flex-1 items-center justify-between gap-2">
          <IconButton aria-label="Semaine précédente" onClick={() => onDay(addDays(day, -7))}>
            ‹
          </IconButton>
          <h3 className="min-w-0 flex-1 truncate text-center">Semaine du {fD(days[0], { day: 'numeric', month: 'long' })}</h3>
          <IconButton aria-label="Semaine suivante" onClick={() => onDay(addDays(day, 7))}>
            ›
          </IconButton>
        </div>
      </CardRow>
      <div className="-mx-1 overflow-x-auto px-1 pb-1">
        <div className="grid min-w-[760px] grid-cols-7 gap-2">
          {days.map((d, i) => {
            const list = byDay(d);
            return (
              <div key={d} className="min-w-0">
                <button
                  type="button"
                  onClick={() => onDay(d)}
                  aria-pressed={d === day}
                  className={`mb-1.5 w-full rounded-[14px] py-1.5 text-center text-xs font-semibold ${
                    d === day ? 'bg-sel text-white' : 'bg-day text-fg'
                  } ${d === today && d !== day ? 'outline outline-[1.5px] -outline-offset-[1.5px] outline-fg' : ''}`}
                >
                  {WD[i]} {Number(d.slice(8))}
                </button>
                <div className="flex flex-col gap-1.5">
                  {list.length ? (
                    list.map((s) => (
                      <div
                        key={(s.who?.id ?? '') + s.slotId + s.date}
                        className="rounded-[14px] border-[1.5px] border-s-4 border-line bg-card p-2 text-[12px]"
                        style={{ borderInlineStartColor: s.who?.color ?? 'var(--pri)' }}
                      >
                        <div className={`font-semibold ${isOff(s) ? 'text-mut line-through' : ''}`}>
                          {s.startTime}–{s.endTime}
                        </div>
                        {multi && s.who && (
                          <div className="truncate font-medium" style={{ color: s.who.color }}>
                            {s.who.label}
                          </div>
                        )}
                        <div className="truncate text-mut">{s.groupName}</div>
                        {s.court && <div className="truncate text-mut">{s.court.name}</div>}
                        {offLabel(s) ? <div className="text-mut">{offLabel(s)}</div> : s.holiday ? <div className="truncate text-mut">{s.holiday}</div> : null}
                      </div>
                    ))
                  ) : (
                    <div className="py-2 text-center text-[11px] text-mut">—</div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </Card>
  );
}

/** Bascule « Semaine / Calendrier » (alignée à droite, au-dessus du planning). */
function PlanToggle({ vue, onChange }: { vue: 'week' | 'cal'; onChange: (v: 'week' | 'cal') => void }) {
  return (
    <div className="mt-2.5 flex justify-end">
      <Segmented
        label="Affichage du planning"
        value={vue}
        onChange={onChange}
        options={[
          { value: 'week', label: 'Semaine' },
          { value: 'cal', label: 'Calendrier' },
        ]}
      />
    </div>
  );
}

/** Le jour choisi dans la vue Calendrier : ses séances (famille : préfixées du prénom et bordées de sa couleur). */
function DayCard({ day, sessions }: { day: string; sessions: (PlayerSession & { who?: Person })[] }) {
  const daySessions = sessions.filter((s) => s.date === day);
  return (
    <Card>
      <CardSubtitle>{fD(day, { weekday: 'long', day: 'numeric', month: 'long' })}</CardSubtitle>
      {daySessions.length ? (
        daySessions.map((s) => (
          <div key={(s.who?.id ?? '') + s.slotId + s.date} className={`flex flex-col gap-2.5 ${s.who ? 'border-s-4 ps-3' : ''}`} style={s.who ? { borderColor: s.who.color } : undefined}>
            <h3>{s.who ? `${s.who.label} · ${s.groupName}` : s.groupName}</h3>
            <Pills>
              <Pill tone="b">
                {s.startTime} – {s.endTime}
              </Pill>
              {s.court && <Pill tone="g">{s.court.name}</Pill>}
            </Pills>
          </div>
        ))
      ) : (
        <span className="text-mut">Pas de séance ce jour.</span>
      )}
    </Card>
  );
}

type FamilySession = PlayerSession & { who: Person };

/**
 * Parent (plusieurs personnes : enfants, et lui-même s'il joue) : la grille de la semaine de toute la famille,
 * une couleur par personne, puis le compteur de chaque personne. Un enfant dont l'accès est fermé (paiement)
 * est signalé sans bloquer les autres.
 */
function FamilySessions({ people }: { people: Person[] }) {
  const [day, setDay] = useState(todayIso());
  const [vue, setVue] = usePlanVue();
  const qs = useQueries({
    queries: people.map((p) => ({
      queryKey: ['sessions', 'player', p.id],
      queryFn: () => api.get<Data>('/sessions/player', { playerId: p.id }),
      retry: false,
    })),
  });
  const pending = qs.some((q) => q.isPending);
  const all: FamilySession[] = qs
    .flatMap((q, i) => (q.data?.sessions ?? []).map((s) => ({ ...s, who: people[i] })))
    .sort((a, b) => (a.date + a.startTime).localeCompare(b.date + b.startTime));
  const closed = people.filter((_, i) => qs[i].error);
  const colors = new Map<string, string[]>();
  for (const s of all) {
    const list = colors.get(s.date) ?? [];
    if (!list.includes(s.who.color)) list.push(s.who.color);
    colors.set(s.date, list);
  }

  return (
    <QueryState isPending={pending} error={null} refetch={() => qs.forEach((q) => q.refetch())}>
      <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[13px]">
        {people.map((p) => (
          <span key={p.id} className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="h-2.5 w-2.5 rounded-full" style={{ background: p.color }} />
            {p.label}
          </span>
        ))}
      </div>
      {closed.map((p) => (
        <p key={p.id} className="mt-2 text-[13px] text-mut">
          {p.self ? 'Vos séances ne sont' : `Les séances de ${p.firstName} ne sont`} pas affichées : {String(qs[people.indexOf(p)].error?.message ?? 'accès fermé')}
        </p>
      ))}
      <PlanToggle vue={vue} onChange={setVue} />
      {vue === 'week' ? (
        <div className="mt-2">
          <WeekGrid sessions={all} day={day} onDay={setDay} multi />
        </div>
      ) : (
        <div className="mt-2 grid grid-cols-1 items-start gap-4 min-[1101px]:grid-cols-[minmax(0,1fr)_300px]">
          <Calendar dots={new Set(all.map((s) => s.date))} dotColors={colors} value={day} onChange={setDay} />
          <DayCard day={day} sessions={all} />
        </div>
      )}
      {people.filter((p) => !closed.includes(p)).map((p) => (
        <div key={p.id} className="mt-5">
          <CardSubtitle>{p.self ? 'Mes séances' : `Séances de ${p.firstName}`}</CardSubtitle>
          <PlayerCounterCard playerId={p.id} />
        </div>
      ))}
    </QueryState>
  );
}

/** Mes séances (vSes) : grille de la semaine (ou calendrier) puis compteur. Parent : toute la famille ou une personne. */
export function SessionsPage() {
  const me = useMe();
  const { setPlayerId } = useAuth();
  const people: Person[] =
    me.role === 'PARENT'
      ? me.players.map((p, i) => ({ ...p, color: FAMILY_COLORS[i % FAMILY_COLORS.length], label: p.self ? 'Moi' : p.firstName }))
      : [];
  const [who, setWho] = useState<string>('all');
  if (people.length < 2) return <OnePerson />;
  const pick = (v: string) => {
    setWho(v);
    if (v !== 'all') setPlayerId(v);
  };
  return (
    <>
      <PageHeader title="Mes séances" subtitle="Le planning de la semaine de toute la famille." />
      <div data-guide="enfant" className="mb-1">
        <Segmented
          label="Choisir le joueur"
          value={who}
          onChange={pick}
          options={[{ value: 'all', label: 'Toute la famille' }, ...people.map((p) => ({ value: p.id, label: p.label }))]}
        />
      </div>
      {who === 'all' ? <FamilySessions people={people} /> : <OnePerson hideSelect />}
    </>
  );
}

/** Une seule personne (joueur, parent d'un seul enfant, ou personne choisie). */
function OnePerson({ hideSelect }: { hideSelect?: boolean }) {
  const [vue, setVue] = usePlanVue();
  const { playerId } = useAuth();
  const [day, setDay] = useState(todayIso());
  const q = useQuery({
    queryKey: ['sessions', 'player', playerId],
    queryFn: () => api.get<Data>('/sessions/player', { playerId }),
    enabled: Boolean(playerId),
  });
  const sessions = q.data?.sessions ?? [];

  return (
    <>
      {!hideSelect && <PageHeader title="Mes séances" subtitle="Votre planning de la semaine." />}
      <Filters>
        {!hideSelect && <KidSelect />}
        {q.data?.groups.map((g) => (
          <span key={g.id} className="contents">
            <Pill tone="s">{g.name}</Pill>
            <Pill tone="b">{g.slots.map((x) => `${DAY_NAMES[x.day]} ${x.startTime}`).join(' · ') || 'Créneaux à définir'}</Pill>
          </span>
        ))}
      </Filters>
      <QueryState isPending={q.isPending} error={q.error} refetch={q.refetch}>
        {q.data && q.data.groups.length === 0 ? (
          <EmptyState>Aucun groupe d’entraînement pour ce joueur.</EmptyState>
        ) : (
          <>
            <PlanToggle vue={vue} onChange={setVue} />
            {vue === 'week' ? (
              <div className="mt-2">
                <WeekGrid sessions={sessions} day={day} onDay={setDay} />
              </div>
            ) : (
              <div className="mt-2 grid grid-cols-1 items-start gap-4 min-[1101px]:grid-cols-[minmax(0,1fr)_300px]">
                <Calendar dots={new Set(sessions.map((s) => s.date))} value={day} onChange={setDay} />
                <DayCard day={day} sessions={sessions} />
              </div>
            )}
            <div className="mt-5">
              <PlayerCounterCard playerId={playerId} />
            </div>
          </>
        )}
      </QueryState>
    </>
  );
}
