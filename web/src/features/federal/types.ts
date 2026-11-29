export type FederalStatus = 'TO_CHECK' | 'PUBLISHED' | 'IGNORED' | 'CANCELLED';
export type EntryStatus = 'REQUESTED' | 'ACCEPTED' | 'REGISTERED' | 'REFUSED' | 'WITHDRAWN' | 'DONE';
export type Opinion = 'FAVORABLE' | 'RESERVED' | 'UNFAVORABLE';

export type FederalEntry = {
  id: string;
  player: { id: string; name: string };
  status: EntryStatus;
  statusLabel: string;
  coachOpinion: Opinion | null;
  coachComment: string | null;
  decisionReason: string | null;
  registeredAt: string | null;
  feePaid: boolean;
  convocation: string | null;
  result: string | null;
  createdAt: string;
};

export type FederalTournament = {
  id: string;
  source: 'SITE' | 'POSTER' | 'MANUAL';
  sourceUrl: string | null;
  name: string;
  organizer: string | null;
  place: string | null;
  startDate: string;
  endDate: string;
  categories: { id: string; name: string }[];
  gender: 'M' | 'F' | null;
  deadline: string | null;
  deadlinePassed: boolean;
  fee: number | null;
  notes: string | null;
  rawLabel: string | null;
  status: FederalStatus;
  changedAt: string | null;
  changeNote: string | null;
  version: number;
  /** Direction : nombre de joueurs concernés. */
  eligible?: number | null;
  /** Famille : ses joueurs concernés. */
  myPlayers: { id: string; name: string }[];
  entries: FederalEntry[];
  requests?: number;
};

export type FederalList = { canManage: boolean; counts: Record<string, number> | null; changed: number; tournaments: FederalTournament[] };

export type FederalDetail = Omit<FederalTournament, 'eligible'> & {
  canManage: boolean;
  coach: boolean;
  eligible: { id: string; name: string; category: string | null; level: string | null }[];
};

export const OPINION: Record<Opinion, { label: string; tone: 'g' | 's' | 'r' }> = {
  FAVORABLE: { label: 'Favorable', tone: 'g' },
  RESERVED: { label: 'Réservé', tone: 's' },
  UNFAVORABLE: { label: 'Défavorable', tone: 'r' },
};

export const ENTRY_TONE: Record<EntryStatus, 'g' | 's' | 'r' | 'b'> = {
  REQUESTED: 'b',
  ACCEPTED: 'g',
  REGISTERED: 'g',
  DONE: 'g',
  REFUSED: 'r',
  WITHDRAWN: 's',
};
