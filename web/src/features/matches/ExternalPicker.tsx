import { useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { TextField } from '../../components/ui/Field';
import { api } from '../../lib/api';
import { fD, pl } from '../../lib/format';

export type ExternalPlayer = {
  id: string;
  name: string;
  club: string | null;
  birthYear: number | null;
  label: string;
  playerId: string | null;
  version: number;
  matches: number;
  tournaments: number;
  lastMatch: string | null;
};

/** Adversaire hors club : fiche existante (id) ou nouveau joueur « Nom (Club) ». */
export type ExternalValue = { id?: string; text: string };

/**
 * Joueur d'un autre club : on tape son nom, les joueurs extérieurs déjà connus sont proposés (pas de doublon), sinon
 * « + Nouveau joueur extérieur » avec son club. Aucun email, téléphone ni compte.
 */
export function ExternalPicker({ label, value, onChange }: { label: string; value: ExternalValue; onChange: (v: ExternalValue) => void }) {
  const [name, setName] = useState(value.id ? value.text : '');
  const [club, setClub] = useState('');
  const [picked, setPicked] = useState<ExternalPlayer | null>(null);
  const listId = useId();
  const q = name.trim();
  const found = useQuery({
    queryKey: ['external-players', q],
    queryFn: () => api.get<ExternalPlayer[]>('/external-players', { q }),
    enabled: q.length >= 2 && !picked,
  });
  const typeNew = (n: string, c: string) => onChange({ text: c.trim() ? `${n.trim()} (${c.trim()})` : n.trim() });

  if (picked) {
    return (
      <div className="flex flex-col gap-1.5">
        <span className="text-xs text-mut">{label}</span>
        <div className="flex items-center justify-between gap-2 rounded-[22px] bg-fld px-4 py-3">
          <span>
            <b className="font-semibold">{picked.name}</b>
            {picked.club && <span className="text-mut"> · {picked.club}</span>}
            {picked.birthYear && <span className="text-mut"> · {picked.birthYear}</span>}
          </span>
          <button
            type="button"
            className="text-sm font-medium text-pri hover:underline"
            onClick={() => {
              setPicked(null);
              onChange({ text: '' });
            }}
          >
            Changer
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <TextField
        label={label}
        value={name}
        maxLength={60}
        autoComplete="off"
        aria-controls={listId}
        onChange={(e) => {
          setName(e.target.value);
          typeNew(e.target.value, club);
        }}
        placeholder="Nom de l’adversaire"
      />
      {q.length >= 2 && (
        <div id={listId} className="flex flex-col rounded-[22px] border-[1.5px] border-line bg-card p-1.5">
          {(found.data ?? []).length > 0 && <span className="px-3 pt-1.5 pb-1 text-[12.5px] text-mut">Joueurs extérieurs déjà connus</span>}
          {(found.data ?? []).map((e) => (
            <button
              key={e.id}
              type="button"
              onClick={() => {
                setPicked(e);
                onChange({ id: e.id, text: e.label });
              }}
              className="rounded-[16px] px-3 py-2 text-start hover:bg-btn focus-visible:bg-btn"
            >
              <b className="font-semibold">{e.name}</b>
              {e.club && <span> · {e.club}</span>}
              {e.birthYear && <span> · {e.birthYear}</span>}
              <span className="block text-[12.5px] text-mut">
                {e.matches ? `${e.matches}${pl(e.matches, ' match(s)')}${e.lastMatch ? ` · dernier le ${fD(e.lastMatch, { day: 'numeric', month: 'short' })}` : ''}` : 'Aucun match'}
              </span>
            </button>
          ))}
          <div className="mt-1 flex flex-col gap-2 border-t-[1.5px] border-line px-3 pt-2.5 pb-1.5">
            <span className="text-[13.5px] font-semibold text-pri">+ Nouveau joueur extérieur « {q} »</span>
            <TextField
              label="Son club (facultatif)"
              value={club}
              maxLength={40}
              onChange={(e) => {
                setClub(e.target.value);
                typeNew(name, e.target.value);
              }}
              placeholder="ex. CT Monastir"
            />
          </div>
        </div>
      )}
    </div>
  );
}
