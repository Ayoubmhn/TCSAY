import { useQueries, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useAuth, useMe } from '../../auth/AuthContext';
import { KidSelect } from '../../components/KidSelect';
import { ResolutionPill } from '../../components/SlotInfo';
import { Calendar } from '../../components/ui/Calendar';
import { Card, CardGrid, CardRow, CardSubtitle, CardText, EmptyState } from '../../components/ui/Card';
import { Filters } from '../../components/ui/Field';
import { QueryState } from '../../components/ui/Loading';
import { PageHeader } from '../../components/ui/PageHeader';
import { Pill, Pills } from '../../components/ui/Pill';
import { Section } from '../../components/ui/Section';
import { api } from '../../lib/api';
import { DAY_NAMES, fD, todayIso } from '../../lib/format';
import type { PersonRef, PlayerSession, Slot } from '../../lib/types';
import { Segmented } from '../../components/ui/Segmented';
import { useViewMode, ViewToggle } from '../../components/ui/ViewToggle';
import { PlayerCounterCard } from '../../features/counter/PlayerCounterCard';

type Data = {
  groups: { id: string; name: string; slots: Slot[] }[];
  sessions: PlayerSession[];
};

/** Couleur de chaque personne de la famille (calendrier, cartes). */
const FAMILY_COLORS = ['#7f9cf5', '#f19ac0', '#5fbf7a', '#f0b35a', '#9a8cf0'];

type Person = PersonRef & { self?: boolean; color: string; label: string };

function SessionCard({ s, who }: { s: PlayerSession; who?: Person }) {
  const status = s.change?.kind === 'POSTPONED' ? (
    <Pill tone="r">Reportée</Pill>
  ) : s.change?.kind === 'CANCELLED' ? (
    <Pill tone="r">Annulée</Pill>
  ) : s.resolution === 'CANCELLED' ? (
    <Pill tone="r">Annulée</Pill>
  ) : !s.past ? (
    <Pill tone="g">Confirmée</Pill>
  ) : s.attendance === 'ABSENT' ? (
    <Pill tone="r">Absent</Pill>
  ) : s.attendance === 'LATE' ? (
    <Pill tone="b">En retard</Pill>
  ) : s.attendance === 'PRESENT' ? (
    <Pill tone="g">Présent</Pill>
  ) : (
    <Pill tone="s">Non pointé</Pill>
  );
  return (
    <Card>
      <CardRow>
        <h3>{s.groupName}</h3>
        {status}
      </CardRow>
      <Pills>
        {who && (
          <Pill tone="s">
            <span aria-hidden="true" className="me-1.5 inline-block h-2 w-2 rounded-full align-middle" style={{ background: who.color }} />
            {who.label}
          </Pill>
        )}
        <ResolutionPill resolution={s.resolution === 'CANCELLED' ? null : s.resolution} replacement={s.replacement} />
        <Pill tone="b">{fD(s.date)}</Pill>
        <Pill tone="b">
          {s.startTime} – {s.endTime}
        </Pill>
        {s.court && <Pill tone="g">{s.court.name}</Pill>}
        {s.kind === 'PHYSICAL' && <Pill tone="s">Séance physique</Pill>}
        {s.holiday && <Pill tone="s">{s.holiday}</Pill>}
        {s.change?.kind === 'MOVED' && <Pill tone="s">Déplacée : terrain pris par un tournoi</Pill>}
        {s.change?.kind === 'CANCELLED' && <Pill tone="s">{`${s.change.reason} · à rattraper`}</Pill>}
      </Pills>
      {s.coaches.length > 0 && (
        <CardText>
          {s.coaches.length > 1 ? 'Coachs' : 'Coach'} {s.coaches.map((c) => `${c.firstName} ${c.lastName}`.trim()).join(', ')}
        </CardText>
      )}
    </Card>
  );
}

type FamilySession = PlayerSession & { who: Person };

/**
 * Parent (plusieurs personnes : enfants, et lui-même s'il joue) : toutes les séances de la famille dans une seule
 * liste, une couleur par personne. Un enfant dont l'accès est fermé (paiement) est signalé sans bloquer les autres.
 */
function FamilySessions({ people, view }: { people: Person[]; view: 'list' | 'cards' }) {
  const [day, setDay] = useState(todayIso());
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
  const up = all.filter((s) => !s.past).slice(0, 10);
  const past = all.filter((s) => s.past).reverse().slice(0, 8);
  const daySessions = all.filter((s) => s.date === day);
  const key = (s: FamilySession) => s.who.id + s.slotId + s.date;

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
      <div className="mt-2.5 grid grid-cols-1 items-start gap-4 min-[1101px]:grid-cols-[minmax(0,1fr)_300px]">
        <Calendar dots={new Set(all.map((s) => s.date))} dotColors={colors} value={day} onChange={setDay} />
        <Card>
          <CardSubtitle>{fD(day, { weekday: 'long', day: 'numeric', month: 'long' })}</CardSubtitle>
          {daySessions.length ? (
            daySessions.map((s) => (
              <div key={key(s)} className="flex flex-col gap-2.5 border-s-4 ps-3" style={{ borderColor: s.who.color }}>
                <h3>
                  {s.who.label} · {s.groupName}
                </h3>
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
      </div>
      <Section title="À venir">
        {up.length ? (
          <CardGrid list={view === 'list'}>
            {up.map((s) => (
              <SessionCard key={key(s)} s={s} who={s.who} />
            ))}
          </CardGrid>
        ) : (
          <EmptyState>Aucune séance à venir.</EmptyState>
        )}
      </Section>
      {people.filter((p) => !closed.includes(p)).map((p) => (
        <div key={p.id} className="mt-5">
          <CardSubtitle>{p.self ? 'Mes séances' : `Séances de ${p.firstName}`}</CardSubtitle>
          <PlayerCounterCard playerId={p.id} />
        </div>
      ))}
      <Section title="Passées">
        {past.length ? (
          <CardGrid list={view === 'list'}>
            {past.map((s) => (
              <SessionCard key={key(s)} s={s} who={s.who} />
            ))}
          </CardGrid>
        ) : (
          <EmptyState>Aucune séance passée.</EmptyState>
        )}
      </Section>
    </QueryState>
  );
}

/** Mes séances (vSes) : calendrier, séances à venir puis passées. Parent : toute la famille ou une personne. */
export function SessionsPage() {
  const me = useMe();
  const { setPlayerId } = useAuth();
  const people: Person[] =
    me.role === 'PARENT'
      ? me.players.map((p, i) => ({ ...p, color: FAMILY_COLORS[i % FAMILY_COLORS.length], label: p.self ? 'Moi' : p.firstName }))
      : [];
  const [who, setWho] = useState<string>('all');
  const [view, setView] = useViewMode('mes-seances');
  if (people.length < 2) return <OnePerson />;
  const pick = (v: string) => {
    setWho(v);
    if (v !== 'all') setPlayerId(v);
  };
  return (
    <>
      <PageHeader title="Mes séances" subtitle="Découvrez les entraînements à venir et passés de toute la famille." action={<ViewToggle value={view} onChange={setView} />} />
      <div data-guide="enfant" className="mb-1">
      <Segmented
        label="Choisir le joueur"
        value={who}
        onChange={pick}
        options={[{ value: 'all', label: 'Toute la famille' }, ...people.map((p) => ({ value: p.id, label: p.label }))]}
      />
      </div>
      {who === 'all' ? <FamilySessions people={people} view={view} /> : <OnePerson hideSelect />}
    </>
  );
}

/** Une seule personne (joueur, parent d'un seul enfant, ou personne choisie). */
function OnePerson({ hideSelect }: { hideSelect?: boolean }) {
  const [view, setView] = useViewMode('mes-seances');
  const { playerId } = useAuth();
  const [day, setDay] = useState(todayIso());
  const q = useQuery({
    queryKey: ['sessions', 'player', playerId],
    queryFn: () => api.get<Data>('/sessions/player', { playerId }),
    enabled: Boolean(playerId),
  });
  const sessions = q.data?.sessions ?? [];
  const up = sessions.filter((s) => !s.past).slice(0, 6);
  const past = sessions.filter((s) => s.past).reverse().slice(0, 6);
  const daySessions = sessions.filter((s) => s.date === day);

  return (
    <>
      {!hideSelect && <PageHeader title="Mes séances" subtitle="Découvrez vos entraînements à venir et passés." action={<ViewToggle value={view} onChange={setView} />} />}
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
            <div className="mt-2.5 grid grid-cols-1 items-start gap-4 min-[1101px]:grid-cols-[minmax(0,1fr)_300px]">
              <Calendar dots={new Set(sessions.map((s) => s.date))} value={day} onChange={setDay} />
              <Card>
                <CardSubtitle>{fD(day, { weekday: 'long', day: 'numeric', month: 'long' })}</CardSubtitle>
                {daySessions.length ? (
                  daySessions.map((s) => (
                    <div key={s.slotId} className="flex flex-col gap-2.5">
                      <h3>{s.groupName}</h3>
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
            </div>
            <Section title="À venir">
              {up.length ? (
                <CardGrid list={view === 'list'}>
                  {up.map((s) => (
                    <SessionCard key={s.slotId + s.date} s={s} />
                  ))}
                </CardGrid>
              ) : (
                <EmptyState>Aucune séance à venir.</EmptyState>
              )}
            </Section>
            <div className="mt-5">
              <PlayerCounterCard playerId={playerId} />
            </div>
            <Section title="Passées">
              {past.length ? (
                <CardGrid list={view === 'list'}>
                  {past.map((s) => (
                    <SessionCard key={s.slotId + s.date} s={s} />
                  ))}
                </CardGrid>
              ) : (
                <EmptyState>Aucune séance passée.</EmptyState>
              )}
            </Section>
          </>
        )}
      </QueryState>
    </>
  );
}
