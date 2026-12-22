import type { RoleUtilisateur } from '@/types/database';

/**
 * Onglet Stock : visible par tous les rôles internes (hors staff), qui peuvent
 * tous faire des sorties. Les entrées et la création de pièces sont réservées
 * à ROLES_ENTREE_STOCK + gestionnaires des commandes (cf RPC mouvement_stock).
 */
export const ROLES_STOCK: RoleUtilisateur[] = ['direction', 'chef_maintenance', 'directeur_parc', 'manager_parc', 'technicien', 'admin_it'];

/** Entrées de stock et création de pièces : chef d'équipe, direction, admin IT et gestionnaires des commandes */
export const ROLES_ENTREE_STOCK: RoleUtilisateur[] = ['direction', 'chef_maintenance', 'admin_it'];

/** Technicien Arcade : gère le stock du domaine « Arcade » (cf peut_gerer_piece en base) */
export function estTechnicienArcade(u: { role_code: string; profil_technicien?: string | null } | null | undefined): boolean {
  return u?.role_code === 'technicien' && u.profil_technicien === 'arcade';
}

/**
 * Analyses prestataires (rapports de contrôle, levée des défauts) : pilotage, plus les techniciens
 * Nikito / polyvalents pour leurs parcs (pas arcade ni karting ; même règle en base : acces_rapports_prestataires).
 */
export function voitAnalysesPrestataires(u: { role_code: string; profil_technicien?: string | null } | null | undefined): boolean {
  if (!u) return false;
  if (u.role_code === 'technicien') return !['arcade', 'karting'].includes(u.profil_technicien ?? 'polyvalent');
  return aAcces(u as Parameters<typeof aAcces>[0], ROLES_PILOTAGE);
}

export function peutEntrerStock(role: RoleUtilisateur | undefined, estGestionnaireCommandes: boolean): boolean {
  return estGestionnaireCommandes || (!!role && ROLES_ENTREE_STOCK.includes(role));
}

export function peutVoirStock(role: RoleUtilisateur | undefined, estGestionnaireCommandes: boolean): boolean {
  return estGestionnaireCommandes || (!!role && ROLES_STOCK.includes(role));
}

/**
 * Onglets de pilotage (rapports et analyses prestataires, formations du
 * personnel, certifications, préventif) : direction, chef d'équipe, admin IT,
 * directeurs de parc et managers principaux (badge MGR) — jamais les autres
 * managers. Même règle en base (acces_pilotage_parc).
 */
export const ROLES_PILOTAGE: string[] = ['direction', 'chef_maintenance', 'directeur_parc', 'admin_it', 'manager_principal'];

/**
 * Contrats et demandes prestataires : directeurs de parc (sur leurs parcs),
 * chef d'équipe, direction et admin IT — pas les managers, même principaux.
 * Même règle en base (acces_direction_parc).
 */
export const ROLES_DIRECTION_PARC: RoleUtilisateur[] = ['direction', 'chef_maintenance', 'directeur_parc', 'admin_it'];

/**
 * Demandes spécifiques / prestataires : comme ROLES_DIRECTION_PARC, plus les
 * managers principaux sur leurs parcs (même règle en base :
 * acces_demandes_prestataires).
 */
export const ROLES_DEMANDES_PRESTA: string[] = [...ROLES_DIRECTION_PARC, 'manager_principal', 'manager_parc'];

/**
 * Tableau de bord (indicateurs de performance) : réservé à Ryad, et à lui seul
 * (même règle en base : acces_tableau_de_bord).
 */
export const EMAIL_TABLEAU_DE_BORD = 'ryad.neki@nikito.com';
export function voitTableauDeBord(u: { email?: string | null } | null | undefined): boolean {
  return (u?.email ?? '').trim().toLowerCase() === EMAIL_TABLEAU_DE_BORD;
}

/** Onglet Stats : Ryad + comptes autorisés (utilisateurs.acces_stats, même règle en base : acces_stats) */
export function voitStats(u: { email?: string | null; acces_stats?: boolean } | null | undefined): boolean {
  return voitTableauDeBord(u) || u?.acces_stats === true;
}

/** Suivi des véhicules de la société : comptes utilisateurs.acces_vehicules (même règle en base : acces_vehicules) */
export function voitVehicules(u: { acces_vehicules?: boolean } | null | undefined): boolean {
  return u?.acces_vehicules === true;
}

/**
 * Analyse arcade (stats des pannes + process de réparation) : Ryad et comptes Stats,
 * la direction, les techniciens arcade et le compte « consultation arcade »
 * (même règle en base : acces_analyse_arcade).
 */
export function voitAnalyseArcade(
  u: { role_code: string; email?: string | null; acces_stats?: boolean; profil_technicien?: string | null } | null | undefined
): boolean {
  return voitStats(u) || u?.role_code === 'direction' || u?.role_code === 'consultation_arcade' || estTechnicienArcade(u);
}

/**
 * Analyse maintenance Nikito (hors arcade) : Ryad, comptes Stats, direction et
 * techniciens Nikito (cf RPC maintenance_tickets_resolus).
 */
export function voitAnalyseMaintenance(
  u: { role_code: string; email?: string | null; acces_stats?: boolean; profil_technicien?: string | null } | null | undefined
): boolean {
  return voitStats(u) || u?.role_code === 'direction' || (u?.role_code === 'technicien' && u?.profil_technicien === 'nikito');
}

/** Analyse karting (à part) : Ryad, comptes Stats, direction et technicien karting */
export function voitAnalyseKarting(
  u: { role_code: string; email?: string | null; acces_stats?: boolean; profil_technicien?: string | null } | null | undefined
): boolean {
  return voitStats(u) || u?.role_code === 'direction' || estTechnicienKarting(u);
}

/** Au moins une analyse des pannes (arcade, maintenance ou karting) */
export function voitAnalysePannes(
  u: { role_code: string; email?: string | null; acces_stats?: boolean; profil_technicien?: string | null } | null | undefined
): boolean {
  return voitAnalyseArcade(u) || voitAnalyseMaintenance(u) || voitAnalyseKarting(u);
}

/**
 * Historique des tickets : chef d'équipe, direction, admin IT, directeurs de
 * parc et managers (chacun ses parcs, en lecture, cf RLS incidents).
 */
export const ROLES_HISTORIQUES: string[] = ['direction', 'chef_maintenance', 'directeur_parc', 'admin_it', 'manager_parc'];

/** Historique des commandes : chef d'équipe (tout), directeurs de parc et managers (leurs parcs, en lecture) */
export const ROLES_HISTORIQUE_COMMANDES: string[] = ['chef_maintenance', 'direction', 'directeur_parc', 'manager_parc'];

/** Bons d'intervention : techniciens et chef d'équipe (direction et admin IT compris) */
export const ROLES_BONS: RoleUtilisateur[] = ['direction', 'chef_maintenance', 'technicien', 'admin_it'];

/** Consultation des bons d'intervention : en plus, directeurs de parc et managers (leurs parcs, en lecture) */
export const ROLES_BONS_LECTURE: RoleUtilisateur[] = [...ROLES_BONS, 'directeur_parc', 'manager_parc'];

/** Récurrences et 5 Pourquoi : chef d'équipe, direction et admin IT */
export const ROLES_ANALYSE_CAUSES: string[] = ['direction', 'chef_maintenance', 'admin_it'];

interface UtilisateurAcces {
  role_code: string;
  parcs_manager_principal?: string[];
}

/** « manager_principal » : rôle virtuel des managers ayant le badge MGR sur au moins un parc */
export function estManagerPrincipal(u: UtilisateurAcces | null | undefined): boolean {
  return u?.role_code === 'manager_parc' && (u.parcs_manager_principal?.length ?? 0) > 0;
}

/** Un utilisateur a-t-il accès à un onglet réservé à `roles` (rôle virtuel manager_principal compris) ? */
export function aAcces(u: UtilisateurAcces | null | undefined, roles: string[]): boolean {
  if (!u) return false;
  return roles.includes(u.role_code) || (roles.includes('manager_principal') && estManagerPrincipal(u));
}

/**
 * Gestion des comptes « à hauteur de grade » (même règle qu'en base :
 * peut_gerer_compte) : direction, admin IT et chef d'équipe gèrent tous les
 * comptes ; un directeur de parc les directeurs, managers et staff de ses
 * parcs ; un manager les managers et le staff de ses parcs. Pas les autres.
 */
export const ROLES_GESTION_COMPTES: RoleUtilisateur[] = ['direction', 'admin_it', 'chef_maintenance', 'directeur_parc', 'manager_parc'];

/** Rôles qu'un utilisateur peut attribuer */
export function rolesAttribuables(role: RoleUtilisateur | undefined): RoleUtilisateur[] {
  switch (role) {
    case 'direction':
    case 'admin_it':
    case 'chef_maintenance':
      return ['direction', 'chef_maintenance', 'directeur_parc', 'manager_parc', 'technicien', 'admin_it', 'staff_operationnel', 'consultation_arcade'];
    case 'directeur_parc':
      return ['directeur_parc', 'manager_parc', 'staff_operationnel'];
    case 'manager_parc':
      return ['manager_parc', 'staff_operationnel'];
    default:
      return [];
  }
}

interface Gestionnaire {
  role_code: RoleUtilisateur;
  parc_ids: string[];
  parcs_manager_principal?: string[];
}

/** Le gestionnaire peut-il créer / mettre un compte avec ce rôle, ces parcs et ce badge MGR ? */
export function peutGererCompte(
  g: Gestionnaire | null | undefined,
  role: RoleUtilisateur,
  parcs: string[],
  estManager = false
): boolean {
  if (!g || !rolesAttribuables(g.role_code).includes(role)) return false;
  if (['direction', 'admin_it', 'chef_maintenance'].includes(g.role_code)) return true;
  if (parcs.length === 0 || !parcs.every((p) => g.parc_ids.includes(p))) return false;
  if (g.role_code === 'manager_parc' && estManager) {
    return parcs.every((p) => (g.parcs_manager_principal ?? []).includes(p));
  }
  return true;
}

/**
 * « Voir comme » : même règle que la gestion des comptes — chacun ne peut
 * simuler que les rôles de son niveau et en dessous (rolesAttribuables).
 * La vue « manager principal » n'est proposée à un manager que s'il l'est lui-même.
 */
export function peutVoirComme(
  g: { role_code: RoleUtilisateur; parcs_manager_principal?: string[]; profil_technicien?: string | null } | null | undefined,
  role: RoleUtilisateur,
  principal = false
): boolean {
  if (!g || !rolesSimulables(g).includes(role)) return false;
  return !(principal && g.role_code === 'manager_parc' && (g.parcs_manager_principal?.length ?? 0) === 0);
}

/**
 * Tout ce qui se passe dans un parc (commandes, tickets à valider…), en
 * lecture : directeurs de parc et managers (principaux ou non) sur leurs parcs.
 * Même règle en base : voit_tout_le_parc. Les actions restent à part
 * (peutValiderTicket, peut_intervenir, gestionnaire des commandes).
 */
export function voitToutLeParc(
  u: { role_code: string; parc_ids: string[]; parcs_manager_principal?: string[] } | null | undefined,
  parcId?: string | null
): boolean {
  if (!u) return false;
  const parcs = u.role_code === 'directeur_parc' || u.role_code === 'manager_parc' ? u.parc_ids : [];
  return parcId ? parcs.includes(parcId) : parcs.length > 0;
}

/**
 * Valider, refuser ou supprimer un ticket (même règle qu'en base : peut_valider_ticket) :
 * chef d'équipe, direction, admin IT partout ; directeur de parc sur ses parcs ;
 * manager principal sur les parcs où il a le badge MGR.
 */
export function peutValiderTicket(
  u: { role_code: string; parc_ids: string[]; parcs_manager_principal?: string[] } | null | undefined,
  parcId: string | null | undefined
): boolean {
  if (!u) return false;
  if (['direction', 'chef_maintenance', 'admin_it'].includes(u.role_code)) return true;
  if (!parcId) return false;
  // Directeur de parc sur ses parcs, manager principal là où il a le badge MGR : même règle qu'en base
  if (u.role_code === 'directeur_parc') return u.parc_ids.includes(parcId);
  if (u.role_code === 'manager_parc') return (u.parcs_manager_principal ?? []).includes(parcId);
  return false;
}

/**
 * Modifier le descriptif d'un ticket : direction, chef de maintenance, directeur de parc
 * (ses parcs) et manager principal (parcs où il a le badge MGR). Même règle en base :
 * peut_modifier_descriptif_ticket.
 */
export function peutModifierDescriptif(
  u: { role_code: string; parc_ids: string[]; parcs_manager_principal?: string[] } | null | undefined,
  parcId: string | null | undefined
): boolean {
  if (!u) return false;
  if (u.role_code === 'admin_it') return false;
  return peutValiderTicket(u, parcId);
}

/**
 * Modifier la gravité ou le statut d'un ticket (même règle qu'en base :
 * changer_priorite_incident / changer_statut_ticket) : chef d'équipe,
 * direction et admin IT partout ; directeur de parc sur ses parcs. Ni les
 * managers, ni les techniciens, ni le staff.
 */
export function peutModifierTicket(
  u: { role_code: string; parc_ids: string[] } | null | undefined,
  parcId: string | null | undefined
): boolean {
  if (!u) return false;
  if (['direction', 'chef_maintenance', 'admin_it'].includes(u.role_code)) return true;
  if (u.role_code === 'directeur_parc') return !!parcId && u.parc_ids.includes(parcId);
  return false;
}

/**
 * Demandes prestataires : accès complet (ROLES_DEMANDES_PRESTA, dont tous les
 * managers de parc) ; lecture seule pour les techniciens Nikito et les comptes
 * à qui elle a été accordée.
 */
export function voitDemandesPrestataires(
  u: (UtilisateurAcces & { lecture_demandes_prestataires?: boolean; profil_technicien?: string | null }) | null | undefined
): boolean {
  return (
    aAcces(u, ROLES_DEMANDES_PRESTA) ||
    !!u?.lecture_demandes_prestataires ||
    (u?.role_code === 'technicien' && u.profil_technicien === 'nikito')
  );
}

/**
 * Vues « Voir comme » possibles : celles de son niveau et en dessous
 * (rolesAttribuables), plus « Arcade consultation » pour les techniciens Arcade.
 */
export function rolesSimulables(
  u: { role_code: RoleUtilisateur; profil_technicien?: string | null } | null | undefined
): RoleUtilisateur[] {
  if (!u) return [];
  const roles = rolesAttribuables(u.role_code);
  return estTechnicienArcade(u) ? [...roles, 'consultation_arcade'] : roles;
}

/** Technicien Karting : n'a accès qu'à ce qui concerne le karting */
export function estTechnicienKarting(u: { role_code: string; profil_technicien?: string | null } | null | undefined): boolean {
  return u?.role_code === 'technicien' && u.profil_technicien === 'karting';
}

/**
 * Pages ouvertes au technicien Karting (tickets, rapports, équipements, stock
 * et commandes — tous limités au karting en base —, profil, aide). Pas de
 * plans, manuels, contrôles, bons, fournisseurs.
 */
const CHEMINS_TECHNICIEN_KARTING = [
  '/gmao/operations',
  '/gmao/rapports',
  '/gmao/equipements',
  '/gmao/stock',
  '/gmao/catalogue-karting',
  '/gmao/analyses',
  '/gmao/commander',
  '/gmao/profil',
  '/gmao/aide',
  '/gmao/formation',
  '/gmao/select-parc',
  '/tech/operations',
  '/tech/rapports',
  '/tech/stock',
];
export function cheminOuvertTechnicienKarting(chemin: string): boolean {
  const c = chemin.replace(/\/+$/, '');
  return c === '/gmao' || c === '/tech' || CHEMINS_TECHNICIEN_KARTING.some((p) => c === p || c.startsWith(`${p}/`));
}

/**
 * Procédures de parc (ex. évacuation Airspace SGB) : tout le monde les lit ;
 * techniciens, staff et consultation arcade en lecture seule (cf RLS procedure_modifiable).
 */
export function peutRemplirProcedures(u: { role_code: string } | null | undefined): boolean {
  return !!u && !['technicien', 'staff_operationnel', 'consultation_arcade'].includes(u.role_code);
}
