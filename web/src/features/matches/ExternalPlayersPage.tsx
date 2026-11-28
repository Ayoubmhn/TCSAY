import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Button } from '../../components/ui/Button';
import { Card, EmptyState } from '../../components/ui/Card';
import { ConfirmModal } from '../../components/ui/ConfirmModal';
import { SelectField, TextField } from '../../components/ui/Field';
import { IconSearch } from '../../components/ui/Icons';
import { QueryState } from '../../components/ui/Loading';
import { Modal } from '../../components/ui/Modal';
import { Note } from '../../components/ui/Note';
import { PageHeader } from '../../components/ui/PageHeader';
import { api } from '../../lib/api';
import { fD, pl } from '../../lib/format';
import { useAction } from '../../lib/useAction';
import type { ExternalPlayer } from './ExternalPicker';

const KEYS = [['external-players'], ['matches']];

/** Fiche d'un joueur extérieur : nom, club, année de naissance (direction). */
function EditModal({ e, onClose }: { e?: ExternalPlayer; onClose: () => void }) {
  const [name, setName] = useState(e?.name ?? '');
  const [club, setClub] = useState(e?.club ?? '');
  const [year, setYear] = useState(e?.birthYear ? String(e.birthYear) : '');
  const body = { name: name.trim(), club: club.trim() || undefined, birthYear: year ? Number(year) : null };
  const save = useAction(() => (e ? api.patch(`/external-players/${e.id}`, { ...body, version: e.version }) : api.post('/external-players', body)), {
    invalidate: KEYS,
    success: e ? 'Fiche modifiée (aussi sur ses matchs).' : 'Joueur extérieur ajouté.',
    onSuccess: onClose,
  });
  return (
    <Modal
      open
      title={e ? 'Modifier le joueur extérieur' : 'Nouveau joueur extérieur'}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Annuler</Button>
          <Button variant="primary" data-primary disabled={!name.trim() || save.isPending} onClick={() => save.mutate()}>
            Enregistrer
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <TextField label="Nom" value={name} maxLength={60} onChange={(x) => setName(x.target.value)} placeholder="ex. Sara Trabelsi" />
        <TextField label="Club (facultatif)" value={club} maxLength={40} onChange={(x) => setClub(x.target.value)} placeholder="ex. CT Monastir" />
        <TextField label="Année de naissance (facultatif)" inputMode="numeric" value={year} maxLength={4} onChange={(x) => setYear(x.target.value.replace(/\D/g, ''))} placeholder="ex. 2014" />
        <span className="text-[13px] text-mut">Rien d’autre : ni email, ni téléphone, ni compte.</span>
      </div>
    </Modal>
  );
}

/** Rattacher à un joueur du club (il s'est inscrit) : ses anciens matchs passent sur sa fiche. */
function AttachModal({ e, onClose }: { e: ExternalPlayer; onClose: () => void }) {
  const players = useQuery({ queryKey: ['match-players'], queryFn: () => api.get<{ id: string; name: string }[]>('/matches/players') });
  const [id, setId] = useState('');
  const attach = useAction(() => api.post<{ name: string }>(`/external-players/${e.id}/attach`, { playerId: id }), {
    invalidate: KEYS,
    success: (r) => `${e.name} rattaché à ${r.name} : ses matchs sont sur sa fiche.`,
    onSuccess: onClose,
  });
  return (
    <Modal
      open
      title={`Rattacher ${e.name} au club`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Annuler</Button>
          <Button variant="primary" data-primary disabled={!id || attach.isPending} onClick={() => attach.mutate()}>
            Rattacher
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <SelectField label="Joueur du club (inscrit cette saison)" value={id} onChange={(x) => setId(x.target.value)}>
          <option value="">Choisir…</option>
          {(players.data ?? []).map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </SelectField>
        <span className="text-[13px] text-mut">
          {e.matches}
          {pl(e.matches, ' match(s)')} et {e.tournaments}
          {pl(e.tournaments, ' inscription(s)')} au tournoi passent sur sa fiche (historique, bilan). La fiche extérieure est archivée.
        </span>
      </div>
    </Modal>
  );
}

/**
 * Joueurs extérieurs (adversaires d'autres clubs) : recherche, doublons à fusionner, correction, rattachement à un
 * joueur du club, archivage. Nom, club et année seulement.
 */
export function ExternalPlayersPage() {
  const [q, setQ] = useState('');
  const list = useQuery({ queryKey: ['external-players', 'all', q.trim()], queryFn: () => api.get<ExternalPlayer[]>('/external-players', { q: q.trim() }) });
  const dups = useQuery({ queryKey: ['external-players', 'duplicates'], queryFn: () => api.get<{ a: { id: string; label: string }; b: { id: string; label: string } }[]>('/external-players/duplicates') });
  const [editing, setEditing] = useState<ExternalPlayer | 'new'>();
  const [attaching, setAttaching] = useState<ExternalPlayer>();
  const [archiving, setArchiving] = useState<ExternalPlayer>();
  const merge = useAction(({ from, into }: { from: string; into: string }) => api.post(`/external-players/${from}/merge`, { intoId: into }), { invalidate: KEYS, success: 'Doublons fusionnés.' });
  const archive = useAction((id: string) => api.delete(`/external-players/${id}`), { invalidate: KEYS, success: 'Joueur extérieur archivé.', onSuccess: () => setArchiving(undefined) });

  return (
    <>
      <PageHeader
        title="Joueurs extérieurs"
        subtitle="Adversaires d’autres clubs : nom, club, année. Rien d’autre."
        action={
          <Button variant="primary" onClick={() => setEditing('new')}>
            + Ajouter
          </Button>
        }
      />
      <label className="mt-1 flex items-center gap-2 rounded-[22px] bg-fld px-4 py-2.5 focus-within:outline-2 focus-within:outline-pri">
        <IconSearch size={16} />
        <span className="sr-only">Rechercher</span>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Rechercher un nom, un club…" className="min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-mut" />
      </label>
      {(dups.data ?? []).map((d) => (
        <div key={d.a.id + d.b.id} className="mt-3 rounded-[18px] border-[1.5px] border-ps bg-[color-mix(in_srgb,#f0d9a8_25%,var(--card))] px-4 py-3 text-[14px]">
          <b className="font-semibold">Doublon possible</b> : « {d.a.label} » et « {d.b.label} ».{' '}
          <button type="button" className="font-semibold text-pri hover:underline" onClick={() => merge.mutate({ from: d.b.id, into: d.a.id })} disabled={merge.isPending}>
            Fusionner
          </button>
        </div>
      ))}
      <div className="mt-3">
        <QueryState isPending={list.isPending} error={list.error} refetch={list.refetch}>
          {list.data?.length ? (
            <div className="flex flex-col gap-2">
              {list.data.map((e) => (
                <Card key={e.id} className="gap-1">
                  <div className="flex items-start justify-between gap-3">
                    <b className="font-semibold">{e.name}</b>
                    <span className="whitespace-nowrap text-[13px] text-mut">
                      {e.matches}
                      {pl(e.matches, ' match(s)')}
                      {e.tournaments ? ` · ${e.tournaments}${pl(e.tournaments, ' tournoi(s)')}` : ''}
                    </span>
                  </div>
                  <span className="text-[13px] text-mut">
                    {[e.club ?? 'Club inconnu', e.birthYear ?? 'année inconnue', e.lastMatch ? `dernier match le ${fD(e.lastMatch, { day: 'numeric', month: 'short' })}` : null].filter(Boolean).join(' · ')}
                  </span>
                  <div className="mt-1 flex flex-wrap gap-4 text-[13.5px] font-semibold text-pri">
                    <button type="button" className="hover:underline" onClick={() => setEditing(e)}>
                      Modifier
                    </button>
                    <button type="button" className="hover:underline" onClick={() => setAttaching(e)}>
                      Rattacher au club
                    </button>
                    <button type="button" className="text-mut hover:text-[#d33] hover:underline" onClick={() => setArchiving(e)}>
                      Archiver
                    </button>
                  </div>
                </Card>
              ))}
            </div>
          ) : (
            <EmptyState>{q ? 'Aucun joueur extérieur ne correspond.' : 'Aucun joueur extérieur : ils s’ajoutent en créant un match ou en inscrivant un adversaire à un tournoi.'}</EmptyState>
          )}
        </QueryState>
      </div>
      <Note>S’il s’inscrit au club : « Rattacher » transfère ses anciens matchs sur sa fiche. Un doublon fusionné garde tous ses matchs. Les fiches archivées restent dans l’historique.</Note>
      {editing && <EditModal e={editing === 'new' ? undefined : editing} onClose={() => setEditing(undefined)} />}
      {attaching && <AttachModal e={attaching} onClose={() => setAttaching(undefined)} />}
      <ConfirmModal
        open={Boolean(archiving)}
        title={`Archiver ${archiving?.name ?? ''} ?`}
        text="Ses matchs gardent son nom ; il ne sera plus proposé."
        cta="Archiver"
        pending={archive.isPending}
        onConfirm={() => archiving && archive.mutate(archiving.id)}
        onClose={() => setArchiving(undefined)}
      />
    </>
  );
}
