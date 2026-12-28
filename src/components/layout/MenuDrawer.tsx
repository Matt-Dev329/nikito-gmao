import { useNavigate } from 'react-router-dom';
import { actualiserApplication } from '@/lib/miseAJour';
import { cn } from '@/lib/utils';
import { Logo } from '@/components/ui/Logo';
import { useAuth } from '@/hooks/useAuth';
import { ViewAsSelector } from './ViewAsSelector';
import { useTechnicienKartingEffectif } from '@/hooks/useViewAs';
import { ROLES_BLESSES } from '@/lib/blesses';
import { ROLES_FERMETURES } from '@/lib/fermetures';
import { ROLES_PILOTAGE, ROLES_BONS_LECTURE, ROLES_DIRECTION_PARC, ROLES_DEMANDES_PRESTA, ROLES_HISTORIQUES, ROLES_HISTORIQUE_COMMANDES, aAcces, cheminOuvertTechnicienKarting, rolesSimulables, voitDemandesPrestataires, voitAnalysePannes, voitAnalysesPrestataires, voitStats, voitTableauDeBord, voitVehicules } from '@/lib/acces';

interface MenuDrawerProps {
  open: boolean;
  onClose: () => void;
}

const menuItems: { to: string; label: string; icon: string; roles?: string[]; proprietaireSeul?: boolean; statsSeul?: boolean; vehiculesSeul?: boolean; analysePannes?: boolean }[] = [
  { to: '/gmao/stats', label: 'Stats', icon: '📈', statsSeul: true },
  { to: '/gmao/analyses', label: 'Analyse des pannes', icon: '📊', analysePannes: true },
  { to: '/gmao/procedures', label: 'Procédures', icon: '🚨' },
  { to: '/gmao/catalogue-reparation', label: 'Catalogue de réparation', icon: '📘', roles: ['direction', 'chef_maintenance', 'directeur_parc', 'manager_parc', 'technicien', 'admin_it'] },
  { to: '/tech/controles', label: 'Contrôles', icon: '✅' },
  { to: '/gmao/historique-tickets', label: 'Historique des tickets', icon: '🗂️', roles: ROLES_HISTORIQUES },
  { to: '/gmao/historique-commandes', label: 'Historique des commandes', icon: '📦', roles: ROLES_HISTORIQUE_COMMANDES },
  { to: '/tech/rapports', label: 'Rapports de réparation', icon: '📋' },
  { to: '/tech/bons', label: "Bons d'intervention", icon: '🧾', roles: ROLES_BONS_LECTURE },
  { to: '/tech/plans', label: 'Plans', icon: '🗺️' },
  { to: '/tech/manuels', label: 'Manuels', icon: '📘' },
  { to: '/tech/attestations', label: 'Attestations & docs importants', icon: '📜' },
  { to: '/tech/prestataires', label: 'Rapports prestataires', icon: '🧯', roles: ROLES_PILOTAGE },
  { to: '/tech/analyses-prestataires', label: 'Analyses prestataires', icon: '🔎', roles: ROLES_PILOTAGE },
  { to: '/tech/contrats', label: 'Contrats prestataires', icon: '📑', roles: ROLES_DIRECTION_PARC },
  { to: '/tech/demandes-prestataires', label: 'Demandes prestataires', icon: '📨', roles: ROLES_DEMANDES_PRESTA },
  { to: '/tech/formations-personnel', label: 'Formations du personnel', icon: '🎓', roles: ROLES_PILOTAGE },
  { to: '/gmao/mises-a-jour', label: 'MAJ Laser Game', icon: '🎯', roles: ROLES_PILOTAGE },
  { to: '/gmao/blesses', label: 'Blessés', icon: '🩹', roles: ROLES_BLESSES },
  { to: '/gmao/fermetures', label: 'Fermetures d’activité', icon: '⛔', roles: ROLES_FERMETURES },
  { to: '/gmao/catalogue-karting', label: 'Catalogue karting', icon: '🏎️', roles: ['direction', 'chef_maintenance', 'admin_it'] },
  { to: '/gmao/commander', label: 'Commander', icon: '🛒', roles: ['direction', 'chef_maintenance', 'directeur_parc', 'manager_parc', 'technicien', 'admin_it'] },
  { to: '/gmao/bloc-notes', label: 'Bloc-notes', icon: '🗒️', proprietaireSeul: true },
  { to: '/gmao/projets', label: 'Projets', icon: '💡', proprietaireSeul: true },
  { to: '/gmao/vehicules', label: 'Véhicules', icon: '🚗', vehiculesSeul: true },
  { to: '/gmao/profil', label: 'Mon profil', icon: '👤' },
];

export function MenuDrawer({ open, onClose }: MenuDrawerProps) {
  const navigate = useNavigate();
  const { utilisateur, signOut } = useAuth();
  const karting = useTechnicienKartingEffectif(utilisateur);

  const handleNav = (to: string) => {
    onClose();
    navigate(to);
  };

  const handleSignOut = async () => {
    onClose();
    await signOut();
    navigate('/', { replace: true });
  };

  return (
    <>
      <div
        className={cn(
          'fixed inset-0 bg-black/60 z-40 transition-opacity duration-200',
          open ? 'opacity-100' : 'opacity-0 pointer-events-none'
        )}
        onClick={onClose}
      />

      <div
        className={cn(
          'fixed top-0 right-0 bottom-0 w-[280px] bg-bg-sidebar z-50 flex flex-col transition-transform duration-200 ease-out border-l border-white/[0.06]',
          open ? 'translate-x-0' : 'translate-x-full'
        )}
      >
        <div className="px-5 pt-5 pb-4 border-b border-white/[0.06]">
          <div className="flex items-center justify-between mb-4">
            <Logo anime size="sm" subtitle="by Nikito" />
            <button
              onClick={onClose}
              className="w-8 h-8 rounded-lg bg-bg-card border border-white/[0.08] text-dim text-sm"
            >
              x
            </button>
          </div>
          {utilisateur && (
            <div className="flex items-center gap-2.5 bg-bg-deep rounded-xl p-3">
              <div className="w-9 h-9 rounded-full bg-gradient-to-br from-nikito-pink to-nikito-violet flex items-center justify-center font-bold text-xs text-text">
                {utilisateur.trigramme || (utilisateur.prenom[0] + utilisateur.nom[0])}
              </div>
              <div className="min-w-0">
                <div className="text-sm font-medium truncate">
                  {utilisateur.prenom} {utilisateur.nom}
                </div>
                <div className="text-[11px] text-dim truncate">{utilisateur.email}</div>
              </div>
            </div>
          )}
        </div>

        <nav className="flex-1 p-3 flex flex-col gap-1">
          {menuItems
            .filter((item) => (!karting || cheminOuvertTechnicienKarting(item.to)) && (!item.roles || aAcces(utilisateur, item.roles) || (item.to === '/tech/demandes-prestataires' && voitDemandesPrestataires(utilisateur)) || (item.to === '/gmao/catalogue-karting' && karting) || (item.to === '/tech/analyses-prestataires' && voitAnalysesPrestataires(utilisateur))) && (!item.proprietaireSeul || voitTableauDeBord(utilisateur)) && (!item.statsSeul || voitStats(utilisateur)) && (!item.vehiculesSeul || voitVehicules(utilisateur)) && (!item.analysePannes || voitAnalysePannes(utilisateur)))
            .map((item) => (
            <button
              key={item.to}
              onClick={() => handleNav(item.to)}
              className="flex items-center gap-3 px-4 py-3.5 rounded-xl text-left text-sm font-medium text-dim hover:text-text hover:bg-bg-card transition-colors"
            >
              <span className="text-base">{item.icon}</span>
              {item.label}
            </button>
          ))}
        </nav>

        <div className="p-3 border-t border-white/[0.06]">
          {rolesSimulables(utilisateur).length > 0 && <ViewAsSelector
              inline
              onChoisi={() => {
                // Les vues simulées s'affichent dans l'affichage principal (/gmao)
                onClose();
                navigate('/gmao');
              }}
            />}
          <button
            onClick={() => {
              onClose();
              actualiserApplication();
            }}
            className="w-full flex items-center gap-3 px-4 py-3.5 rounded-xl text-left text-sm font-medium text-nikito-cyan hover:bg-nikito-cyan/10 transition-colors"
          >
            <span className="text-base">⟳</span>
            Actualiser l'application
          </button>
          <button
            onClick={handleSignOut}
            className="w-full flex items-center gap-3 px-4 py-3.5 rounded-xl text-left text-sm font-medium text-red hover:bg-red/10 transition-colors"
          >
            <span className="text-base">↪</span>
            Se déconnecter
          </button>
        </div>
      </div>
    </>
  );
}
