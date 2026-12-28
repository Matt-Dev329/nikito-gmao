import { ROLES_BLESSES } from '@/lib/blesses';
import { ROLES_FERMETURES } from '@/lib/fermetures';
import { useEffect, useRef, useState, useCallback } from 'react';
import { actualiserApplication } from '@/lib/miseAJour';
import { useNavigate, useLocation } from 'react-router-dom';
import { cn } from '@/lib/utils';
import { getNavIcon } from './NavIcons';
import type { RoleUtilisateur } from '@/types/database';
import { useAccesCommandes } from '@/hooks/queries/useCommandes';
import { ROLES_STOCK, ROLES_PILOTAGE, ROLES_DIRECTION_PARC, ROLES_DEMANDES_PRESTA, ROLES_ANALYSE_CAUSES, ROLES_BONS_LECTURE, ROLES_HISTORIQUES, ROLES_HISTORIQUE_COMMANDES, cheminOuvertTechnicienKarting, estManagerPrincipal, rolesSimulables, voitAnalysePannes, voitAnalysesPrestataires, voitStats, voitTableauDeBord, voitVehicules } from '@/lib/acces';
import { useAuth } from '@/hooks/useAuth';
import { useFeatureFlags } from '@/hooks/useFeatureFlags';
import { ViewAsSelector } from './ViewAsSelector';
import { useTechnicienKartingEffectif, useViewAs } from '@/hooks/useViewAs';

interface MobileMoreDrawerProps {
  open: boolean;
  onClose: () => void;
  roleCode: RoleUtilisateur;
  onSignOut: () => void;
}

interface DrawerItem {
  to: string;
  label: string;
  iconLabel: string;
  /** Rôles autorisés ; « manager_principal » = managers avec le badge MGR (cf lib/acces) */
  roles: string[];
  gestionnaireCommandes?: boolean;
  accesCommandes?: boolean;
  /** Réservé au propriétaire du tableau de bord (Ryad), cf voitTableauDeBord */
  proprietaireSeul?: boolean;
  statsSeul?: boolean;
  vehiculesSeul?: boolean;
  analysePannes?: boolean;
}

const pilotageItems: DrawerItem[] = [
  { to: '/gmao/stats', label: 'Stats', iconLabel: 'Tableau de bord', roles: ['direction', 'chef_maintenance', 'directeur_parc', 'manager_parc', 'technicien', 'admin_it'], statsSeul: true },
  { to: '/gmao/analyses', label: 'Analyse des pannes', iconLabel: 'Analyse des pannes', roles: [], analysePannes: true },
  { to: '/gmao/procedures', label: 'Procédures', iconLabel: 'Procédures', roles: ['direction', 'chef_maintenance', 'directeur_parc', 'technicien', 'manager_parc', 'admin_it'] },
  { to: '/gmao/catalogue-reparation', label: 'Catalogue de réparation', iconLabel: 'Manuels', roles: ['direction', 'chef_maintenance', 'directeur_parc', 'manager_parc', 'technicien', 'admin_it'] },
  { to: '/gmao/mon-parc', label: 'Mon parc', iconLabel: 'Mon parc', roles: ['manager_parc'] },
  { to: '/gmao/historique-tickets', label: 'Historique des tickets', iconLabel: 'Historique des tickets', roles: ROLES_HISTORIQUES },
  { to: '/gmao/historique-commandes', label: 'Historique des commandes', iconLabel: 'Historique des commandes', roles: ROLES_HISTORIQUE_COMMANDES },
  { to: '/gmao/controles', label: 'Contrôles', iconLabel: 'Contrôles', roles: ['direction', 'chef_maintenance', 'directeur_parc', 'technicien', 'manager_parc', 'admin_it'] },
  { to: '/gmao/rapports', label: 'Rapports de réparation', iconLabel: 'Rapports de réparation', roles: ['direction', 'chef_maintenance', 'directeur_parc', 'technicien', 'manager_parc', 'admin_it'] },
  { to: '/gmao/bons', label: "Bons d'intervention", iconLabel: "Bons d'intervention", roles: ROLES_BONS_LECTURE },
  { to: '/gmao/plans', label: 'Plans', iconLabel: 'Plans', roles: ['direction', 'chef_maintenance', 'directeur_parc', 'technicien', 'manager_parc', 'admin_it'] },
  { to: '/gmao/manuels', label: 'Manuels', iconLabel: 'Manuels', roles: ['direction', 'chef_maintenance', 'directeur_parc', 'technicien', 'manager_parc', 'admin_it'] },
  { to: '/gmao/attestations', label: 'Attestations & docs importants', iconLabel: 'Attestations', roles: ['direction', 'chef_maintenance', 'directeur_parc', 'technicien', 'manager_parc', 'admin_it'] },
  { to: '/gmao/prestataires', label: 'Rapports prestataires', iconLabel: 'Rapports prestataires', roles: ROLES_PILOTAGE },
  { to: '/gmao/analyses-prestataires', label: 'Analyses prestataires', iconLabel: 'Analyses prestataires', roles: ROLES_PILOTAGE },
  { to: '/gmao/contrats', label: 'Contrats prestataires', iconLabel: 'Contrats prestataires', roles: ROLES_DIRECTION_PARC },
  { to: '/gmao/demandes-prestataires', label: 'Demandes prestataires', iconLabel: 'Demandes prestataires', roles: ROLES_DEMANDES_PRESTA },
  { to: '/gmao/formations-personnel', label: 'Formations du personnel', iconLabel: 'Formations du personnel', roles: ROLES_PILOTAGE },
  { to: '/gmao/equipements', label: 'Equipements', iconLabel: 'Équipements', roles: ['direction', 'chef_maintenance', 'directeur_parc', 'technicien', 'manager_parc', 'admin_it'] },
  { to: '/gmao/cinq-pourquoi', label: '5 Pourquoi', iconLabel: '5 Pourquoi', roles: ROLES_ANALYSE_CAUSES },
  { to: '/gmao/stock', label: 'Stock', iconLabel: 'Stock', roles: ROLES_STOCK, gestionnaireCommandes: true },
  { to: '/gmao/catalogue-karting', label: 'Catalogue karting', iconLabel: 'Stock', roles: ['direction', 'chef_maintenance', 'admin_it'] },
  { to: '/gmao/commander', label: 'Commander', iconLabel: 'Commander', roles: [], accesCommandes: true },
  { to: '/gmao/preventif', label: 'Preventif', iconLabel: 'Préventif', roles: ROLES_PILOTAGE },
  { to: '/gmao/mises-a-jour', label: 'MAJ Laser Game', iconLabel: 'Préventif', roles: ROLES_PILOTAGE },
  { to: '/gmao/blesses', label: 'Blessés', iconLabel: 'Préventif', roles: ROLES_BLESSES },
  { to: '/gmao/fermetures', label: 'Fermetures d’activité', iconLabel: 'Opérations', roles: ROLES_FERMETURES },
  { to: '/gmao/conformite', label: 'Conformite', iconLabel: 'Conformité', roles: ['direction', 'admin_it', 'chef_maintenance', 'directeur_parc', 'manager_parc'] },
  { to: '/gmao/controles-historique', label: 'Historique contrôles', iconLabel: 'Contrôles', roles: ['direction', 'chef_maintenance', 'directeur_parc', 'technicien', 'manager_parc', 'admin_it'] },
];

const espaceItems: DrawerItem[] = [
  { to: '/gmao/bloc-notes', label: 'Bloc-notes', iconLabel: 'Bloc-notes', roles: ['direction', 'chef_maintenance', 'directeur_parc', 'manager_parc', 'technicien', 'admin_it'], proprietaireSeul: true },
  { to: '/gmao/projets', label: 'Projets', iconLabel: 'Projets', roles: ['direction', 'chef_maintenance', 'directeur_parc', 'manager_parc', 'technicien', 'admin_it'], proprietaireSeul: true },
  { to: '/gmao/vehicules', label: 'Véhicules', iconLabel: 'Véhicules', roles: ['direction', 'chef_maintenance', 'directeur_parc', 'manager_parc', 'technicien', 'admin_it'], vehiculesSeul: true },
];

const configItems: DrawerItem[] = [
  { to: '/gmao/parcs', label: 'Parcs', iconLabel: 'Parcs', roles: ['direction', 'chef_maintenance', 'directeur_parc', 'admin_it'] },
  { to: '/gmao/utilisateurs', label: 'Utilisateurs', iconLabel: 'Utilisateurs', roles: ['direction', 'chef_maintenance', 'directeur_parc', 'manager_parc', 'admin_it'] },
  { to: '/gmao/bibliotheque', label: 'Bibliotheque points', iconLabel: 'Bibliothèque points', roles: ['direction', 'chef_maintenance', 'directeur_parc', 'admin_it'] },
  { to: '/gmao/fournisseurs', label: 'Fournisseurs', iconLabel: 'Fournisseurs', roles: ['direction', 'chef_maintenance', 'directeur_parc', 'technicien', 'admin_it'] },
  { to: '/gmao/it-admin', label: 'Administration IT', iconLabel: 'Administration IT', roles: ['direction', 'admin_it'] },
];

const accountItems: DrawerItem[] = [
  { to: '/gmao/profil', label: 'Profil', iconLabel: 'Utilisateurs', roles: ['direction', 'chef_maintenance', 'directeur_parc', 'manager_parc', 'technicien', 'staff_operationnel', 'admin_it'] },
  { to: '/gmao/aide', label: 'Aide', iconLabel: 'Aide', roles: ['direction', 'chef_maintenance', 'directeur_parc', 'manager_parc', 'technicien', 'staff_operationnel', 'admin_it'] },
  { to: '/gmao/formation', label: 'Mode formation', iconLabel: 'Aide', roles: ['direction', 'chef_maintenance', 'directeur_parc', 'manager_parc', 'technicien', 'staff_operationnel', 'admin_it'] },
];

export function MobileMoreDrawer({ open, onClose, roleCode, onSignOut }: MobileMoreDrawerProps) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { peutCommander, estGestionnaire, peutGererCatalogue } = useAccesCommandes();
  const { utilisateur } = useAuth();
  const vuePrincipal = useViewAs((s) => s.principal);
  const karting = useTechnicienKartingEffectif(utilisateur);
  const { hasAccess } = useFeatureFlags();
  const sheetRef = useRef<HTMLDivElement>(null);
  const [dragY, setDragY] = useState(0);
  const [dragging, setDragging] = useState(false);
  const startY = useRef(0);

  const handleNav = (to: string) => {
    onClose();
    navigate(to);
  };

  const onTouchStart = useCallback((e: React.TouchEvent) => {
    startY.current = e.touches[0].clientY;
    setDragging(true);
  }, []);

  const onTouchMove = useCallback((e: React.TouchEvent) => {
    if (!dragging) return;
    const dy = e.touches[0].clientY - startY.current;
    if (dy > 0) setDragY(dy);
  }, [dragging]);

  const onTouchEnd = useCallback(() => {
    setDragging(false);
    if (dragY > 100) {
      onClose();
    }
    setDragY(0);
  }, [dragY, onClose]);

  useEffect(() => {
    if (!open) {
      setDragY(0);
      setDragging(false);
    }
  }, [open]);

  useEffect(() => {
    if (open) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [open]);

  const filterByRole = (items: DrawerItem[]) =>
    items.filter(
      (it) =>
        (!karting || cheminOuvertTechnicienKarting(it.to)) &&
        (it.to !== '/gmao/cinq-pourquoi' || hasAccess('cinq_pourquoi')) &&
        (it.accesCommandes
          ? peutCommander || peutGererCatalogue
          : it.roles.includes(roleCode) ||
            (roleCode === 'manager_parc' && it.roles.includes('manager_principal') && (vuePrincipal || estManagerPrincipal(utilisateur))) ||
            (!!it.gestionnaireCommandes && estGestionnaire) ||
            (it.to === '/gmao/demandes-prestataires' && !!utilisateur?.lecture_demandes_prestataires) ||
            (it.to === '/gmao/analyses-prestataires' && voitAnalysesPrestataires(utilisateur)) ||
            (!!it.analysePannes && voitAnalysePannes(utilisateur)) ||
            (it.to === '/gmao/catalogue-karting' && karting)) &&
        (!it.proprietaireSeul || voitTableauDeBord(utilisateur)) &&
        (!it.statsSeul || voitStats(utilisateur)) &&
        (!it.vehiculesSeul || voitVehicules(utilisateur))
    );

  const visiblePilotage = filterByRole(pilotageItems);
  const visibleEspace = filterByRole(espaceItems);
  const visibleConfig = filterByRole(configItems);
  const visibleAccount = filterByRole(accountItems);

  return (
    <>
      <div
        className={cn(
          'fixed inset-0 bg-black/60 z-[110] transition-opacity duration-250',
          open ? 'opacity-100' : 'opacity-0 pointer-events-none'
        )}
        onClick={onClose}
      />

      <div
        ref={sheetRef}
        className={cn(
          'fixed left-0 right-0 bottom-0 z-[111] bg-bg-sidebar rounded-t-lg max-h-[85vh] flex flex-col transition-transform duration-300 ease-out border-t border-white/[0.08] shadow-[0_-20px_48px_rgba(0,0,0,0.32)]',
          open ? 'translate-y-0' : 'translate-y-full'
        )}
        style={{
          transform: open
            ? `translateY(${dragY}px)`
            : 'translateY(100%)',
          transition: dragging ? 'none' : undefined,
          paddingBottom: 'env(safe-area-inset-bottom, 0px)',
        }}
      >
        <div
          className="flex-shrink-0 pt-3 pb-2 flex justify-center cursor-grab"
          onTouchStart={onTouchStart}
          onTouchMove={onTouchMove}
          onTouchEnd={onTouchEnd}
        >
          <div className="w-10 h-1 rounded-full bg-white/20" />
        </div>

        <div className="flex-1 overflow-y-auto overscroll-contain px-4 pb-4">
          {visiblePilotage.length > 0 && (
            <Section title="Pilotage">
              {visiblePilotage.map((item) => (
                <DrawerRow
                  key={item.to}
                  item={item}
                  active={pathname.startsWith(item.to)}
                  onClick={() => handleNav(item.to)}
                />
              ))}
            </Section>
          )}

          {visibleEspace.length > 0 && (
            <Section title="Mon espace">
              {visibleEspace.map((item) => (
                <DrawerRow
                  key={item.to}
                  item={item}
                  active={pathname.startsWith(item.to)}
                  onClick={() => handleNav(item.to)}
                />
              ))}
            </Section>
          )}

          {visibleConfig.length > 0 && (
            <Section title="Configuration">
              {visibleConfig.map((item) => (
                <DrawerRow
                  key={item.to}
                  item={item}
                  active={pathname.startsWith(item.to)}
                  onClick={() => handleNav(item.to)}
                />
              ))}
            </Section>
          )}

          <Section title="Compte">
            {visibleAccount.map((item) => (
              <DrawerRow
                key={item.to}
                item={item}
                active={pathname === item.to}
                onClick={() => handleNav(item.to)}
              />
            ))}
            {rolesSimulables(utilisateur).length > 0 && (
              <div className="px-1">
                <ViewAsSelector inline onChoisi={onClose} />
              </div>
            )}
            <button
              onClick={() => {
                onClose();
                actualiserApplication();
              }}
              className="flex items-center gap-3 w-full px-3 min-h-[48px] rounded-lg text-nikito-cyan hover:bg-nikito-cyan/10 transition-colors"
            >
              <span className="w-5 text-center text-[18px] leading-none">⟳</span>
              <span className="text-[14px] font-medium">Actualiser l'application</span>
            </button>
            <button
              onClick={() => {
                onClose();
                onSignOut();
              }}
              className="flex items-center gap-3 w-full px-3 min-h-[48px] rounded-lg text-red hover:bg-red/10 transition-colors"
            >
              <LogoutIcon />
              <span className="text-[14px] font-medium">Se deconnecter</span>
            </button>
          </Section>
        </div>
      </div>
    </>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mb-2">
      <div className="text-[10px] text-faint uppercase tracking-[1.4px] px-3 pt-3 pb-1.5">{title}</div>
      {children}
    </div>
  );
}

function DrawerRow({ item, active, onClick }: { item: DrawerItem; active: boolean; onClick: () => void }) {
  const Icon = getNavIcon(item.iconLabel);
  return (
    <button
      onClick={onClick}
      className={cn(
        'flex items-center gap-3 w-full px-3 min-h-[48px] rounded-lg transition-colors',
        active
          ? 'bg-gradient-active text-text font-medium'
          : 'text-dim hover:text-text hover:bg-white/[0.04]'
      )}
    >
      <Icon className={cn('w-[20px] h-[20px] flex-shrink-0', active && 'text-nikito-pink')} />
      <span className="text-[14px]">{item.label}</span>
    </button>
  );
}

function LogoutIcon() {
  return (
    <svg className="w-[20px] h-[20px] flex-shrink-0" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M7 17H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h3M13 14l4-4-4-4M17 10H7" />
    </svg>
  );
}
