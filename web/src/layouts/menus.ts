import type { ComponentType } from 'react';
import {
  IconCalendar,
  IconClock,
  IconCard,
  IconChart,
  IconClipboard,
  IconCourt,
  IconHome,
  IconImage,
  IconMail,
  IconRacket,
  IconSettings,
  IconTrophy,
  IconUserOff,
  IconUsers,
  IconWallet,
} from '../components/ui/Icons';
import { moduleOn } from '../lib/modules';
import type { Actor, Me, ModuleKey, Space } from '../lib/types';

export type MenuLink = {
  label: string;
  path: string;
  /** Module pas encore livré : badge sable « À venir ». */
  soon?: boolean;
  /** Espace administration : au moins une de ces autorisations (le président a tout). */
  perm?: string[];
  /** Réservé à certains acteurs (ex. « Mes salaires » pour le personnel salarié). */
  actors?: Actor[];
  /** Module activable : lien retiré quand il est coupé pour cette mise en ligne (version du club). */
  module?: ModuleKey | ModuleKey[];
};

type Icon = ComponentType<{ size?: number }>;

/** Entrée du menu : lien direct (avec icône) ou catégorie repliable qui regroupe ses modules. */
export type MenuItem = (MenuLink & { icon: Icon }) | { label: string; icon: Icon; children: MenuLink[] };

export const isGroup = (item: MenuItem): item is Extract<MenuItem, { children: MenuLink[] }> => 'children' in item;

const PLAYER_MENU: MenuItem[] = [
  { label: 'Accueil', path: '/', icon: IconHome },
  { label: 'Mes séances', path: '/seances', icon: IconCalendar },
  { label: 'Mes paiements', path: '/paiements', icon: IconCard },
  {
    label: 'Mon suivi',
    icon: IconRacket,
    children: [
      { label: 'Suivi et progression', path: '/suivi', module: ['evaluation-seances', 'bilans'] },
      { label: 'Mes absences', path: '/absences' },
      { label: 'Exercices', path: '/exercices', module: 'exercices' },
      { label: 'Disponibilités', path: '/disponibilites', module: 'disponibilites' },
    ],
  },
  {
    label: 'Compétition',
    icon: IconTrophy,
    children: [
      { label: 'Matchs', path: '/matchs' },
      { label: 'Mes matchs (historique)', path: '/matchs/historique' },
      { label: 'Tournois', path: '/tournois' },
    ],
  },
  { label: 'Événements', path: '/evenements', icon: IconCalendar },
  { label: 'Photos', path: '/photos', icon: IconImage },
  { label: 'Réclamations', path: '/reclamations', icon: IconMail },
  // Réserver un terrain en dernier (choix du club).
  { label: 'Réserver un terrain', path: '/reserver', icon: IconCourt },
];

const COACH_MENU: MenuItem[] = [
  { label: 'Mes séances', path: '/coach/seances', icon: IconCalendar },
  { label: 'Présences', path: '/coach/presences', icon: IconClipboard },
  { label: 'Compteur des séances', path: '/coach/compteur', icon: IconChart },
  { label: 'Bilans des joueurs', path: '/coach/bilans', icon: IconChart, module: 'bilans' },
  { label: 'Exercices', path: '/coach/exercices', icon: IconRacket, module: 'exercices' },
  { label: 'Matchs', path: '/matchs', icon: IconTrophy },
  { label: 'Tournois', path: '/tournois', icon: IconTrophy },
  { label: 'Mes absences', path: '/coach/absences', icon: IconUserOff },
  { label: 'Mes disponibilités', path: '/coach/disponibilites', icon: IconClock, module: 'disponibilites' },
  { label: 'Mes salaires', path: '/coach/salaires', icon: IconWallet },
  { label: 'Réserver (séances privées)', path: '/coach/reserver', icon: IconCourt },
  { label: 'Événements', path: '/evenements', icon: IconCalendar },
  { label: 'Photos', path: '/photos', icon: IconImage },
  { label: 'Réclamations', path: '/reclamations', icon: IconMail },
];

/**
 * Espace administration : président, agents, superviseur, directeur technique (modules selon les autorisations).
 * Rangé par tâche : au quotidien en haut (membres, caisse, entraînement, compétition, terrains, communication),
 * configuration de saison dans « Réglages », repliée par défaut.
 */
const ADMIN_MENU: MenuItem[] = [
  { label: 'Dashboard', path: '/admin', icon: IconChart, perm: ['stats.view'] },
  { label: 'Planning', path: '/admin/planning', icon: IconCalendar, perm: ['planning.view', 'groups.manage'] },
  {
    label: 'Membres',
    icon: IconUsers,
    children: [
      { label: 'Joueurs', path: '/admin/joueurs', perm: ['players.manage'] },
      { label: 'Parents', path: '/admin/parents', perm: ['parents.manage'] },
      { label: 'Entraîneurs', path: '/admin/entraineurs', perm: ['coaches.manage'] },
      { label: 'Réinscriptions', path: '/admin/reinscriptions', perm: ['players.manage'] },
      { label: 'Import Excel des joueurs', path: '/admin/joueurs/import', perm: ['players.manage'] },
      { label: 'Fiche d’inscription (A4)', path: '/admin/fiche-inscription', perm: ['players.manage'] },
    ],
  },
  {
    label: 'Caisse',
    icon: IconWallet,
    children: [
      { label: 'Paiements', path: '/admin/paiements', perm: ['payments.collect'] },
      { label: 'Reçus', path: '/admin/recus', perm: ['payments.collect'] },
      { label: 'Dépenses', path: '/admin/depenses', perm: ['expenses.manage'] },
      { label: 'Salaires', path: '/admin/salaires', perm: ['salaries.manage'] },
      { label: 'Statistiques', path: '/admin/statistiques', perm: ['stats.view'] },
      { label: 'Projets et budget', path: '/admin/budget', perm: ['budget.manage', 'stats.view'], module: 'budget' },
      { label: 'Mes salaires', path: '/admin/mes-salaires', actors: ['ADMIN_AGENT', 'SUPERVISOR', 'TECH_DIRECTOR'] },
    ],
  },
  {
    label: 'Entraînement',
    icon: IconRacket,
    children: [
      { label: 'Emploi du temps', path: '/admin/emploi-du-temps', perm: ['groups.manage', 'planning.view'] },
      { label: 'Groupes', path: '/admin/groupes', perm: ['groups.manage'] },
      { label: 'Emplois temporaires (vacances)', path: '/admin/vacances', perm: ['groups.manage', 'planning.view'] },
      { label: 'Compteur des séances', path: '/admin/compteur', perm: ['groups.manage', 'planning.view'] },
      { label: 'Absences des entraîneurs', path: '/admin/absences', perm: ['absences.manage'] },
      { label: 'Disponibilités', path: '/admin/disponibilites', perm: ['groups.manage'], module: 'disponibilites' },
      { label: 'Suivi technique', path: '/admin/suivi-technique', perm: ['evaluations.manage'], module: 'bilans' },
      { label: 'Bilans des joueurs', path: '/admin/bilans', perm: ['evaluations.manage'], module: 'bilans' },
      { label: 'Exercices', path: '/admin/exercices', perm: ['evaluations.manage'], module: 'exercices' },
    ],
  },
  {
    label: 'Compétition',
    icon: IconTrophy,
    children: [
      { label: 'Matchs', path: '/matchs' },
      { label: 'Tournois', path: '/tournois' },
      { label: 'Tournois fédéraux', path: '/admin/tournois-federaux', perm: ['tournaments.manage'] },
      { label: 'Joueurs extérieurs', path: '/admin/joueurs-exterieurs', perm: ['matches.manage', 'tournaments.manage'] },
    ],
  },
  {
    label: 'Terrains',
    icon: IconCourt,
    children: [
      { label: 'Réservations', path: '/admin/reservations', perm: ['reservations.manage'] },
      { label: 'Règles de réservation', path: '/admin/regles-reservation', perm: ['reservations.manage', 'permissions.manage'] },
      { label: 'Terrains', path: '/admin/terrains', perm: ['courts.manage'] },
    ],
  },
  {
    label: 'Communication',
    icon: IconMail,
    children: [
      { label: 'Envoyer une notification', path: '/admin/notifications', perm: ['notifications.send'] },
      { label: 'Événements', path: '/evenements' },
      { label: 'Albums photos', path: '/photos' },
      { label: 'Réclamations', path: '/admin/reclamations', perm: ['complaints.manage', 'payments.collect', 'reservations.manage', 'evaluations.manage', 'groups.manage', 'courts.manage'] },
      { label: 'Emails envoyés', path: '/admin/emails', perm: ['emails.view'] },
    ],
  },
  {
    label: 'Réglages',
    icon: IconSettings,
    children: [
      { label: 'Saisons', path: '/admin/saisons', perm: ['seasons.manage', 'stats.view'] },
      { label: 'Rapports de fin de saison', path: '/admin/rapports', perm: ['stats.view', 'seasons.manage'] },
      { label: 'Horaires du club', path: '/admin/horaires', perm: ['reservations.manage', 'courts.manage'] },
      { label: 'Catégories', path: '/admin/categories', perm: ['seasons.manage'] },
      { label: 'Tarifs d’entraînement', path: '/admin/tarifs', perm: ['fees.manage'] },
      { label: 'Tarifs terrains', path: '/admin/tarifs-terrains', perm: ['courts.manage'] },
      { label: 'Configuration des paiements', path: '/admin/configuration-paiements', perm: ['permissions.manage', 'payments.collect', 'fees.manage'] },
      { label: 'Accès après paiement', path: '/admin/acces-paiement', perm: ['permissions.manage', 'payments.collect'] },
      { label: 'Personnel', path: '/admin/personnel', perm: ['staff.manage'] },
      { label: 'Comptes IJIN', path: '/admin/ijin', perm: ['federation.manage'] },
      { label: 'Mises à jour (Excel)', path: '/admin/mises-a-jour', perm: ['groups.manage', 'payments.collect'] },
      { label: 'Historique des actions', path: '/admin/audit', perm: ['audit.view'] },
      { label: 'Import historique', path: '/admin/import', perm: ['import.manage'], module: 'import-historique' },
    ],
  },
];

/** Catégories repliées tant que l'utilisateur ne les a pas ouvertes. */
export const CLOSED_BY_DEFAULT = ['Réglages'];

export const MENUS: Record<Space, MenuItem[]> = {
  player: PLAYER_MENU,
  parent: PLAYER_MENU,
  coach: COACH_MENU,
  admin: ADMIN_MENU,
};

/** Lien visible pour cet utilisateur (module allumé, autorisations de l'espace administration, acteurs). */
export function allowed(link: MenuLink, me: Pick<Me, 'permissions' | 'roles' | 'disabledModules'>): boolean {
  if (link.module && !moduleOn(me, link.module)) return false;
  if (link.perm && !link.perm.some((p) => me.permissions.includes(p))) return false;
  if (link.actors && !link.actors.some((a) => me.roles.includes(a))) return false;
  return true;
}

/** Menu de l'espace courant, limité aux modules autorisés. */
export function menuFor(me: Pick<Me, 'space' | 'permissions' | 'roles' | 'disabledModules'>): MenuItem[] {
  return MENUS[me.space]
    .map((item) => (isGroup(item) ? { ...item, children: item.children.filter((c) => allowed(c, me)) } : item))
    .filter((item) => (isGroup(item) ? item.children.length > 0 : allowed(item, me)));
}

/** Premier lien du menu (accueil de l'espace). */
export function firstPath(items: MenuItem[]): string {
  const first = items[0];
  if (!first) return '/parametres';
  return isGroup(first) ? first.children[0].path : first.path;
}

/** Toutes les routes du menu avec leurs conditions (contrôle d'accès des pages). */
export function linkFor(path: string): MenuLink | undefined {
  for (const items of Object.values(MENUS)) {
    for (const item of items) {
      if (isGroup(item)) {
        const found = item.children.find((c) => c.path === path);
        if (found) return found;
      } else if (item.path === path) return item;
    }
  }
  return undefined;
}
