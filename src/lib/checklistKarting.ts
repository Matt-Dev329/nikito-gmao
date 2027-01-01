/** Vérifications obligatoires à la clôture d'un ticket karting (réponse Oui / Non) */
export const POINTS_CHECKLIST_KARTING = [
  { cle: 'pression_pneus', libelle: 'Pression des pneus vérifiée' },
  { cle: 'freins', libelle: 'Freins vérifiés' },
  { cle: 'checking_kart', libelle: 'Checking complet du kart fait' },
  { cle: 'ventilateurs', libelle: 'Ventilateurs dépoussiérés' },
] as const;

export type CleChecklistKarting = (typeof POINTS_CHECKLIST_KARTING)[number]['cle'];
export type ChecklistKarting = Partial<Record<CleChecklistKarting, boolean>>;

export const estActiviteKarting = (activite: string | null | undefined) => (activite ?? '').trim().toLowerCase() === 'karting';

export const checklistKartingComplete = (c: ChecklistKarting) => POINTS_CHECKLIST_KARTING.every((p) => typeof c[p.cle] === 'boolean');

/** Texte ajouté au compte-rendu (visible dans le rapport, le PDF et l'historique du ticket) */
export function texteChecklistKarting(c: ChecklistKarting): string {
  return [
    'Vérifications karting :',
    ...POINTS_CHECKLIST_KARTING.map((p) => `- ${p.libelle} : ${c[p.cle] === true ? 'OUI' : c[p.cle] === false ? 'NON' : '—'}`),
  ].join('\n');
}
