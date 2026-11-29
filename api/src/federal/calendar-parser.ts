/**
 * Lecteur du calendrier national (page HTML de la fédération, ex. ftt.tn/calendrierNational.php) : sans bibliothèque.
 * Chaque ligne de tableau qui contient une date (« 14-11-2026 » ou « 14/11/2026 ») devient un tournoi proposé :
 * dates, intitulé lu tel quel, organisateur probable, catégories reconnues (Poussins, Benjamines…), lien.
 * Rien n'est publié : la direction technique vérifie chaque tournoi.
 */

export type ParsedTournament = {
  startDate: string; // AAAA-MM-JJ
  endDate: string;
  name: string;
  organizer: string | null;
  rawLabel: string;
  /** Mots de catégorie reconnus (« Benjamins », « Poussines »…) avec le genre déduit. */
  categories: { key: CategoryKey; gender: 'M' | 'F' | null }[];
  gender: 'M' | 'F' | null;
  url: string | null;
  sourceKey: string;
};

export type CategoryKey = 'LUTINS' | 'POUSSINS' | 'BENJAMINS' | 'MINIMES' | 'CADETS' | 'JUNIORS' | 'SENIORS' | 'VETERANS';

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', eacute: 'é', egrave: 'è', agrave: 'à', ccedil: 'ç', ocirc: 'ô', ecirc: 'ê', ucirc: 'û', icirc: 'î', laquo: '«', raquo: '»' };

/** Texte lisible d'un morceau de HTML : balises retirées, entités décodées, espaces resserrés. */
export function htmlText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, n: string) => ENTITIES[n.toLowerCase()] ?? m)
    .replace(/\s+/g, ' ')
    .trim();
}

export const normKey = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const DATE = /\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})\b/g;

function iso(d: string, m: string, y: string): string | null {
  const day = Number(d);
  const month = Number(m);
  const year = Number(y);
  if (month < 1 || month > 12 || day < 1 || day > 31 || year < 2000 || year > 2100) return null;
  const t = new Date(Date.UTC(year, month - 1, day));
  if (t.getUTCMonth() !== month - 1) return null;
  return t.toISOString().slice(0, 10);
}

/** Mots de catégorie : le féminin donne F, le masculin M ; « Minimes », « Juniors » : genre selon « garçons / filles ». */
const CATS: { re: RegExp; key: CategoryKey; gender: 'M' | 'F' | null }[] = [
  { re: /\blutines\b/, key: 'LUTINS', gender: 'F' },
  { re: /\blutins\b/, key: 'LUTINS', gender: 'M' },
  { re: /\bpoussines\b/, key: 'POUSSINS', gender: 'F' },
  { re: /\bpoussins\b/, key: 'POUSSINS', gender: 'M' },
  { re: /\bbenjamines\b/, key: 'BENJAMINS', gender: 'F' },
  { re: /\bbenjamins\b/, key: 'BENJAMINS', gender: 'M' },
  { re: /\bminimes?\b/, key: 'MINIMES', gender: null },
  { re: /\bcadettes\b/, key: 'CADETS', gender: 'F' },
  { re: /\bcadets\b/, key: 'CADETS', gender: 'M' },
  { re: /\bjuniors?\b/, key: 'JUNIORS', gender: null },
  { re: /\bseniors?\b/, key: 'SENIORS', gender: null },
  { re: /\bdames\b/, key: 'SENIORS', gender: 'F' },
  { re: /\bveterans?\b/, key: 'VETERANS', gender: null },
];

export function detectCategories(label: string): { categories: ParsedTournament['categories']; gender: 'M' | 'F' | null } {
  const t = ` ${normKey(label)} `;
  const girls = /\b(filles?|feminin|dames)\b/.test(t);
  const boys = /\b(garcons?|masculin|messieurs)\b/.test(t);
  const out: ParsedTournament['categories'] = [];
  for (const c of CATS) {
    if (!c.re.test(t)) continue;
    const gender = c.gender ?? (girls && !boys ? 'F' : boys && !girls ? 'M' : null);
    if (!out.some((x) => x.key === c.key && x.gender === gender)) out.push({ key: c.key, gender });
  }
  const genders = new Set(out.map((c) => c.gender));
  const gender = genders.size === 1 ? ([...genders][0] ?? null) : girls && !boys ? 'F' : boys && !girls ? 'M' : null;
  return { categories: out, gender };
}

/** Organisateur probable : morceau qui ressemble à un nom de club (« AS Marsa », « Tennis Club de Sousse »…). */
function organizerOf(cells: string[]): string | null {
  const club = /\b(club|ct|tc|as|es|cs|us|st|ess|ca|ast|asm|ligue|association|sporti(?:f|ve)|sporting|stade|union|olympique|[ée]toile|esp[ée]rance|avenir)\b/i;
  const hit = cells.find((c) => club.test(c) && c.length <= 60 && !/\b(r[ée]gional|open|tournoi|championnat|coupe)\b/i.test(c));
  if (hit) return hit;
  const de = cells.map((c) => / de ((?:l['’])?[A-Z][\w'’ -]{2,50})$/.exec(c)?.[1]).find(Boolean);
  return de ?? null;
}

/** Lit toutes les lignes de tableau datées ; `base` sert à rendre les liens absolus. */
export function parseCalendar(html: string, base?: string): ParsedTournament[] {
  const clean = html.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '');
  const rows = clean.match(/<tr[\s\S]*?<\/tr>/gi) ?? [];
  const out: ParsedTournament[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const cells = (row.match(/<t[dh][^>]*>[\s\S]*?<\/t[dh]>/gi) ?? []).map(htmlText).filter(Boolean);
    const text = cells.join(' · ');
    const dates = [...text.matchAll(DATE)].map((m) => iso(m[1], m[2], m[3])).filter((x): x is string => Boolean(x));
    if (!dates.length) continue;
    const startDate = dates[0];
    const endDate = dates[1] && dates[1] >= dates[0] ? dates[1] : dates[0];
    const words = cells.map((c) => c.replace(DATE, '').replace(/\s*(au|à|-|–|du)\s*$/i, '').trim()).filter((c) => /[a-zà-ÿ]{3,}/i.test(c) && !/^(tableau|tableaux|inscriptions?|pdf|voir|d[ée]tails?)$/i.test(c));
    if (!words.length) continue;
    const rawLabel = words.join(' · ').slice(0, 300);
    const { categories, gender } = detectCategories(rawLabel);
    const organizer = organizerOf(words);
    const name = (words.find((w) => w !== organizer && !CATS.some((c) => c.re.test(` ${normKey(w)} `))) ?? words[0]).slice(0, 120);
    const href = /href=["']([^"'#]+)["']/i.exec(row)?.[1] ?? null;
    let url: string | null = null;
    if (href && !/^javascript:/i.test(href)) {
      try {
        url = base ? new URL(href, base).toString() : /^https?:/i.test(href) ? href : null;
      } catch {
        url = null;
      }
    }
    // Même intitulé, même mois de début : même tournoi (des dates qui changent dans le mois = « modifié »).
    const sourceKey = `${normKey(rawLabel)}|${startDate.slice(0, 7)}`.slice(0, 250);
    if (seen.has(sourceKey)) continue;
    seen.add(sourceKey);
    out.push({ startDate, endDate, name, organizer, rawLabel, categories, gender, url, sourceKey });
  }
  return out;
}
