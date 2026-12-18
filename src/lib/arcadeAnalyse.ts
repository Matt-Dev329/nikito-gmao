/**
 * Analyse arcade : classement des pannes des tickets arcade résolus et calcul
 * des statistiques (machines qui tombent le plus en panne, types de pannes,
 * délais, réparations du premier coup).
 */

/** Ticket arcade résolu tel que renvoyé par la RPC arcade_tickets_resolus */
export interface TicketArcadeResolu {
  id: string;
  numero_bt: string;
  titre: string | null;
  symptome: string | null;
  description: string | null;
  parc_code: string;
  equipement_id: string;
  equipement_code: string | null;
  equipement_libelle: string | null;
  declare_le: string;
  resolu_le: string | null;
  diagnostics: string | null;
  actions: string | null;
  intervenants: string | null;
  premier_coup: boolean;
  nb_interventions: number;
  minutes_intervention: number;
  /** Maintenance Nikito : activité (Laser Game, Bowling…) et type d'équipement */
  activite?: string | null;
  categorie?: string | null;
}

/** Ticket résolu (arcade ou maintenance Nikito) */
export type TicketResolu = TicketArcadeResolu;

export type TypePanne =
  | 'lecteur'
  | 'gratuit'
  | 'consommables'
  | 'blocage'
  | 'ecran'
  | 'commandes'
  | 'alimentation'
  | 'mecanique'
  | 'autre';

export const TYPES_PANNE: Record<TypePanne, { label: string; icone: string }> = {
  lecteur: { label: 'Lecteur de carte (SACOA)', icone: '💳' },
  gratuit: { label: 'Joue gratuitement / lots en illimité', icone: '🎁' },
  consommables: { label: 'Balles, palets ou accessoires manquants', icone: '🎱' },
  blocage: { label: 'Balles ou palets bloqués', icone: '🧱' },
  ecran: { label: 'Écran noir, gelé ou code erreur', icone: '🖥️' },
  commandes: { label: 'Bouton, joystick ou pince', icone: '🕹️' },
  alimentation: { label: 'Ne s’allume pas', icone: '🔌' },
  mecanique: { label: 'Casse mécanique (vis, serrure, plexi, pièce)', icone: '🔧' },
  autre: { label: 'Autre', icone: '❔' },
};

/** Texte en minuscules sans accents, pour la recherche de mots-clés */
function normaliser(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

/**
 * Classe une panne à partir du symptôme, du titre, du diagnostic et des actions.
 * L'ordre des règles compte : la plus spécifique d'abord.
 */
export function typePanne(t: Pick<TicketArcadeResolu, 'titre' | 'symptome' | 'description' | 'diagnostics' | 'actions'>): TypePanne {
  const constat = normaliser([t.diagnostics, t.titre, t.description].filter(Boolean).join(' '));
  const tout = normaliser([constat, t.actions].filter(Boolean).join(' '));
  if (/gratuit|illimit/.test(constat)) return 'gratuit';
  if (/bloqu|coince|ne sorte?nt? (plus|pas)|sortent pas|ne remonte/.test(constat)) return 'blocage';
  if (/manque|plus de (balle|boule|ballon)|rajout|pistolet|support rouge/.test(tout)) return 'consommables';
  if (/sacoa|lecteur|cable arrache/.test(constat)) return 'lecteur';
  if (/ecran|code erreur|message d.erreur|gel|game needs/.test(constat)) return 'ecran';
  if (/ne s.allume|eteint|debranch/.test(constat)) return 'alimentation';
  if (/bouton|joystick|pince|grappin|leds?\b/.test(constat)) return 'commandes';
  if (/vis|serrure|plexi|casse|piece|moteur|tube|capteur|barriere|cle/.test(tout)) return 'mecanique';
  return 'autre';
}

/** Libellé lisible d'une machine (nettoyé des espaces superflus) */
export function nomMachine(t: Pick<TicketArcadeResolu, 'equipement_libelle' | 'equipement_code'>): string {
  return (t.equipement_libelle ?? '').replace(/\s+/g, ' ').trim() || t.equipement_code || 'Machine inconnue';
}

/** Durée en heures entre la déclaration et la résolution (null si inconnue) */
export function heuresResolution(t: Pick<TicketArcadeResolu, 'declare_le' | 'resolu_le'>): number | null {
  if (!t.resolu_le) return null;
  const h = (new Date(t.resolu_le).getTime() - new Date(t.declare_le).getTime()) / 3_600_000;
  return Number.isFinite(h) && h >= 0 ? h : null;
}

export interface StatMachine {
  equipement_id: string;
  nom: string;
  code: string | null;
  parc: string;
  pannes: number;
  derniere: string | null;
  /** Répartition par groupe (type de panne pour l'arcade, activité pour la maintenance) */
  types: Record<string, number>;
  delaiMoyenH: number | null;
  /** Nombre de jours moyen entre deux pannes (null si une seule panne) */
  intervalleMoyenJ: number | null;
  tickets: TicketArcadeResolu[];
}

/**
 * Jours moyens entre deux pannes, à partir des dates de signalement.
 * Les signalements à moins de 24 h d'intervalle comptent comme la même panne
 * (doublons, ou panne qui revient le jour même).
 */
export function intervalleMoyenJours(dates: string[]): number | null {
  const t = dates.map((d) => new Date(d).getTime()).filter(Number.isFinite).sort((a, b) => a - b);
  const pannes: number[] = [];
  for (const x of t) if (pannes.length === 0 || x - pannes[pannes.length - 1] >= 86_400_000) pannes.push(x);
  if (pannes.length < 2) return null;
  return (pannes[pannes.length - 1] - pannes[0]) / 86_400_000 / (pannes.length - 1);
}

export interface StatsArcade {
  total: number;
  machinesTouchees: number;
  delaiMedianH: number | null;
  tauxPremierCoup: number | null;
  minutesIntervention: number;
  /** Tous parcs/machines confondus : une panne tous les N jours */
  frequenceGlobaleJ: number | null;
  machines: StatMachine[];
  parType: { type: string; n: number }[];
  parParc: { parc: string; n: number }[];
  parMois: { mois: string; n: number }[];
}

function mediane(v: number[]): number | null {
  if (v.length === 0) return null;
  const s = [...v].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export function calculerStats(tickets: TicketArcadeResolu[], groupe: (t: TicketArcadeResolu) => string = typePanne): StatsArcade {
  const machines = new Map<string, StatMachine>();
  const parType = new Map<string, number>();
  const parParc = new Map<string, number>();
  const parMois = new Map<string, number>();
  const delais: number[] = [];
  let avecIntervention = 0;
  let premierCoup = 0;
  let minutes = 0;

  for (const t of tickets) {
    const type = groupe(t);
    parType.set(type, (parType.get(type) ?? 0) + 1);
    parParc.set(t.parc_code, (parParc.get(t.parc_code) ?? 0) + 1);
    const mois = (t.resolu_le ?? t.declare_le).slice(0, 7);
    parMois.set(mois, (parMois.get(mois) ?? 0) + 1);
    const h = heuresResolution(t);
    if (h !== null) delais.push(h);
    if (t.nb_interventions > 0) {
      avecIntervention += 1;
      if (t.premier_coup) premierCoup += 1;
    }
    minutes += t.minutes_intervention;

    let m = machines.get(t.equipement_id);
    if (!m) {
      m = { equipement_id: t.equipement_id, nom: nomMachine(t), code: t.equipement_code, parc: t.parc_code, pannes: 0, derniere: null, types: {}, delaiMoyenH: null, intervalleMoyenJ: null, tickets: [] };
      machines.set(t.equipement_id, m);
    }
    m.pannes += 1;
    m.types[type] = (m.types[type] ?? 0) + 1;
    m.tickets.push(t);
    const date = t.resolu_le ?? t.declare_le;
    if (!m.derniere || date > m.derniere) m.derniere = date;
  }

  for (const m of machines.values()) {
    const d = m.tickets.map(heuresResolution).filter((x): x is number => x !== null);
    m.delaiMoyenH = d.length ? d.reduce((a, b) => a + b, 0) / d.length : null;
    m.intervalleMoyenJ = intervalleMoyenJours(m.tickets.map((t) => t.declare_le));
    m.tickets.sort((a, b) => (b.resolu_le ?? b.declare_le).localeCompare(a.resolu_le ?? a.declare_le));
  }

  const dates = tickets.map((t) => new Date(t.declare_le).getTime()).filter(Number.isFinite);
  const etendueJ = dates.length > 1 ? (Math.max(...dates) - Math.min(...dates)) / 86_400_000 : 0;

  return {
    total: tickets.length,
    frequenceGlobaleJ: tickets.length > 1 && etendueJ > 0 ? etendueJ / (tickets.length - 1) : null,
    machinesTouchees: machines.size,
    delaiMedianH: mediane(delais),
    tauxPremierCoup: avecIntervention ? premierCoup / avecIntervention : null,
    minutesIntervention: minutes,
    machines: [...machines.values()].sort((a, b) => b.pannes - a.pannes || (b.derniere ?? '').localeCompare(a.derniere ?? '')),
    parType: [...parType.entries()].map(([type, n]) => ({ type, n })).sort((a, b) => b.n - a.n),
    parParc: [...parParc.entries()].map(([parc, n]) => ({ parc, n })).sort((a, b) => b.n - a.n),
    parMois: [...parMois.entries()].map(([mois, n]) => ({ mois, n })).sort((a, b) => a.mois.localeCompare(b.mois)),
  };
}

/** Une action de réparation est-elle exploitable (pas une clôture rapide vide) ? */
export function actionUtile(action: string | null): boolean {
  if (!action) return false;
  const a = normaliser(action).trim();
  if (a.length < 8) return false;
  return !/^cloture rapide\s*:\s*(doublon|reparer?|repare( le)?\s*[\d/]*)\s*$/.test(a);
}

/** Délai lisible (« 3 h », « 2,5 j ») */
export function formatDelai(h: number | null): string {
  if (h === null) return '—';
  if (h < 1) return `${Math.max(1, Math.round(h * 60))} min`;
  if (h < 48) return `${Math.round(h)} h`;
  return `${(h / 24).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} j`;
}

/** Fréquence lisible : « tous les 12 j », « tous les 2 mois » */
export function formatFrequence(j: number | null): string {
  if (j === null) return '—';
  if (j <= 0) return '—';
  if (j < 1) return `${Math.round(1 / j)} fois par jour`;
  if (Math.round(j) <= 1) return 'tous les jours';
  if (j < 60) return `tous les ${Math.round(j)} j`;
  return `tous les ${(j / 30).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} mois`;
}
