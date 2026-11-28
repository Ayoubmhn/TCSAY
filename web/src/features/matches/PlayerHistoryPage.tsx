import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router';
import { useAuth, useMe } from '../../auth/AuthContext';
import { KidSelect } from '../../components/KidSelect';
import { Card, EmptyState } from '../../components/ui/Card';
import { QueryState } from '../../components/ui/Loading';
import { PageHeader } from '../../components/ui/PageHeader';
import { Pill } from '../../components/ui/Pill';
import { Section } from '../../components/ui/Section';
import { api } from '../../lib/api';
import { fD, pl } from '../../lib/format';

type History = {
  player: string;
  played: number;
  wins: number;
  losses: number;
  titles: number;
  headToHead: { name: string; club: boolean; wins: number; losses: number }[];
  matches: { id: string; date: string; opponent: string; won: boolean | null; score: string | null; abandoned: boolean; title: string; visibility: 'PUBLIC' | 'CLUB' | 'CONCERNED' }[];
};

const VIS: Record<History['matches'][number]['visibility'], string> = { PUBLIC: 'Public', CLUB: 'Club', CONCERNED: 'Concernés' };

/**
 * Historique des matchs d'un joueur (toutes saisons) : bilan, titres, face à face, derniers matchs et qui peut les voir.
 * Joueur et famille : toujours complet ; entraîneur (ses groupes) et direction : `?joueur=`.
 */
export function PlayerHistoryPage() {
  const me = useMe();
  const { playerId } = useAuth();
  const [params] = useSearchParams();
  const id = params.get('joueur') ?? playerId;
  const q = useQuery({ queryKey: ['match-history', id], queryFn: () => api.get<History>('/matches/player/history', { playerId: id }), enabled: Boolean(id) });
  const h = q.data;
  const family = me.role === 'PARENT' || me.role === 'PLAYER';
  return (
    <>
      <Link to="/matchs" className="text-sm font-medium text-mut hover:underline">
        ‹ Matchs
      </Link>
      <PageHeader title={h ? `Matchs de ${h.player.split(' ')[0]}` : 'Historique des matchs'} subtitle="Toutes saisons · visible par le joueur, sa famille, ses entraîneurs et la direction." />
      {family && (
        <div className="mt-1">
          <KidSelect />
        </div>
      )}
      <QueryState isPending={q.isPending && Boolean(id)} error={q.error} refetch={q.refetch}>
        {h &&
          (h.played || h.matches.length ? (
            <>
              <div className="mt-3 grid grid-cols-3 gap-2">
                {(
                  [
                    [h.played, pl(h.played, 'match(s)').trim()],
                    [`${h.wins} – ${h.losses}`, 'victoires – défaites'],
                    [h.titles, pl(h.titles, 'titre(s)').trim()],
                  ] as const
                ).map(([k, l]) => (
                  <div key={l} className="rounded-[20px] bg-fld px-3.5 py-3">
                    <div className="text-[22px] font-semibold">{k}</div>
                    <div className="text-xs text-mut">{l}</div>
                  </div>
                ))}
              </div>
              {h.headToHead.length > 0 && (
                <Section title="Face à face">
                  <Card className="gap-0">
                    {h.headToHead.map((x) => (
                      <div key={x.name} className="flex justify-between gap-3 border-t-[1.5px] border-line py-2 first:border-t-0">
                        <span>
                          <b className="font-semibold">{x.name}</b>
                          {x.club && <span className="ms-1.5 text-[12px] text-mut">TCSAY</span>}
                        </span>
                        <b className="tabular-nums">
                          {x.wins} – {x.losses}
                        </b>
                      </div>
                    ))}
                  </Card>
                </Section>
              )}
              <Section title="Derniers matchs">
                <div className="flex flex-col gap-2">
                  {h.matches.map((m) => (
                    <Link key={m.id} to={`/matchs/${m.id}`} className="block rounded-[22px] border-[1.5px] border-line bg-card px-4 py-3 hover:border-pri">
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex min-w-0 items-center gap-2">
                          {m.won === null ? <Pill tone="s">Abandon</Pill> : m.won ? <Pill tone="g">Victoire</Pill> : <Pill tone="r">Défaite</Pill>}
                          <b className="font-semibold">{m.opponent}</b>
                        </span>
                        <b className="whitespace-nowrap tabular-nums">{m.score ?? ''}</b>
                      </div>
                      <div className="mt-1.5 flex justify-between gap-2 text-[13px] text-mut">
                        <span>
                          {m.title} · {fD(m.date, { day: 'numeric', month: 'short', year: 'numeric' })}
                        </span>
                        <span className="whitespace-nowrap">{VIS[m.visibility]}</span>
                      </div>
                    </Link>
                  ))}
                </div>
              </Section>
            </>
          ) : (
            <div className="mt-4">
              <EmptyState>Aucun match terminé pour l’instant.</EmptyState>
            </div>
          ))}
      </QueryState>
    </>
  );
}
