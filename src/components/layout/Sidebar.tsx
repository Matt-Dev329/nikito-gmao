import { ROLES_BLESSES } from '@/lib/blesses';
import { ROLES_FERMETURES } from '@/lib/fermetures';
import { useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { cn } from '@/lib/utils';
import { Logo } from '@/components/ui/Logo';
import { getNavIcon, IconToggleSidebar, IconDeconnexion, IconAide } from './NavIcons';
import { ViewAsSelector } from './ViewAsSelector';
import { NotificationBell } from './NotificationBell';
import { BoutonActualiser } from '@/components/ui/BoutonActualiser';
import { useFormation } from '@/hooks/useFormation';
import { useSidebarBadges } from '@/hooks/queries/useSidebarBadges';
import { useTour } from '@/components/tour/useTour';
import { useAuth } from '@/hooks/useAuth';
import { useTechnicienKartingEffectif, useViewAs } from '@/hooks/useViewAs';
import { useParcCourant } from '@/hooks/useParcCourant';
import { useFeatureFlags } from '@/hooks/useFeatureFlags';
import { useAccesCommandes } from '@/hooks/queries/useCommandes';
import { ROLES_STOCK, ROLES_PILOTAGE, ROLES_DIRECTION_PARC, ROLES_DEMANDES_PRESTA, ROLES_ANALYSE_CAUSES, ROLES_BONS_LECTURE, ROLES_HISTORIQUES, ROLES_HISTORIQUE_COMMANDES, cheminOuvertTechnicienKarting, estManagerPrincipal, estTechnicienArcade, rolesAttribuables, voitAnalysePannes, voitAnalysesPrestataires, voitStats, voitTableauDeBord, voitVehicules } from '@/lib/acces';
import type { RoleUtilisateur } from '@/types/database';

const TOUR_KEYS: Record<string, string> = {
  'Tableau de bord': 'tableau-de-bord',
  'Mon parc': 'mon-parc',
  'Opérations': 'operations',
  'Équipements': 'equipements',
  'Récurrences': 'recurrences',
  '5 Pourquoi': 'cinq-pourquoi',
  'Stock': 'stock',
  'Commander': 'commander',
  'Préventif': 'preventif',
  'Certifications': 'certifications',
  'Plaintes clients': 'plaintes',
  'Contrôles': 'controles',
  'Contrôle d\'ouverture': 'controle-ouverture',
  'Contrôle hebdo': 'controle-hebdo',
  'Contrôle hebdo technique': 'controle-hebdo',
  'Contrôle mensuel': 'controle-mensuel',
  'Parcs': 'parcs',
  'Utilisateurs': 'utilisateurs',
  'Bibliothèque points': 'bibliotheque',
  'Fournisseurs': 'fournisseurs',
};

interface Badge {
  count: number;
  tone: 'red' | 'amber';
}

interface NavItem {
  to: string;
  label: string;
  featureCode?: string;
  badgeKey?: 'recurrences' | 'cinqPourquoi' | 'operations' | 'invitationsPending' | 'controlesManquants' | 'notificationsIA' | 'interventionsEnCours' | 'plaintesAQualifier' | 'commandesATraiter';
  badgeTone?: 'red' | 'amber';
  /** Rôles autorisés ; « manager_principal » = managers avec le badge MGR (cf lib/acces) */
  roles: string[];
  /** Visible aussi pour le gestionnaire des commandes, quel que soit son rôle. */
  gestionnaireCommandes?: boolean;
  /** Visibilité pilotée par le module Commandes (gestionnaire ou flag `commandes`). */
  accesCommandes?: boolean;
  /** Réservé au propriétaire du tableau de bord (Ryad), cf voitTableauDeBord */
  proprietaireSeul?: boolean;
  /** Onglet Stats : Ryad + comptes autorisés (voitStats) */
  statsSeul?: boolean;
  /** Suivi des véhicules : comptes autorisés (voitVehicules) */
  vehiculesSeul?: boolean;
  /** Analyse des pannes (arcade / maintenance / karting, un onglet par domaine autorisé) */
  analysePannes?: boolean;
  end?: boolean;
}

const sections: { titre: string; items: NavItem[] }[] = [
  {
    titre: 'Au quotidien',
    items: [
      { to: '/gmao/operations', label: 'Opérations', featureCode: 'interventions', badgeKey: 'operations', badgeTone: 'red', roles: ['direction', 'chef_maintenance', 'directeur_parc', 'technicien', 'manager_parc', 'admin_it'] },
      { to: '/gmao/mon-parc', label: 'Mon parc', roles: ['manager_parc'] },
      { to: '/gmao/commander', label: 'Commander', badgeKey: 'commandesATraiter', badgeTone: 'amber', roles: [], accesCommandes: true },
      { to: '/gmao/stock', label: 'Stock', featureCode: 'stock', roles: ROLES_STOCK, gestionnaireCommandes: true },
      { to: '/gmao/equipements', label: 'Équipements', featureCode: 'equipements', roles: ['direction', 'chef_maintenance', 'directeur_parc', 'technicien', 'manager_parc', 'admin_it'] },
      { to: '/gmao/procedures', label: 'Procédures', roles: ['direction', 'chef_maintenance', 'directeur_parc', 'technicien', 'manager_parc', 'admin_it'] },
      { to: '/gmao/blesses', label: 'Blessés', roles: ROLES_BLESSES },
      { to: '/gmao/fermetures', label: 'Fermetures d’activité', roles: ROLES_FERMETURES },
    ],
  },
  {
    titre: 'Analyses',
    items: [
      { to: '/gmao/stats', label: 'Stats', roles: ['direction', 'chef_maintenance', 'directeur_parc', 'manager_parc', 'technicien', 'admin_it'], statsSeul: true },
      { to: '/gmao/analyses', label: 'Analyse des pannes', roles: [], analysePannes: true },
      { to: '/gmao/historique-tickets', label: 'Historique des tickets', roles: ROLES_HISTORIQUES },
      { to: '/gmao/historique-commandes', label: 'Historique des commandes', roles: ROLES_HISTORIQUE_COMMANDES },
      { to: '/gmao/cinq-pourquoi', label: '5 Pourquoi', featureCode: 'cinq_pourquoi', badgeKey: 'cinqPourquoi', badgeTone: 'amber', roles: ROLES_ANALYSE_CAUSES },
      { to: '/gmao/preventif', label: 'Préventif', featureCode: 'preventif', roles: ROLES_PILOTAGE },
    ],
  },
  {
    titre: 'Documents',
    items: [
      { to: '/gmao/rapports', label: 'Rapports de réparation', roles: ['direction', 'chef_maintenance', 'directeur_parc', 'technicien', 'manager_parc', 'admin_it'] },
      { to: '/gmao/bons', label: "Bons d'intervention", roles: ROLES_BONS_LECTURE },
      { to: '/gmao/plans', label: 'Plans', roles: ['direction', 'chef_maintenance', 'directeur_parc', 'technicien', 'manager_parc', 'admin_it'] },
      { to: '/gmao/manuels', label: 'Manuels', roles: ['direction', 'chef_maintenance', 'directeur_parc', 'technicien', 'manager_parc', 'admin_it'] },
      { to: '/gmao/attestations', label: 'Attestations & docs importants', roles: ['direction', 'chef_maintenance', 'directeur_parc', 'technicien', 'manager_parc', 'admin_it'] },
      { to: '/gmao/catalogue-reparation', label: 'Catalogue de réparation', roles: ['direction', 'chef_maintenance', 'directeur_parc', 'manager_parc', 'technicien', 'admin_it'] },
      { to: '/gmao/catalogue-karting', label: 'Catalogue karting', roles: ['direction', 'chef_maintenance', 'admin_it'] },
      { to: '/gmao/formations-personnel', label: 'Formations du personnel', roles: ROLES_PILOTAGE },
      { to: '/gmao/mises-a-jour', label: 'MAJ Laser Game', roles: ROLES_PILOTAGE },
    ],
  },
  {
    titre: 'Prestataires',
    items: [
      { to: '/gmao/prestataires', label: 'Rapports prestataires', roles: ROLES_PILOTAGE },
      { to: '/gmao/analyses-prestataires', label: 'Analyses prestataires', roles: ROLES_PILOTAGE },
      { to: '/gmao/contrats', label: 'Contrats prestataires', roles: ROLES_DIRECTION_PARC },
      { to: '/gmao/demandes-prestataires', label: 'Demandes prestataires', roles: ROLES_DEMANDES_PRESTA },
    ],
  },
  {
    titre: 'Mon espace',
    items: [
      { to: '/gmao/bloc-notes', label: 'Bloc-notes', roles: ['direction', 'chef_maintenance', 'directeur_parc', 'manager_parc', 'technicien', 'admin_it'], proprietaireSeul: true },
      { to: '/gmao/projets', label: 'Projets', roles: ['direction', 'chef_maintenance', 'directeur_parc', 'manager_parc', 'technicien', 'admin_it'], proprietaireSeul: true },
      { to: '/gmao/vehicules', label: 'Véhicules', roles: ['direction', 'chef_maintenance', 'directeur_parc', 'manager_parc', 'technicien', 'admin_it'], vehiculesSeul: true },
    ],
  },
  {
    titre: 'Réglementaire',
    items: [
      { to: '/gmao/conformite', label: 'Conformité', featureCode: 'conformite', roles: ['direction', 'admin_it', 'chef_maintenance', 'directeur_parc', 'manager_parc'] },
      { to: '/gmao/controles-historique', label: 'Contrôles', featureCode: 'controles', roles: ['direction', 'chef_maintenance', 'directeur_parc', 'technicien', 'manager_parc', 'admin_it'] },
    ],
  },
  {
    titre: 'Contrôles',
    items: [
      { to: '/staff/controle-ouverture', label: 'Contrôle d\'ouverture', featureCode: 'controles', badgeKey: 'controlesManquants', badgeTone: 'red', roles: ['direction', 'chef_maintenance', 'directeur_parc', 'manager_parc', 'technicien', 'staff_operationnel', 'admin_it'] },
      { to: '/tech/controle-hebdo', label: 'Contrôle hebdo technique', featureCode: 'controles', roles: ['direction', 'chef_maintenance', 'directeur_parc', 'manager_parc', 'technicien', 'admin_it'] },
      { to: '/staff/controle-hebdo', label: 'Contrôle hebdo staff', featureCode: 'controles', roles: ['staff_operationnel', 'direction', 'chef_maintenance', 'directeur_parc', 'manager_parc', 'technicien', 'admin_it'] },
      { to: '/tech/controle-mensuel', label: 'Contrôle mensuel', featureCode: 'controles', roles: ['direction', 'chef_maintenance', 'directeur_parc', 'manager_parc', 'technicien', 'admin_it'] },
    ],
  },
  {
    titre: 'Configuration',
    items: [
      { to: '/gmao/parcs', label: 'Parcs', featureCode: 'admin_parcs', roles: ['direction', 'chef_maintenance', 'directeur_parc', 'admin_it'] },
      { to: '/gmao/utilisateurs', label: 'Utilisateurs', featureCode: 'admin_utilisateurs', badgeKey: 'invitationsPending', badgeTone: 'amber', roles: ['direction', 'chef_maintenance', 'directeur_parc', 'manager_parc', 'admin_it'] },
      { to: '/gmao/bibliotheque', label: 'Bibliothèque points', featureCode: 'bibliotheque', roles: ['direction', 'chef_maintenance', 'directeur_parc', 'admin_it'] },
      { to: '/gmao/fournisseurs', label: 'Fournisseurs', roles: ['direction', 'chef_maintenance', 'directeur_parc', 'technicien', 'admin_it'] },
      { to: '/gmao/it-admin', label: 'Administration IT', featureCode: 'admin_it', roles: ['direction', 'admin_it'] },
    ],
  },
];

interface SidebarProps {
  user: { initiales: string; nom: string; role: string; couleurAvatar?: string };
  roleAffiche: string;
  roleCode: RoleUtilisateur;
  realRoleCode?: RoleUtilisateur;
  compact?: boolean;
  onNavClick?: () => void;
  onToggle?: () => void;
  onSignOut?: () => void;
}

function resolveBadge(
  item: NavItem,
  badges: Record<NonNullable<NavItem['badgeKey']>, number> | undefined
): Badge | undefined {
  if (!item.badgeKey || !badges) return undefined;
  const count = badges[item.badgeKey] ?? 0;
  if (count === 0) return undefined;
  return { count, tone: item.badgeTone ?? 'amber' };
}

export function Sidebar({ user, roleAffiche, roleCode, realRoleCode, compact = false, onNavClick, onToggle, onSignOut }: SidebarProps) {
  // Rubriques repliables : seule « Au quotidien » est ouverte par défaut ; la rubrique
  // de la page en cours s'ouvre toute seule. Choix mémorisé sur l'appareil.
  const location = useLocation();
  const [rubriques, setRubriques] = useState<Record<string, boolean>>(() => {
    try {
      return JSON.parse(localStorage.getItem('menu_rubriques') ?? '{}') as Record<string, boolean>;
    } catch {
      return {};
    }
  });
  const basculerRubrique = (titre: string, ouverte: boolean) =>
    setRubriques((r) => {
      const n = { ...r, [titre]: !ouverte };
      try {
        localStorage.setItem('menu_rubriques', JSON.stringify(n));
      } catch {
        /* stockage indisponible : tant pis, l'état reste en mémoire */
      }
      return n;
    });
  const { data: badges } = useSidebarBadges();
  const { hasAccess } = useFeatureFlags();
  const { peutCommander, estGestionnaire, peutGererCatalogue } = useAccesCommandes();
  const formationActive = useFormation((s) => s.active);
  const startTour = useTour((s) => s.start);
  const roleReel = realRoleCode ?? roleCode;
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const { utilisateur } = useAuth();
  const showViewAs = rolesAttribuables(roleReel).length > 0 || estTechnicienArcade(utilisateur);
  const karting = useTechnicienKartingEffectif(utilisateur);
  const vuePrincipal = useViewAs((s) => s.principal);
  const parcChoisi = useParcCourant((s) => s.parc);
  const vueTousParcs = useParcCourant((s) => s.tous);
  const parcCourant = parcChoisi ?? (vueTousParcs ? { code: 'TOUS', nom: 'Tous les parcs' } : null);
  const navigate = useNavigate();
  const isAdminRole = roleCode === 'direction' || roleCode === 'chef_maintenance' || roleCode === 'directeur_parc' || roleCode === 'admin_it';
  const isMultiParc = isAdminRole || (utilisateur?.parc_ids?.length ?? 0) > 1;

  return (
    <div className={cn('h-full flex flex-col', compact ? 'p-2 gap-0.5' : 'p-5 px-3.5 gap-1.5')}>
      <div className={cn('flex items-center flex-shrink-0', compact ? 'justify-center py-3 px-0' : 'px-2.5 pt-2 pb-4')}>
        {compact ? (
          <Logo size="sm" withText={false} />
        ) : (
          <Logo anime subtitle={`by Nikito · ${roleAffiche}`} />
        )}
      </div>

      {parcCourant && (
        compact ? (
          <div className="flex justify-center flex-shrink-0 mb-1" title={parcCourant.nom}>
            {isMultiParc ? (
              <button
                onClick={() => { onNavClick?.(); navigate('/gmao/select-parc'); }}
                className="w-[38px] h-[38px] rounded-lg bg-nikito-cyan/12 text-nikito-cyan flex items-center justify-center text-[11px] font-bold font-mono hover:bg-nikito-cyan/20 transition-colors border border-nikito-cyan/20"
              >
                {parcCourant.code}
              </button>
            ) : (
              <div className="w-[38px] h-[38px] rounded-lg bg-white/[0.04] text-dim flex items-center justify-center text-[11px] font-bold font-mono">
                {parcCourant.code}
              </div>
            )}
          </div>
        ) : (
          <div className="flex-shrink-0 px-1 mb-1">
            {isMultiParc ? (
              <button
                onClick={() => { onNavClick?.(); navigate('/gmao/select-parc'); }}
                className="w-full flex items-center gap-2 rounded-lg bg-nikito-cyan/[0.08] hover:bg-nikito-cyan/[0.14] border border-nikito-cyan/[0.18] px-3 py-2 transition-colors group"
              >
                <svg className="w-4 h-4 text-nikito-cyan flex-shrink-0" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <rect x="2" y="3" width="16" height="14" rx="2" />
                  <path d="M7 3v14M2 10h16" />
                </svg>
                <span className="text-[12px] text-nikito-cyan font-medium truncate">{parcCourant.nom}</span>
                <svg className="w-3.5 h-3.5 text-dim ml-auto flex-shrink-0 group-hover:text-nikito-cyan transition-colors" viewBox="0 0 20 20" fill="currentColor">
                  <path fillRule="evenodd" d="M5.23 7.21a.75.75 0 011.06.02L10 11.168l3.71-3.938a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z" clipRule="evenodd" />
                </svg>
              </button>
            ) : (
              <div className="flex items-center gap-2 px-3 py-2">
                <svg className="w-4 h-4 text-dim flex-shrink-0" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <rect x="2" y="3" width="16" height="14" rx="2" />
                  <path d="M7 3v14M2 10h16" />
                </svg>
                <span className="text-[12px] text-dim truncate">{parcCourant.nom}</span>
              </div>
            )}
          </div>
        )
      )}

      <div className={cn('flex items-center gap-1 flex-shrink-0', compact ? 'justify-center' : 'px-1')}>
        <NotificationBell compact={compact} onNavClick={onNavClick} />
        <BoutonActualiser className="w-8 h-8 text-[16px]" />
        {/* Mode formation : pour tout le monde (bac à sable séparé des vraies données) */}
        <NavLink
          to="/gmao/formation"
          onClick={onNavClick}
          title="Formation"
          className={({ isActive }) =>
            cn(
              'group relative flex items-center justify-center rounded-lg transition-colors w-[40px] min-h-[40px] flex-shrink-0',
              isActive
                ? 'bg-[#7C3AED]/15 text-[#A78BFA]'
                : formationActive
                  ? 'text-[#A78BFA] hover:text-text hover:bg-[#7C3AED]/10'
                  : 'text-dim hover:text-text hover:bg-white/[0.05]'
            )
          }
        >
          <GraduationCapIcon className="w-[18px] h-[18px] flex-shrink-0" />
          {compact && (
            <span className="pointer-events-none absolute left-full ml-2 px-2.5 py-1.5 rounded-lg bg-bg-card text-text text-xs whitespace-nowrap opacity-0 group-hover:opacity-100 transition-opacity z-50 shadow-lg border border-white/[0.08]">
              Formation
            </span>
          )}
        </NavLink>
      </div>

      <div className="flex-1 overflow-y-auto min-h-0">
        {sections.map((section) => {
          const itemsVisibles = section.items.filter((it) =>
            (!karting || cheminOuvertTechnicienKarting(it.to)) &&
            (it.accesCommandes
              ? peutCommander || peutGererCatalogue
              : it.roles.includes(roleCode) ||
                (roleCode === 'manager_parc' && it.roles.includes('manager_principal') && (vuePrincipal || estManagerPrincipal(utilisateur))) ||
                (!!it.gestionnaireCommandes && estGestionnaire) ||
                (it.to === '/gmao/demandes-prestataires' && !!utilisateur?.lecture_demandes_prestataires) ||
                (it.to === '/gmao/analyses-prestataires' && voitAnalysesPrestataires(utilisateur)) ||
                (!!it.analysePannes && voitAnalysePannes(utilisateur)) ||
                (it.to === '/gmao/catalogue-karting' && karting)) &&
            (!it.featureCode || hasAccess(it.featureCode) || (!!it.gestionnaireCommandes && estGestionnaire)) &&
            (!it.proprietaireSeul || voitTableauDeBord(utilisateur)) &&
            (!it.statsSeul || voitStats(utilisateur)) &&
            (!it.vehiculesSeul || voitVehicules(utilisateur))
          );
          if (itemsVisibles.length === 0) return null;
          const pageIci = itemsVisibles.some((it) => location.pathname === it.to || location.pathname.startsWith(`${it.to}/`));
          const ouverte = compact || pageIci || (rubriques[section.titre] ?? section.titre === 'Au quotidien');
          const alerteCachee = !ouverte && itemsVisibles.some((it) => (resolveBadge(it, badges)?.count ?? 0) > 0);
          const affiches = ouverte ? itemsVisibles : [];
          return (
            <div key={section.titre} className="contents">
              {compact ? (
                <div className="h-px bg-white/[0.06] my-2 mx-2" />
              ) : (
                <button
                  type="button"
                  onClick={() => !pageIci && basculerRubrique(section.titre, ouverte)}
                  className="w-full flex items-center gap-2 text-[10px] text-faint uppercase tracking-[1.4px] px-2.5 pt-3 pb-1.5 hover:text-dim"
                >
                  <span className="flex-1 text-left">{section.titre}</span>
                  {alerteCachee && <span className="w-1.5 h-1.5 rounded-full bg-red" />}
                  {!ouverte && <span className="normal-case tracking-normal">{itemsVisibles.length}</span>}
                  <span className={cn('transition-transform', ouverte ? 'rotate-90' : '')}>›</span>
                </button>
              )}
              {affiches.map((item) => {
                const Icon = getNavIcon(item.label);
                const badge = resolveBadge(item, badges);
                const tourKey = TOUR_KEYS[item.label];
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.end}
                    onClick={onNavClick}
                    title={compact ? item.label : undefined}
                    {...(tourKey ? { 'data-tour': tourKey } : {})}
                    className={({ isActive }) =>
                      cn(
                        'group relative flex items-center rounded-lg transition-colors min-h-[44px]',
                        compact ? 'justify-center px-0' : 'gap-2.5 px-3 py-2.5',
                        isActive
                          ? 'bg-white/[0.07] shadow-[inset_3px_0_0_#F25F9B] text-text font-semibold'
                          : 'text-dim hover:text-text hover:bg-white/[0.045]'
                      )
                    }
                  >
                    {({ isActive }) => (
                      <>
                        <Icon className={cn('w-[18px] h-[18px] flex-shrink-0', isActive ? 'text-nikito-pink' : '')} />
                        {!compact && (
                          <>
                            <span className="text-[13px]">{item.label}</span>
                            {badge && (
                              <span
                                className={cn(
                                  'ml-auto text-[10px] font-bold px-1.5 py-0.5 rounded-md text-bg-app',
                                  badge.tone === 'red' ? 'bg-red' : 'bg-amber'
                                )}
                              >
                                {badge.count}
                              </span>
                            )}
                          </>
                        )}
                        {compact && badge && (
                          <span
                            className={cn(
                              'absolute top-1.5 right-1.5 w-2 h-2 rounded-full',
                              badge.tone === 'red' ? 'bg-red' : 'bg-amber'
                            )}
                          />
                        )}
                        {compact && (
                          <span className="pointer-events-none absolute left-full ml-2 px-2.5 py-1.5 rounded-lg bg-bg-card text-text text-xs whitespace-nowrap opacity-0 group-hover:opacity-100 transition-opacity z-50 shadow-lg border border-white/[0.08]">
                            {item.label}
                            {badge && (
                              <span className={cn('ml-1.5 text-[10px] font-semibold px-1 py-0.5 rounded text-bg-app', badge.tone === 'red' ? 'bg-red' : 'bg-amber')}>
                                {badge.count}
                              </span>
                            )}
                          </span>
                        )}
                      </>
                    )}
                  </NavLink>
                );
              })}
            </div>
          );
        })}
      </div>

      {onToggle && (
        <div className={cn('flex-shrink-0', compact ? 'px-2' : 'px-2.5')}>
          <button
            onClick={onToggle}
            className={cn(
              'hidden md:flex items-center gap-2.5 rounded-lg text-dim hover:text-text hover:bg-white/[0.05] transition-colors min-h-[40px] w-full',
              compact ? 'justify-center px-0' : 'px-3'
            )}
            title={compact ? 'Etendre la sidebar' : 'Reduire la sidebar'}
          >
            <IconToggleSidebar className={cn('w-[18px] h-[18px] flex-shrink-0 transition-transform', compact && 'rotate-180')} />
            {!compact && <span className="text-[12px]">Reduire</span>}
          </button>
        </div>
      )}

      <div className={cn('border-t border-white/[0.06] flex-shrink-0 relative', compact ? 'pt-3 pb-2' : 'pt-3.5 px-2.5')}>
        <button
          onClick={() => setUserMenuOpen((o) => !o)}
          title={compact ? `${user.nom} · ${user.role}` : undefined}
          className={cn(
            'group relative flex items-center rounded-lg transition-colors min-h-[44px] w-full',
            compact ? 'justify-center px-0' : 'gap-2.5 px-1',
            userMenuOpen ? 'bg-white/[0.06]' : 'hover:bg-white/[0.04]'
          )}
        >
          <div
            className="w-[34px] h-[34px] rounded-full flex items-center justify-center font-semibold text-xs flex-shrink-0"
            style={{ background: user.couleurAvatar ?? '#45D7F5', color: '#10131A' }}
          >
            {user.initiales}
          </div>
          {!compact && (
            <div className="text-xs min-w-0 flex-1 text-left">
              <div className="font-medium truncate">{user.nom}</div>
              <div className="text-dim text-[11px] truncate">{user.role}</div>
            </div>
          )}
          {!compact && (
            <svg
              className={cn(
                'w-4 h-4 text-dim transition-transform ml-auto flex-shrink-0',
                userMenuOpen && 'rotate-180'
              )}
              viewBox="0 0 20 20"
              fill="currentColor"
            >
              <path fillRule="evenodd" d="M5.23 7.21a.75.75 0 011.06.02L10 11.168l3.71-3.938a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z" clipRule="evenodd" />
            </svg>
          )}
          {compact && (
            <span className="pointer-events-none absolute left-full ml-2 px-2.5 py-1.5 rounded-lg bg-bg-card text-text text-xs whitespace-nowrap opacity-0 group-hover:opacity-100 transition-opacity z-50 shadow-lg border border-white/[0.08]">
              {user.nom}
            </span>
          )}
        </button>

        {userMenuOpen && (
          <div className="absolute bottom-full left-0 right-0 mb-1 bg-bg-card border border-white/[0.1] rounded-lg shadow-2xl z-50 py-2 px-1.5">
            {showViewAs && (
              <div className="px-1.5 mb-1">
                <ViewAsSelector />
              </div>
            )}

            <NavLink
              to="/gmao/profil"
              onClick={() => { setUserMenuOpen(false); onNavClick?.(); }}
              data-tour="profil"
              className={({ isActive }) =>
                cn(
                  'flex items-center rounded-lg transition-colors min-h-[38px] w-full gap-2.5 px-3',
                  isActive
                    ? 'bg-gradient-active border-l-2 border-nikito-pink text-text font-medium'
                    : 'text-dim hover:text-text hover:bg-white/[0.04]'
                )
              }
            >
              <svg className="w-[18px] h-[18px] flex-shrink-0" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5">
                <circle cx="10" cy="7" r="3.5" />
                <path d="M3 17.5c0-3 3.13-5.5 7-5.5s7 2.5 7 5.5" strokeLinecap="round" />
              </svg>
              <span className="text-[12px]">Mon profil</span>
            </NavLink>

            <NavLink
              to="/gmao/aide"
              onClick={() => { setUserMenuOpen(false); onNavClick?.(); }}
              data-tour="aide"
              className={({ isActive }) =>
                cn(
                  'flex items-center rounded-lg transition-colors min-h-[38px] w-full gap-2.5 px-3',
                  isActive
                    ? 'bg-gradient-active border-l-2 border-nikito-pink text-text font-medium'
                    : 'text-dim hover:text-text hover:bg-white/[0.04]'
                )
              }
            >
              <IconAide className="w-[18px] h-[18px] flex-shrink-0" />
              <span className="text-[12px]">Aide</span>
            </NavLink>

            <button
              onClick={() => { setUserMenuOpen(false); startTour(); }}
              className="flex items-center rounded-lg text-dim hover:text-nikito-cyan hover:bg-nikito-cyan/8 transition-colors min-h-[38px] w-full gap-2.5 px-3"
            >
              <GraduationCapTourIcon className="w-[18px] h-[18px] flex-shrink-0" />
              <span className="text-[12px]">Visite guidee</span>
            </button>

            {onSignOut && (
              <>
                <div className="h-px bg-white/[0.06] mx-2 my-1" />
                <button
                  onClick={() => { setUserMenuOpen(false); onSignOut(); }}
                  className="flex items-center rounded-lg text-dim hover:text-red hover:bg-red/10 transition-colors min-h-[38px] w-full gap-2.5 px-3"
                >
                  <IconDeconnexion className="w-[18px] h-[18px] flex-shrink-0" />
                  <span className="text-[12px]">Se deconnecter</span>
                </button>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function GraduationCapIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg">
      <path d="M10 2L1 7l9 5 9-5-9-5Z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round"/>
      <path d="M15 9.5v5c0 1.5-2.5 3-5 3s-5-1.5-5-3v-5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
      <path d="M18 7v6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
    </svg>
  );
}

function GraduationCapTourIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg">
      <path d="M10 2L1 7l9 5 9-5-9-5Z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round"/>
      <path d="M15 9.5v5c0 1.5-2.5 3-5 3s-5-1.5-5-3v-5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
      <path d="M18 7v6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
    </svg>
  );
}
