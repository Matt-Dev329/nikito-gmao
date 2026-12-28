import { ACTIVITES_PAR_PARC } from '@/lib/blesses';

/** Rôles qui voient et déclarent les fermetures d'activité (mêmes règles que la base) */
export const ROLES_FERMETURES: string[] = [
  'direction',
  'chef_maintenance',
  'directeur_parc',
  'manager_parc',
  'technicien',
  'admin_it',
];

/** Causes proposées (« Autre » permet de préciser) */
export const CAUSES_FERMETURE = [
  'Panne / casse',
  'Maintenance / réparation',
  'Sécurité (risque pour le public)',
  'Manque de personnel',
  'Nettoyage',
  'Privatisation / événement',
  'Décision de la direction',
  'Autre',
];

/** Activités du parc (sans « Autre » ni espaces communs, ajoutés à part) */
export function activitesDuParc(codeParc: string | undefined): string[] {
  const liste = (codeParc && ACTIVITES_PAR_PARC[codeParc]) || [];
  return [...liste.filter((a) => a !== 'Autre'), 'Autre'];
}

/** Durée lisible entre deux dates : « 2 h 15 », « 3 j 4 h » */
export function dureeLisible(debut: string, fin: string | null): string {
  const ms = Math.max(0, (fin ? new Date(fin).getTime() : Date.now()) - new Date(debut).getTime());
  const min = Math.round(ms / 60_000);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} h${min % 60 ? ` ${String(min % 60).padStart(2, '0')}` : ''}`;
  const j = Math.floor(h / 24);
  return `${j} j${h % 24 ? ` ${h % 24} h` : ''}`;
}

export interface FermetureActivite {
  id: string;
  parc_id: string;
  activite: string;
  perimetre: string | null;
  cause: string;
  detail: string | null;
  ferme_le: string;
  reouverture_prevue: string | null;
  rouvert_le: string | null;
  rouvert_par_nom: string | null;
  note_reouverture: string | null;
  declare_par_nom: string | null;
  photos: string[] | null;
  parcs?: { code: string; nom: string } | null;
}
