import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Card, CardRow, Kpi } from '../../components/ui/Card';
import { Pill } from '../../components/ui/Pill';
import { api } from '../../lib/api';
import { fD, pl } from '../../lib/format';
import type { PlayerCounter } from '../../lib/types';
import { CounterBar, CounterLines, PERIODS, periodRange } from './SessionCounter';

const short = (iso: string) => fD(iso, { day: 'numeric', month: 'short' });

/** Solde du programme : séances données − prévues (en avance, en retard ou à jour). */
function balanceTile(n: number) {
  if (n > 0) return { n: `+${n}`, label: 'en avance sur le programme', color: 'text-[#2f9e5b]' };
  if (n < 0) return { n, label: 'en retard sur le programme', color: 'text-[#c2410c]' };
  return { n: 0, label: 'à jour sur le programme' };
}

/**
 * Joueur / parent : compteur des séances de l'enfant (prévues par le club, données, à rattraper par le club) et ses
 * propres absences, jamais dues par le club. Aucun montant.
 */
export function PlayerCounterCard({ playerId }: { playerId?: string | null }) {
  const [period, setPeriod] = useState('month');
  const range = periodRange(period);
  const q = useQuery({
    queryKey: ['session-counter', 'player', playerId, period],
    queryFn: () => api.get<PlayerCounter>('/session-counter/player', { playerId: playerId ?? undefined, from: range.from, to: range.to }),
    enabled: Boolean(playerId),
  });
  if (!q.data?.groups.length) return null;
  return (
    <div className="flex flex-col gap-3">
      {q.data.groups.map((c) => (
        <Card key={c.group.id}>
          <CardRow>
            <h3>Compteur des séances</h3>
            <div className="flex flex-wrap items-center gap-2">
              <Pill tone="b">{c.group.name}</Pill>
              <select aria-label="Période" value={period} onChange={(e) => setPeriod(e.target.value)} className="rounded-full border-0 bg-fld px-3 py-1.5 text-[13px]">
                {PERIODS.map((p) => (
                  <option key={p.v} value={p.v}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>
          </CardRow>
          <div className="grid grid-cols-2 gap-2.5 min-[761px]:grid-cols-3">
            {[
              { n: c.planned.sessions, label: 'prévues par le club' },
              { n: c.given.sessions, label: 'données' },
              // Séances en plus : stage, vacances, séance ajoutée (rattrapage d'abord, sinon avance).
              { n: c.extra.length ? `+${c.extra.length}` : 0, label: 'séances en plus (avance, stage)', color: c.extra.length ? 'text-pri' : '' },
              { n: c.owed, label: 'à rattraper par le club', color: c.owed ? 'text-[#c2410c]' : '' },
              { n: c.absences.length, label: pl(c.absences.length, 'absence(s) du joueur') },
              balanceTile(c.balance.sessions),
            ].map((k) => (
              <div key={k.label} className="flex flex-col gap-1 rounded-[18px] bg-fld px-3.5 py-3">
                <span className={k.color}>
                  <Kpi>{k.n}</Kpi>
                </span>
                <span className="text-[12.5px] text-mut">{k.label}</span>
              </div>
            ))}
          </div>
          <CounterBar c={c} />
          <span className="text-[13px] font-semibold">Séances manquées et séances en plus</span>
          <CounterLines c={c} limit={6} withMakeups />
          {c.absences.length > 0 && (
            <div className="flex flex-col">
              {c.absences.slice(0, 4).map((a) => (
                <div key={a.date + a.startTime} className="flex items-center justify-between gap-2 border-t border-line py-2 text-[13.5px]">
                  <span>{`${short(a.date)} · absent`}</span>
                  <Pill tone="r">Absence du joueur</Pill>
                </div>
              ))}
            </div>
          )}
          <span className="text-[12.5px] text-mut">
            Une séance en plus (stage, séance ajoutée) rattrape d’abord une séance annulée par le club ; sinon elle compte « en avance ».
            Les absences du joueur ne sont pas rattrapées. Une question : « Réclamations ».
          </span>
        </Card>
      ))}
    </div>
  );
}
