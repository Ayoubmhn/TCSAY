import { useQuery } from '@tanstack/react-query';
import { useRef, useState, type ReactNode } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { useMe } from '../../auth/AuthContext';
import { Button } from '../../components/ui/Button';
import { Card, EmptyState } from '../../components/ui/Card';
import { ConfirmModal } from '../../components/ui/ConfirmModal';
import { TextField, TextArea } from '../../components/ui/Field';
import { QueryState } from '../../components/ui/Loading';
import { Modal } from '../../components/ui/Modal';
import { Note } from '../../components/ui/Note';
import { PageHeader } from '../../components/ui/PageHeader';
import { Pill, Pills } from '../../components/ui/Pill';
import { Section } from '../../components/ui/Section';
import { useToast } from '../../components/ui/Toast';
import { api } from '../../lib/api';
import { DT, fD, pl } from '../../lib/format';
import { resizedPhoto } from '../../lib/photo';
import type { Category } from '../../lib/types';
import { useAction } from '../../lib/useAction';
import { ENTRY_TONE, OPINION, type FederalDetail, type FederalEntry, type FederalList, type FederalTournament, type Opinion } from './types';

const KEYS = [['federal'], ['dashboard']];

export const period = (t: { startDate: string; endDate: string }) =>
  t.startDate === t.endDate
    ? fD(t.startDate, { weekday: 'short', day: 'numeric', month: 'short' })
    : `${fD(t.startDate, { day: 'numeric', month: 'short' })} – ${fD(t.endDate, { day: 'numeric', month: 'short' })}`;

const deadlineText = (t: Pick<FederalTournament, 'deadline' | 'deadlinePassed'>) =>
  t.deadline ? (t.deadlinePassed ? `Inscriptions closes le ${fD(t.deadline, { day: 'numeric', month: 'short' })}` : `Inscription avant le ${fD(t.deadline, { day: 'numeric', month: 'short' })}`) : 'Date limite à préciser';

/** « Benjamins (-11) », « Benjamines (-12) »… → « Benjamins, Benjamines (-11, -12) ». */
export function catLabel(cats: { name: string }[]): string {
  if (!cats.length) return 'Catégories à préciser';
  const bases: string[] = [];
  const ages: string[] = [];
  for (const c of cats) {
    const m = /^(.*?)\s*\(([^)]+)\)\s*$/.exec(c.name);
    const base = (m ? m[1] : c.name).trim();
    if (!bases.includes(base)) bases.push(base);
    if (m && !ages.includes(m[2])) ages.push(m[2]);
  }
  return `${bases.join(', ')}${ages.length ? ` (${ages.join(', ')})` : ''}`;
}

const chip = (on: boolean) => `flex-none rounded-full px-3.5 py-2 text-sm font-medium ${on ? 'bg-toggle text-bg' : 'bg-btn'}`;

/** Carte d'un tournoi fédéral (liste de la direction, section des familles). */
function FederalCard({ t, to, admin }: { t: FederalTournament; to: string; admin?: boolean }) {
  const status = t.status === 'TO_CHECK' ? <Pill tone="s">À vérifier</Pill> : t.status === 'IGNORED' ? <Pill tone="s">Ignoré</Pill> : t.status === 'CANCELLED' ? <Pill tone="r">Annulé</Pill> : t.changedAt ? <Pill tone="s">Modifié</Pill> : null;
  return (
    <Link to={to} className="block rounded-[24px] border-[1.5px] border-line bg-card px-4 py-3 hover:border-pri focus-visible:border-pri">
      <div className="flex items-start justify-between gap-2">
        <b className="font-semibold">{t.name}</b>
        {status}
      </div>
      <div className="mt-1 text-[13px] text-mut">{[catLabel(t.categories), t.organizer, period(t)].filter(Boolean).join(' · ')}</div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[13.5px]">
        <span className={t.deadlinePassed ? 'text-mut' : 'text-[#b3541e]'}>{deadlineText(t)}</span>
        {admin && t.eligible !== null && t.eligible !== undefined && (
          <span>
            <b>{t.eligible}</b>
            {pl(t.eligible, ' joueur(s) concerné(s)')}
            {t.requests ? ` · ${t.requests}${pl(t.requests, ' demande(s)')}` : ''}
          </span>
        )}
      </div>
      {!admin && (t.myPlayers.length > 0 || t.entries.length > 0) && (
        <Pills className="mt-2">
          {t.entries.map((e) => (
            <Pill key={e.id} tone={ENTRY_TONE[e.status]}>
              {e.player.name.split(' ')[0]} · {e.statusLabel}
            </Pill>
          ))}
          {t.myPlayers
            .filter((p) => !t.entries.some((e) => e.player.id === p.id && !['WITHDRAWN', 'REFUSED'].includes(e.status)))
            .map((p) => (
              <Pill key={p.id} tone="b">
                Pour {p.name.split(' ')[0]}
              </Pill>
            ))}
        </Pills>
      )}
    </Link>
  );
}

/** Tournois fédéraux en tête de la page Tournois (familles, entraîneurs) ; lien vers l'écran de la direction. */
export function FederalSection({ home = false }: { home?: boolean }) {
  const q = useQuery({ queryKey: ['federal', 'list'], queryFn: () => api.get<FederalList>('/federal-tournaments') });
  const me = useMe();
  const list = (q.data?.tournaments ?? []).filter((t) => t.status === 'PUBLISHED');
  if (q.data?.canManage)
    return (
      <div className="mt-3">
        <Link to="/admin/tournois-federaux" className="text-sm font-semibold text-pri hover:underline">
          Tournois fédéraux (calendrier de la fédération) ›
        </Link>
      </div>
    );
  if (!list.length) return null;
  const family = me.role === 'PARENT' || me.role === 'PLAYER';
  const today = new Date().toISOString().slice(0, 10);
  const active = (t: FederalTournament) => t.entries.some((e) => ['REQUESTED', 'ACCEPTED', 'REGISTERED'].includes(e.status));
  const open = (t: FederalTournament) => !t.deadlinePassed && t.myPlayers.some((p) => !t.entries.some((e) => e.player.id === p.id && !['WITHDRAWN', 'REFUSED'].includes(e.status)));
  // Accueil : seulement ce qui est à venir et à faire (demander, suivre) ; page Tournois : tout.
  const shown = (family ? list.filter((t) => t.myPlayers.length || t.entries.length) : list.filter((t) => t.entries.length)).filter((t) => !home || (t.endDate >= today && (open(t) || active(t))));
  if (!shown.length) return null;
  return (
    <Section title="Tournois de la fédération">
      <div className="flex flex-col gap-2">
        {shown.map((t) => (
          <FederalCard key={t.id} t={t} to={`/tournois-federaux/${t.id}`} />
        ))}
      </div>
    </Section>
  );
}

type FormValue = {
  name: string;
  organizer: string;
  place: string;
  startDate: string;
  endDate: string;
  deadline: string;
  fee: string;
  notes: string;
  sourceUrl: string;
  categoryIds: string[];
  gender: 'M' | 'F' | null;
};

const emptyForm = (): FormValue => ({ name: '', organizer: '', place: '', startDate: '', endDate: '', deadline: '', fee: '', notes: '', sourceUrl: '', categoryIds: [], gender: null });

/** Fiche d'un tournoi fédéral : saisie, correction après lecture du calendrier ou d'une affiche. */
function FederalForm({
  initial,
  id,
  version,
  source,
  doubts = [],
  onClose,
  onSaved,
}: {
  initial: FormValue;
  id?: string;
  version?: number;
  source?: 'MANUAL' | 'POSTER';
  doubts?: { field: string; reason: string }[];
  onClose: () => void;
  onSaved?: (id: string) => void;
}) {
  const [v, setV] = useState(initial);
  const cats = useQuery({ queryKey: ['categories'], queryFn: () => api.get<Category[]>('/categories') });
  const usable = (cats.data ?? []).filter((c) => ['YOUTH', 'ADULT', 'VETERAN'].includes(c.family));
  const set = (k: keyof FormValue) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });
  const doubt = (f: string) => doubts.find((d) => d.field === f)?.reason;
  const body = {
    name: v.name.trim(),
    organizer: v.organizer.trim() || undefined,
    place: v.place.trim() || undefined,
    startDate: v.startDate,
    endDate: v.endDate || v.startDate,
    deadline: v.deadline || null,
    fee: v.fee ? Number(v.fee.replace(',', '.')) : null,
    notes: v.notes,
    sourceUrl: v.sourceUrl,
    categoryIds: v.categoryIds,
    gender: v.gender,
  };
  const save = useAction(
    () => (id ? api.patch<{ ok: true }>(`/federal-tournaments/${id}`, { ...body, version }).then(() => ({ id })) : api.post<{ id: string }>('/federal-tournaments', { ...body, source: source ?? 'MANUAL' })),
    { invalidate: KEYS, success: id ? 'Tournoi enregistré.' : 'Tournoi ajouté : à vérifier puis publier.', onSuccess: (r) => (onSaved?.(r.id), onClose()) },
  );
  const field = (label: string, k: keyof FormValue, extra: Record<string, unknown> = {}) => (
    <div className={doubt(k) ? 'rounded-[22px] outline-[1.5px] outline-offset-2 outline-dashed outline-[#c08a1e]' : ''}>
      <TextField label={label} value={v[k] as string} onChange={set(k)} {...extra} />
      {doubt(k) && <span className="mt-1 block px-1 text-xs text-[#9a6a10]">{doubt(k)}</span>}
    </div>
  );
  return (
    <Modal
      open
      title={id ? 'Modifier le tournoi' : 'Nouveau tournoi fédéral'}
      onClose={onClose}
      size="lg"
      footer={
        <>
          <Button onClick={onClose}>Annuler</Button>
          <Button variant="primary" data-primary disabled={!v.name.trim() || !v.startDate || save.isPending} onClick={() => save.mutate()}>
            Enregistrer
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-3 min-[561px]:grid-cols-2">
        {field('Nom du tournoi', 'name', { maxLength: 120 })}
        {field('Organisateur', 'organizer', { maxLength: 80, placeholder: 'ex. TC Sousse' })}
        {field('Début', 'startDate', { type: 'date' })}
        {field('Fin', 'endDate', { type: 'date' })}
        {field('Date limite d’inscription', 'deadline', { type: 'date' })}
        {field('Frais d’inscription (DT)', 'fee', { inputMode: 'decimal', placeholder: 'Non indiqués' })}
        {field('Lieu', 'place', { maxLength: 80 })}
        {field('Lien (calendrier, affiche)', 'sourceUrl', { maxLength: 300, placeholder: 'https://…' })}
      </div>
      <div className="mt-3 flex flex-col gap-1.5">
        <span className="text-xs text-mut">Catégories concernées (joueurs prévenus à la publication)</span>
        {doubt('categories') && <span className="text-xs text-[#9a6a10]">{doubt('categories')}</span>}
        <div className="flex flex-wrap gap-1.5">
          {usable.map((c) => {
            const on = v.categoryIds.includes(c.id);
            return (
              <button key={c.id} type="button" aria-pressed={on} className={`rounded-full px-3 py-1.5 text-[13px] ${on ? 'bg-sel text-white' : 'bg-fld'}`} onClick={() => setV({ ...v, categoryIds: on ? v.categoryIds.filter((x) => x !== c.id) : [...v.categoryIds, c.id] })}>
                {c.name}
              </button>
            );
          })}
        </div>
        <div className="mt-1 flex flex-wrap gap-1.5">
          {(
            [
              [null, 'Garçons et filles'],
              ['M', 'Garçons'],
              ['F', 'Filles'],
            ] as const
          ).map(([g, l]) => (
            <button key={l} type="button" aria-pressed={v.gender === g} className={chip(v.gender === g)} onClick={() => setV({ ...v, gender: g })}>
              {l}
            </button>
          ))}
        </div>
      </div>
      <div className="mt-3">
        <TextArea label="Remarques (montrées aux familles)" value={v.notes} maxLength={500} onChange={(e) => setV({ ...v, notes: e.target.value })} />
      </div>
    </Modal>
  );
}

const toForm = (t: FederalTournament | FederalDetail): FormValue => ({
  name: t.name,
  organizer: t.organizer ?? '',
  place: t.place ?? '',
  startDate: t.startDate,
  endDate: t.endDate,
  deadline: t.deadline ?? '',
  fee: t.fee === null ? '' : String(t.fee),
  notes: t.notes ?? '',
  sourceUrl: t.sourceUrl ?? '',
  categoryIds: t.categories.map((c) => c.id),
  gender: t.gender,
});

/** Page du calendrier fédéral enregistrée (Ctrl+S, fichier .html) ou copiée : lignes datées proposées « à vérifier ». */
function ImportCalendarModal({ onClose }: { onClose: () => void }) {
  const [html, setHtml] = useState('');
  const [name, setName] = useState('');
  const [url, setUrl] = useState('http://www.ftt.tn/calendrierNational.php');
  const file = useRef<HTMLInputElement>(null);
  const run = useAction(() => api.post<{ read: number; created: number; changed: number; same: number }>('/federal-tournaments/import/html', { html, url: url.trim() || undefined }), {
    invalidate: KEYS,
    success: (r) => `${r.read}${pl(r.read, ' ligne(s) lue(s)')} : ${r.created}${pl(r.created, ' nouveau(x)')}, ${r.changed}${pl(r.changed, ' modifié(s)')}, ${r.same}${pl(r.same, ' déjà connu(s)')}.`,
    onSuccess: onClose,
  });
  const now = useAction(() => api.post<{ read: number; created: number; changed: number }>('/federal-tournaments/import/now'), {
    invalidate: KEYS,
    success: (r) => `Calendrier lu : ${r.created}${pl(r.created, ' nouveau(x)')}, ${r.changed}${pl(r.changed, ' modifié(s)')}.`,
    onSuccess: onClose,
  });
  return (
    <Modal
      open
      title="Importer le calendrier fédéral"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Annuler</Button>
          <Button variant="primary" data-primary disabled={!html.trim() || run.isPending} onClick={() => run.mutate()}>
            Lire la page
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <span className="text-sm">
          Ouvrez le calendrier national sur le site de la fédération, faites <b>Ctrl+S</b> (« Page web, HTML uniquement »), puis choisissez le fichier ici.
        </span>
        <input
          ref={file}
          type="file"
          accept=".html,.htm,text/html"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void f.text().then((t) => (setHtml(t), setName(f.name)));
          }}
        />
        <Button className="self-start" onClick={() => file.current?.click()}>
          {name ? `Fichier : ${name}` : 'Choisir le fichier .html'}
        </Button>
        <TextArea label="… ou collez le code de la page" value={html.length > 5000 ? `${html.slice(0, 5000)}…` : html} onChange={(e) => (setHtml(e.target.value), setName(''))} rows={4} />
        <TextField label="Adresse de la page (pour les liens)" value={url} onChange={(e) => setUrl(e.target.value)} />
        <span className="text-[13px] text-mut">
          Rien n’est montré aux familles : chaque tournoi lu arrive « à vérifier ». Un tournoi déjà connu n’est jamais recréé.
        </span>
        <button type="button" className="self-start text-sm font-medium text-pri hover:underline" onClick={() => now.mutate()} disabled={now.isPending}>
          Lire maintenant le site de la fédération
        </button>
      </div>
    </Modal>
  );
}

/** Affiche (photo ou capture partagée) lue par IA : la fiche s'ouvre préremplie, cases douteuses signalées. */
function PosterButton({ onRead }: { onRead: (v: FormValue, doubts: { field: string; reason: string }[]) => void }) {
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const read = async (f: File) => {
    setBusy(true);
    try {
      const photo = await resizedPhoto(f, 2000);
      const r = await api.uploadMany<{
        name: string;
        organizer: string;
        place: string;
        startDate: string;
        endDate: string;
        deadline: string;
        fee: number | null;
        categoriesLabel: string;
        categoryIds: string[];
        gender: 'M' | 'F' | null;
        doubts: { field: string; reason: string }[];
      }>('/federal-tournaments/import/poster', [photo]);
      const doubts = [...r.doubts, ...(r.categoryIds.length ? [] : [{ field: 'categories', reason: `Catégories lues : « ${r.categoriesLabel || 'rien'} » : à choisir.` }])];
      onRead({ ...emptyForm(), name: r.name, organizer: r.organizer, place: r.place, startDate: r.startDate, endDate: r.endDate, deadline: r.deadline, fee: r.fee ? String(r.fee) : '', categoryIds: r.categoryIds, gender: r.gender }, doubts);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Affiche illisible.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <input ref={input} type="file" accept="image/*" className="hidden" onChange={(e) => e.target.files?.[0] && void read(e.target.files[0])} />
      <Button onClick={() => input.current?.click()} disabled={busy}>
        {busy ? 'Lecture de l’affiche…' : 'Importer une affiche (IA)'}
      </Button>
    </>
  );
}

type AutoSettings = {
  read: boolean;
  url: string;
  autoPublish: boolean;
  notify: boolean;
  lastRun: { at: string; ok: boolean; read: number; created: number; changed: number; published: number; error: string | null; auto: boolean } | null;
};

/** Interrupteur (case à cocher en bouton, accessible). */
function Toggle({ on, onChange, label, sub }: { on: boolean; onChange: (v: boolean) => void; label: string; sub: string }) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-3 rounded-[20px] border-[1.5px] border-line px-3.5 py-3">
      <span>
        <b className="font-semibold">{label}</b>
        <span className="block text-[13px] text-mut">{sub}</span>
      </span>
      <input type="checkbox" role="switch" className="size-5 flex-none" checked={on} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

/**
 * Lecture du site de la fédération : deux fois par jour (3 h et 15 h), publication automatique des tournois dont les
 * catégories sont reconnues (les autres restent « à vérifier »), familles prévenues au choix ; dernière lecture et erreur.
 */
function AutoCard() {
  const q = useQuery({ queryKey: ['federal', 'auto'], queryFn: () => api.get<AutoSettings>('/federal-tournaments/settings/auto') });
  const [draft, setDraft] = useState<Omit<AutoSettings, 'lastRun'> | null>(null);
  const [open, setOpen] = useState(false);
  const cfg = draft ?? q.data;
  const save = useAction(() => api.post('/federal-tournaments/settings/auto', { read: cfg!.read, url: cfg!.url, autoPublish: cfg!.autoPublish, notify: cfg!.notify }), {
    invalidate: [['federal', 'auto']],
    success: 'Réglages enregistrés.',
    onSuccess: () => setDraft(null),
  });
  const now = useAction(() => api.post<{ read: number; created: number; changed: number; published: number }>('/federal-tournaments/import/now'), {
    invalidate: [...KEYS, ['federal', 'auto']],
    success: (r) => `Site lu : ${r.created}${pl(r.created, ' nouveau(x)')}, dont ${r.published}${pl(r.published, ' publié(s)')} ; ${r.changed}${pl(r.changed, ' modifié(s)')}.`,
  });
  if (!cfg) return null;
  const set = (patch: Partial<AutoSettings>) => setDraft({ read: cfg.read, url: cfg.url, autoPublish: cfg.autoPublish, notify: cfg.notify, ...patch });
  const last = q.data?.lastRun;
  const when = (iso: string) => new Date(iso).toLocaleString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  return (
    <Card className="mt-3 gap-2">
      <button type="button" className="flex items-center justify-between gap-2 text-start" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span>
          <b className="font-semibold">Lecture automatique du site</b>
          <span className="block text-[13px] text-mut">
            {cfg.read ? `Allumée · 3 h et 15 h${cfg.autoPublish ? ' · publication automatique' : ' · à vérifier avant publication'}` : 'Éteinte : importez la page enregistrée'}
          </span>
        </span>
        <Pill tone={cfg.read ? (last && !last.ok ? 'r' : 'g') : 's'}>{cfg.read ? (last && !last.ok ? 'Erreur' : 'Allumée') : 'Éteinte'}</Pill>
      </button>
      {last && (
        <span className={`text-[13px] ${last.ok ? 'text-mut' : 'text-[#d33]'}`}>
          Dernière lecture {when(last.at)} :{' '}
          {last.ok ? `${last.read}${pl(last.read, ' ligne(s)')}, ${last.created}${pl(last.created, ' nouveau(x)')}, ${last.published}${pl(last.published, ' publié(s)')}, ${last.changed}${pl(last.changed, ' modifié(s)')}` : last.error}
        </span>
      )}
      {open && (
        <div className="mt-1 flex flex-col gap-2">
          <Toggle on={cfg.read} onChange={(v) => set({ read: v })} label="Lire le site automatiquement" sub="Deux fois par jour (3 h et 15 h), une seule requête, en s’annonçant comme le club." />
          <TextField label="Adresse du calendrier" value={cfg.url} maxLength={300} onChange={(e) => set({ url: e.target.value })} />
          <Toggle
            on={cfg.autoPublish}
            onChange={(v) => set({ autoPublish: v })}
            label="Publier automatiquement"
            sub="Les tournois dont les catégories sont reconnues sont publiés tout de suite ; les autres restent « à vérifier »."
          />
          <Toggle on={cfg.notify} onChange={(v) => set({ notify: v })} label="Prévenir les familles concernées" sub="À chaque publication (automatique ou par vous)." />
          <span className="text-[13px] text-mut">
            Vérifiez que le site de la fédération autorise cette lecture. En cas d’erreur (site injoignable ou présentation changée), la direction est prévenue et rien
            n’est publié.
          </span>
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" disabled={!draft || save.isPending} onClick={() => save.mutate()}>
              Enregistrer
            </Button>
            <Button disabled={now.isPending || Boolean(draft)} onClick={() => now.mutate()}>
              {now.isPending ? 'Lecture…' : 'Lire maintenant'}
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}

const VIEWS = [
  ['verifier', 'À vérifier', 'TO_CHECK'],
  ['publies', 'Publiés', 'PUBLISHED'],
  ['modifies', 'Modifiés', 'PUBLISHED'],
  ['demandes', 'Demandes', 'PUBLISHED'],
  ['ignores', 'Ignorés', 'IGNORED'],
  ['annules', 'Annulés', 'CANCELLED'],
] as const;

/** Direction technique : calendrier fédéral lu, à vérifier, publié, modifié ; demandes des familles ; ajout et import. */
export function FederalAdminPage() {
  const [params, setParams] = useSearchParams();
  const view = (VIEWS.find(([k]) => k === params.get('vue')) ?? VIEWS[0])[0];
  const status = VIEWS.find(([k]) => k === view)![2];
  const q = useQuery({ queryKey: ['federal', 'admin', status], queryFn: () => api.get<FederalList>('/federal-tournaments', { status }) });
  const [form, setForm] = useState<{ v: FormValue; doubts: { field: string; reason: string }[]; source: 'MANUAL' | 'POSTER' } | null>(null);
  const [importing, setImporting] = useState(false);
  const all = q.data?.tournaments ?? [];
  const list = view === 'modifies' ? all.filter((t) => t.changedAt) : view === 'demandes' ? all.filter((t) => t.requests) : all;
  const count = (k: (typeof VIEWS)[number][0]) =>
    k === 'modifies' ? q.data?.changed : k === 'verifier' ? q.data?.counts?.TO_CHECK : k === 'publies' ? q.data?.counts?.PUBLISHED : k === 'ignores' ? q.data?.counts?.IGNORED : k === 'annules' ? q.data?.counts?.CANCELLED : undefined;
  return (
    <>
      <PageHeader title="Tournois fédéraux" subtitle="Calendrier de la fédération : à vérifier, publier, puis suivre les demandes des familles." />
      <div className="mt-1 flex flex-wrap gap-2">
        <Button variant="primary" onClick={() => setImporting(true)}>
          Importer le calendrier
        </Button>
        <PosterButton onRead={(v, doubts) => setForm({ v, doubts, source: 'POSTER' })} />
        <Button onClick={() => setForm({ v: emptyForm(), doubts: [], source: 'MANUAL' })}>+ Ajouter à la main</Button>
      </div>
      <AutoCard />
      <div className="-me-4 mt-3 flex gap-1.5 overflow-x-auto pe-4 [scrollbar-width:none]" role="group" aria-label="Vue">
        {VIEWS.map(([k, l]) => (
          <button key={k} type="button" aria-pressed={view === k} className={chip(view === k)} onClick={() => setParams(k === 'verifier' ? {} : { vue: k })}>
            {l}
            {count(k) ? ` · ${count(k)}` : ''}
          </button>
        ))}
      </div>
      <div className="mt-3">
        <QueryState isPending={q.isPending} error={q.error} refetch={q.refetch}>
          {list.length ? (
            <div className="flex flex-col gap-2">
              {list.map((t) => (
                <FederalCard key={t.id} t={t} admin to={`/tournois-federaux/${t.id}`} />
              ))}
            </div>
          ) : (
            <EmptyState>{view === 'verifier' ? 'Rien à vérifier : importez le calendrier de la fédération ou une affiche.' : 'Aucun tournoi ici.'}</EmptyState>
          )}
        </QueryState>
      </div>
      <Note>
        Le calendrier se lit sur le site de la fédération (deux fois par jour si la lecture automatique est allumée) ou depuis la page enregistrée. Sans
        publication automatique, rien n’est montré aux familles avant votre vérification. L’affiche est lue par l’IA seulement si le président l’a activée ; l’IA propose, vous décidez.
      </Note>
      {importing && <ImportCalendarModal onClose={() => setImporting(false)} />}
      {form && <FederalForm initial={form.v} doubts={form.doubts} source={form.source} onClose={() => setForm(null)} />}
    </>
  );
}

/** Étapes d'une participation (famille). */
function Steps({ e }: { e: FederalEntry }) {
  const order = ['REQUESTED', 'ACCEPTED', 'REGISTERED', 'CONVOCATION', 'DONE'];
  const at = e.status === 'DONE' ? 4 : e.status === 'REGISTERED' ? (e.convocation ? 3 : 2) : e.status === 'ACCEPTED' ? 1 : 0;
  const labels: Record<string, [string, string | null]> = {
    REQUESTED: ['Demande envoyée', fD(e.createdAt.slice(0, 10), { day: 'numeric', month: 'short' })],
    ACCEPTED: ['Acceptée par la direction technique', e.coachOpinion ? `Avis ${OPINION[e.coachOpinion].label.toLowerCase()} de l’entraîneur` : null],
    REGISTERED: ['Inscrit à la fédération', e.registeredAt ? `${fD(e.registeredAt.slice(0, 10), { day: 'numeric', month: 'short' })}${e.feePaid ? ' · frais payés' : ''}` : null],
    CONVOCATION: ['Convocation', e.convocation],
    DONE: ['Résultat', e.result],
  };
  if (e.status === 'REFUSED' || e.status === 'WITHDRAWN')
    return (
      <span className="text-sm">
        <Pill tone={ENTRY_TONE[e.status]}>{e.statusLabel}</Pill>
        {e.decisionReason && <span className="ms-2 text-mut">{e.decisionReason}</span>}
      </span>
    );
  return (
    <div className="flex flex-col">
      {order.map((k, i) => (
        <div key={k} className="flex gap-3">
          <div className="flex flex-col items-center">
            <i className={`mt-1 size-3.5 rounded-full ${i < at || (i === at && k === 'DONE') ? 'bg-pri' : i === at ? 'border-[3px] border-pri bg-card' : 'border-2 border-line'}`} />
            {i < order.length - 1 && <i className="min-h-4 w-0.5 flex-1 bg-line" />}
          </div>
          <div className="pb-3">
            <b className={i > at ? 'font-medium text-mut' : 'font-semibold'}>{labels[k][0]}</b>
            {labels[k][1] && <div className="text-[13px] text-mut">{labels[k][1]}</div>}
          </div>
        </div>
      ))}
    </div>
  );
}

/** Ligne d'une demande (direction, entraîneur). */
function EntryRow({ t, e, manage, coach }: { t: FederalDetail; e: FederalEntry; manage: boolean; coach: boolean }) {
  const [refusing, setRefusing] = useState(false);
  const [comment, setComment] = useState(e.coachComment ?? '');
  const [conv, setConv] = useState(e.convocation ?? '');
  const [res, setRes] = useState(e.result ?? '');
  const base = `/federal-tournaments/${t.id}/entries/${e.id}`;
  const opinion = useAction((o: Opinion) => api.post(`${base}/opinion`, { opinion: o, comment: comment.trim() || undefined }), { invalidate: KEYS, success: 'Avis envoyé à la direction technique.' });
  const decide = useAction((d: { accept: boolean; reason?: string }) => api.post(`${base}/decision`, d), { invalidate: KEYS, success: (_r, d) => (d.accept ? 'Demande acceptée : la famille est prévenue.' : 'Demande refusée : la famille est prévenue.'), onSuccess: () => setRefusing(false) });
  const follow = useAction((d: Record<string, unknown>) => api.patch(base, d), { invalidate: KEYS, success: 'Enregistré : la famille est prévenue si besoin.' });
  const open = ['REQUESTED', 'ACCEPTED'].includes(e.status);
  return (
    <Card className="gap-2">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <b className="font-semibold">{e.player.name}</b>
        <span className="flex flex-wrap gap-1.5">
          {e.coachOpinion ? <Pill tone={OPINION[e.coachOpinion].tone}>Avis : {OPINION[e.coachOpinion].label}</Pill> : open && <Pill tone="b">Avis : en attente</Pill>}
          <Pill tone={ENTRY_TONE[e.status]}>{e.statusLabel}</Pill>
        </span>
      </div>
      {e.coachComment && <span className="text-[13.5px]">« {e.coachComment} »</span>}
      {e.decisionReason && <span className="text-[13px] text-mut">Motif : {e.decisionReason}</span>}
      {coach && open && (
        <div className="flex flex-col gap-2">
          <TextField label="Votre avis (facultatif, lu par la direction)" value={comment} maxLength={300} onChange={(x) => setComment(x.target.value)} />
          <div className="flex flex-wrap gap-2">
            {(Object.keys(OPINION) as Opinion[]).map((o) => (
              <Button key={o} variant={o === 'FAVORABLE' ? 'primary' : undefined} disabled={opinion.isPending} onClick={() => opinion.mutate(o)}>
                {OPINION[o].label}
              </Button>
            ))}
          </div>
        </div>
      )}
      {manage && e.status === 'REQUESTED' && (
        <div className="flex gap-4 text-sm font-semibold">
          <button type="button" className="text-pri hover:underline" onClick={() => decide.mutate({ accept: true })}>
            Accepter
          </button>
          <button type="button" className="text-mut hover:text-[#d33] hover:underline" onClick={() => setRefusing(true)}>
            Refuser
          </button>
        </div>
      )}
      {manage && e.status === 'ACCEPTED' && (
        <Button className="self-start" variant="primary" onClick={() => follow.mutate({ status: 'REGISTERED' })}>
          Inscrit à la fédération
        </Button>
      )}
      {manage && e.status === 'REGISTERED' && (
        <div className="flex flex-col gap-2">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={e.feePaid} onChange={(x) => follow.mutate({ feePaid: x.target.checked })} /> Frais d’inscription payés{t.fee !== null ? ` (${DT(t.fee)})` : ''}
          </label>
          <div className="flex items-end gap-2">
            <TextField label="Convocation (jour, heure, terrain)" value={conv} maxLength={200} onChange={(x) => setConv(x.target.value)} />
            <Button disabled={conv === (e.convocation ?? '')} onClick={() => follow.mutate({ convocation: conv })}>
              Envoyer
            </Button>
          </div>
          <div className="flex items-end gap-2">
            <TextField label="Résultat (tour atteint, scores)" value={res} maxLength={200} onChange={(x) => setRes(x.target.value)} />
            <Button disabled={!res.trim()} onClick={() => follow.mutate({ result: res, status: 'DONE' })}>
              Terminer
            </Button>
          </div>
        </div>
      )}
      <ConfirmModal
        open={refusing}
        title={`Refuser la participation de ${e.player.name} ?`}
        text="Le motif est envoyé à la famille."
        cta="Refuser"
        withMotif
        pending={decide.isPending}
        onConfirm={(reason) => decide.mutate({ accept: false, reason })}
        onClose={() => setRefusing(false)}
      />
    </Card>
  );
}

/** Fiche d'un tournoi fédéral : direction (vérifier, publier, demandes), entraîneur (avis), famille (participer, suivi). */
export function FederalTournamentPage() {
  const { id = '' } = useParams();
  const toast = useToast();
  const q = useQuery({ queryKey: ['federal', 'detail', id], queryFn: () => api.get<FederalDetail>(`/federal-tournaments/${id}`) });
  const t = q.data;
  const [editing, setEditing] = useState(false);
  const [notify, setNotify] = useState(true);
  const [cancelling, setCancelling] = useState(false);
  const [showEligible, setShowEligible] = useState(false);
  const [tab, setTab] = useState<'open' | 'accepted' | 'registered' | 'closed'>('open');
  const publish = useAction(() => api.post<{ notified: number }>(`/federal-tournaments/${id}/publish`, { notify }), { invalidate: KEYS, success: (r) => `Tournoi publié${r.notified ? ` : ${r.notified}${pl(r.notified, ' compte(s) prévenu(s)')}` : ''}.` });
  const ignore = useAction(() => api.post(`/federal-tournaments/${id}/ignore`), { invalidate: KEYS, success: 'Tournoi ignoré.' });
  const restore = useAction(() => api.post(`/federal-tournaments/${id}/restore`), { invalidate: KEYS, success: 'Tournoi remis à vérifier.' });
  const ack = useAction(() => api.post(`/federal-tournaments/${id}/ack-change`), { invalidate: KEYS, success: 'Changement noté : les familles des demandes en cours sont prévenues.' });
  const cancel = useAction((reason: string) => api.post(`/federal-tournaments/${id}/cancel`, { reason }), { invalidate: KEYS, success: 'Tournoi annulé.', onSuccess: () => setCancelling(false) });
  const request = useAction((playerId: string) => api.post<{ message: string }>(`/federal-tournaments/${id}/request`, { playerId }), { invalidate: KEYS, success: (r) => r.message });
  const withdraw = useAction((entryId: string) => api.delete(`/federal-tournaments/${id}/entries/${entryId}`), { invalidate: KEYS, success: 'Demande retirée.' });

  if (!t) return <QueryState isPending={q.isPending} error={q.error} refetch={q.refetch}>{null}</QueryState>;
  const manage = t.canManage;
  const family = !manage && !t.coach;
  const groups: Record<typeof tab, FederalEntry[]> = {
    open: t.entries.filter((e) => e.status === 'REQUESTED'),
    accepted: t.entries.filter((e) => e.status === 'ACCEPTED'),
    registered: t.entries.filter((e) => e.status === 'REGISTERED' || e.status === 'DONE'),
    closed: t.entries.filter((e) => e.status === 'REFUSED' || e.status === 'WITHDRAWN'),
  };
  const info: [string, ReactNode][] = [
    ['Dates', period(t)],
    ['Organisateur', t.organizer ?? '—'],
    ['Lieu', t.place ?? '—'],
    ['Catégories', catLabel(t.categories)],
    ['Genre', t.gender === 'M' ? 'Garçons' : t.gender === 'F' ? 'Filles' : 'Garçons et filles'],
    ['Date limite', t.deadline ? fD(t.deadline, { weekday: 'short', day: 'numeric', month: 'long' }) : 'À préciser'],
    ['Frais', t.fee === null ? 'Non indiqués' : DT(t.fee)],
  ];
  return (
    <>
      <Link to={manage ? '/admin/tournois-federaux' : '/tournois'} className="text-sm font-medium text-mut hover:underline">
        ‹ {manage ? 'Tournois fédéraux' : 'Tournois'}
      </Link>
      <PageHeader
        title={t.name}
        subtitle={`${t.organizer ? `${t.organizer} · ` : ''}${period(t)}`}
        action={t.status === 'TO_CHECK' ? <Pill tone="s">À vérifier</Pill> : t.status === 'IGNORED' ? <Pill tone="s">Ignoré</Pill> : t.status === 'CANCELLED' ? <Pill tone="r">Annulé</Pill> : <Pill tone="g">Publié</Pill>}
      />
      <Pills className="mt-1">
        <Pill tone={t.deadlinePassed ? 's' : 'r'}>{deadlineText(t)}</Pill>
        {t.sourceUrl && (
          <a href={t.sourceUrl} target="_blank" rel="noopener noreferrer" className="rounded-full bg-btn px-3 py-1.5 text-[13px] font-medium">
            Voir la source ›
          </a>
        )}
      </Pills>
      {manage && t.changedAt && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-[18px] border-[1.5px] border-ps px-4 py-3 text-sm">
          <span>
            <b className="font-semibold">Modifié par la fédération</b> · {t.changeNote}
          </span>
          <Button onClick={() => ack.mutate()}>Vu, prévenir les familles</Button>
        </div>
      )}
      {t.notes && <Note>{t.notes}</Note>}

      <Card className="mt-3 gap-0">
        {info.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-3 border-t-[1.5px] border-line py-2 text-sm first:border-t-0">
            <span className="text-mut">{k}</span>
            <span className="text-end font-medium">{v}</span>
          </div>
        ))}
        {manage && t.rawLabel && <span className="mt-2 text-xs text-mut">Lu sur le calendrier : « {t.rawLabel} »</span>}
      </Card>

      {manage && (
        <>
          <Card className="mt-3 gap-2">
            <button type="button" className="flex items-center justify-between text-start" onClick={() => setShowEligible(!showEligible)} aria-expanded={showEligible}>
              <span>
                <b className="font-semibold">
                  {t.eligible.length}
                  {pl(t.eligible.length, ' joueur(s) concerné(s)')}
                </b>
                <span className="block text-[13px] text-mut">Inscrits cette saison dans ces catégories</span>
              </span>
              <span className="text-sm font-semibold text-pri">{showEligible ? 'Masquer' : 'Voir ›'}</span>
            </button>
            {showEligible && (
              <div className="flex flex-col">
                {t.eligible.map((p) => (
                  <span key={p.id} className="flex justify-between border-t-[1.5px] border-line py-1.5 text-sm">
                    <span>{p.name}</span>
                    <span className="text-mut">
                      {p.category}
                      {p.level ? ` · niveau ${p.level}` : ''}
                    </span>
                  </span>
                ))}
              </div>
            )}
          </Card>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {t.status !== 'CANCELLED' && <Button onClick={() => setEditing(true)}>Modifier</Button>}
            {(t.status === 'TO_CHECK' || t.status === 'PUBLISHED') && (
              <>
                {t.status === 'TO_CHECK' && (
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} /> Prévenir les familles concernées
                  </label>
                )}
                {t.status === 'TO_CHECK' && (
                  <Button variant="primary" disabled={publish.isPending} onClick={() => (t.categories.length ? publish.mutate() : toast('Choisissez d’abord les catégories (Modifier).'))}>
                    {notify ? 'Publier et prévenir' : 'Publier'}
                  </Button>
                )}
                {t.status === 'TO_CHECK' && <Button onClick={() => ignore.mutate()}>Ignorer</Button>}
              </>
            )}
            {t.status === 'IGNORED' && <Button onClick={() => restore.mutate()}>Remettre à vérifier</Button>}
            {t.status === 'PUBLISHED' && (
              <button type="button" className="text-sm font-medium text-mut hover:text-[#d33] hover:underline" onClick={() => setCancelling(true)}>
                Annuler le tournoi
              </button>
            )}
          </div>
        </>
      )}

      {family && (
        <Section title="Participation">
          {t.myPlayers.length === 0 && t.entries.length === 0 && <EmptyState>Aucun de vos joueurs n’est dans les catégories de ce tournoi.</EmptyState>}
          <div className="flex flex-col gap-3">
            {t.myPlayers
              .filter((p) => !t.entries.some((e) => e.player.id === p.id && !['WITHDRAWN', 'REFUSED'].includes(e.status)))
              .map((p) => (
                <Card key={p.id} className="gap-2">
                  <b className="font-semibold">{p.name}</b>
                  <span className="text-[13px] text-mut">Le parent demande ; l’entraîneur donne son avis ; la direction technique accepte et fait l’inscription officielle.</span>
                  <Button className="self-start" variant="primary" disabled={t.deadlinePassed || request.isPending} onClick={() => request.mutate(p.id)}>
                    {t.deadlinePassed ? 'Date limite dépassée' : 'Je veux participer'}
                  </Button>
                </Card>
              ))}
            {t.entries.map((e) => (
              <Card key={e.id} className="gap-2">
                <b className="font-semibold">{e.player.name}</b>
                <Steps e={e} />
                {['REQUESTED', 'ACCEPTED'].includes(e.status) && (
                  <button type="button" className="self-start text-sm font-medium text-[#b33] hover:underline" onClick={() => withdraw.mutate(e.id)}>
                    Retirer la demande
                  </button>
                )}
              </Card>
            ))}
          </div>
        </Section>
      )}

      {(manage || t.coach) && (
        <Section title={manage ? 'Participants' : 'Demandes de vos joueurs'}>
          {manage && (
            <div className="-me-4 mb-3 flex gap-1.5 overflow-x-auto pe-4 [scrollbar-width:none]">
              {(
                [
                  ['open', 'Demandes'],
                  ['accepted', 'Acceptés'],
                  ['registered', 'Inscrits FTT'],
                  ['closed', 'Refusés, retirés'],
                ] as const
              ).map(([k, l]) => (
                <button key={k} type="button" aria-pressed={tab === k} className={chip(tab === k)} onClick={() => setTab(k)}>
                  {l} · {groups[k].length}
                </button>
              ))}
            </div>
          )}
          {(manage ? groups[tab] : t.entries).length ? (
            <div className="flex flex-col gap-2">
              {(manage ? groups[tab] : t.entries).map((e) => (
                <EntryRow key={e.id} t={t} e={e} manage={manage} coach={t.coach} />
              ))}
            </div>
          ) : (
            <EmptyState>Aucune demande ici.</EmptyState>
          )}
        </Section>
      )}

      {editing && <FederalForm initial={toForm(t)} id={t.id} version={t.version} onClose={() => setEditing(false)} />}
      <ConfirmModal
        open={cancelling}
        title="Annuler le tournoi ?"
        text="Les familles des demandes en cours sont prévenues avec le motif."
        cta="Annuler le tournoi"
        withMotif
        pending={cancel.isPending}
        onConfirm={(reason) => cancel.mutate(reason)}
        onClose={() => setCancelling(false)}
      />
    </>
  );
}
