import { EcranChargement } from '@/components/ui/EcranChargement';
import { useEffect, useState, useCallback } from 'react';
import { GardeControleMensuel } from '@/components/layout/GardeControleMensuel';
import { Outlet, useNavigate } from 'react-router-dom';
import { Sidebar } from './Sidebar';
import { ViewAsBanner } from './ViewAsBanner';
import { FormationBanner } from './FormationBanner';
import { BandeauContactUrgence } from './BandeauContactUrgence';
import { MobileHeader } from './MobileHeader';
import { BottomTabBar } from './BottomTabBar';
import { MobileMoreDrawer } from './MobileMoreDrawer';
import { MobileAlertPanel } from './MobileAlertPanel';
import { TourOverlay } from '@/components/tour/TourOverlay';
import { ModaleSignalerV2, type SignalerVia } from '@/components/forms/ModaleSignalerV2';
import { useAuth } from '@/hooks/useAuth';
import { useViewAs, useEffectiveRole } from '@/hooks/useViewAs';
import { useFormation } from '@/hooks/useFormation';
import { useSidebarState } from '@/hooks/useSidebarState';
import { useControlesManquantsCheck } from '@/hooks/useControlesManquantsCheck';
import { useIsMobile } from '@/hooks/useIsMobile';
import { canSignaler, hasModeExpert, getSignalerButtonVariant, SignalerContext } from '@/lib/signaler';
import { roleLabels } from '@/lib/tokens';
import { cn } from '@/lib/utils';
import { useParcCourant } from '@/hooks/useParcCourant';

const SIDEBAR_W_EXPANDED = 256;
const SIDEBAR_W_COMPACT = 72;
const SIDEBAR_W_MOBILE = 280;

const roleAffiches: Record<string, string> = {
  direction: 'DIRECTION',
  chef_maintenance: "CHEF D'EQUIPE",
  directeur_parc: 'DIRECTEUR DE PARC',
  manager_parc: 'MANAGER PARC',
  technicien: 'TECHNICIEN',
  staff_operationnel: 'STAFF',
  admin_it: 'ADMIN IT',
};

function useIsDesktop() {
  const [isDesktop, setIsDesktop] = useState(() => window.innerWidth >= 768);
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 768px)');
    const handler = (e: MediaQueryListEvent) => setIsDesktop(e.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);
  return isDesktop;
}

export function DashboardLayout() {
  const { utilisateur, loading, signOut } = useAuth();
  const { mobileOpen, expanded, toggleExpanded, openMobile, closeMobile } = useSidebarState();
  const isDesktop = useIsDesktop();
  const isMobile = useIsMobile();
  const navigate = useNavigate();
  const viewAsRole = useViewAs((s) => s.role);
  const realRoleCode = utilisateur?.role_code ?? 'direction';
  const effectiveRole = useEffectiveRole(realRoleCode);

  const [moreOpen, setMoreOpen] = useState(false);
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [signalerOpen, setSignalerOpen] = useState(false);
  const clearParc = useParcCourant((s) => s.clear);

  useControlesManquantsCheck();

  const isTabletFixed = typeof window !== 'undefined' && localStorage.getItem('alba:device_kind') === 'tablet-fixed';
  const btnVariant = getSignalerButtonVariant(effectiveRole, isTabletFixed);
  const showDesktopSignaler = !isMobile && canSignaler(effectiveRole) && btnVariant !== 'central-tablet' && btnVariant !== 'hidden';
  const expert = hasModeExpert(effectiveRole);
  const signalerVia: SignalerVia = isMobile || isTabletFixed ? 'tablette_signalement' : 'desktop_topbar';
  const parcCourant = useParcCourant((s) => s.parc);
  const signalerParcId = parcCourant?.id ?? (utilisateur?.parc_ids?.length === 1 ? utilisateur.parc_ids[0] : undefined);

  const openSignaler = useCallback(() => setSignalerOpen(true), []);

  useEffect(() => {
    if (!canSignaler(effectiveRole)) return;
    const handler = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'i') {
        e.preventDefault();
        setSignalerOpen(true);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [effectiveRole]);

  const handleSignOut = async () => {
    clearParc();
    await signOut();
    navigate('/', { replace: true });
  };

  const userMock = {
    initiales: 'DI',
    nom: 'Direction',
    role: 'Vue 4 parcs',
    couleurAvatar: '#45D7F5',
    role_code: 'direction' as const,
  };

  const user = utilisateur
    ? {
        initiales: utilisateur.trigramme ?? utilisateur.prenom.slice(0, 2).toUpperCase(),
        nom: `${utilisateur.prenom} ${utilisateur.nom}`,
        role: roleLabels[utilisateur.role_code],
        couleurAvatar: '#45D7F5',
        role_code: utilisateur.role_code,
      }
    : userMock;

  // Visite guidée : plus de lancement automatique à la première connexion
  // (toujours disponible depuis le menu et la page Aide)
  const formationActive = useFormation((s) => s.active);

  if (loading) {
    return <EcranChargement />;
  }

  const sidebarWidth = expanded ? SIDEBAR_W_EXPANDED : SIDEBAR_W_COMPACT;
  const viewAsBannerH = viewAsRole ? 36 : 0;
  const formationBannerH = formationActive ? 40 : 0;
  const bannerH = viewAsBannerH + formationBannerH;

  if (isMobile) {
    const mobileTopOffset = bannerH;
    const headerH = 48; // + encoche iPhone, déjà décalée par le padding du body
    const bottomBarH = 70;

    return (
      <div className="min-h-screen bg-transparent text-text">
        <TourOverlay />
        <FormationBanner />
        <ViewAsBanner topOffset={formationBannerH} />

        <MobileHeader
          initiales={user.initiales}
          couleurAvatar={user.couleurAvatar}
          topOffset={mobileTopOffset}
        />

        <div style={{ paddingTop: mobileTopOffset + headerH, paddingBottom: bottomBarH + 12 }}>
          <main className="min-h-screen overflow-x-hidden">
            <BandeauContactUrgence />
            <GardeControleMensuel>
              <Outlet />
            </GardeControleMensuel>
          </main>
        </div>

        <BottomTabBar
          roleCode={effectiveRole}
          onAlertsClick={() => {
            setMoreOpen(false);
            setAlertsOpen((v) => !v);
          }}
          onMoreClick={() => {
            setAlertsOpen(false);
            setMoreOpen((v) => !v);
          }}
          alertsOpen={alertsOpen}
          moreOpen={moreOpen}
          onSignalerClick={openSignaler}
        />

        <MobileAlertPanel
          open={alertsOpen}
          onClose={() => setAlertsOpen(false)}
        />

        <MobileMoreDrawer
          open={moreOpen}
          onClose={() => setMoreOpen(false)}
          roleCode={effectiveRole}
          onSignOut={handleSignOut}
        />

        <ModaleSignalerV2
          open={signalerOpen}
          onClose={() => setSignalerOpen(false)}
          via={signalerVia}
          parcId={signalerParcId}
          modeExpert={expert}
        />
      </div>
    );
  }

  return (
      <div className="min-h-screen bg-transparent text-text">
      <TourOverlay />
      <FormationBanner />
      <ViewAsBanner topOffset={formationBannerH} />
      <header
        className="md:hidden fixed left-0 right-0 z-40 bg-bg-sidebar/95 backdrop-blur-xl border-b border-white/[0.08] px-4 h-14 flex items-center justify-between"
        style={{ top: bannerH }}
      >
        <button
          onClick={openMobile}
          className="min-w-[44px] min-h-[44px] flex items-center justify-center text-text -ml-2"
          aria-label="Ouvrir le menu"
        >
          <svg width="22" height="18" viewBox="0 0 22 18" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M1 1H21M1 9H21M1 17H21" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
          </svg>
        </button>
        <span className="text-sm font-bold tracking-wide">NIKITO</span>
        <div className="w-[44px]" />
      </header>

      {mobileOpen && (
        <div
          className="md:hidden fixed inset-0 bg-black/60 backdrop-blur-sm z-40"
          onClick={closeMobile}
        />
      )}

      <aside
        className={cn(
          'fixed left-0 bg-bg-sidebar border-r border-white/[0.08] shadow-[18px_0_46px_rgba(0,0,0,0.22)]',
          'transition-all duration-300 ease-out',
          isDesktop
            ? 'z-auto translate-x-0'
            : cn('z-50', mobileOpen ? 'translate-x-0' : '-translate-x-full')
        )}
        style={{
          width: isDesktop ? sidebarWidth : SIDEBAR_W_MOBILE,
          top: isDesktop ? bannerH : 0,
          height: isDesktop ? `calc(100vh - ${bannerH}px)` : '100vh',
        }}
      >
        {!isDesktop && (
          <button
            onClick={closeMobile}
            className="absolute top-4 right-3 min-w-[44px] min-h-[44px] flex items-center justify-center text-dim z-10"
            aria-label="Fermer le menu"
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">
              <path d="M1 1L15 15M15 1L1 15" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
            </svg>
          </button>
        )}
        <Sidebar
          user={user}
          roleAffiche={formationActive ? `${roleAffiches[effectiveRole] ?? 'UTILISATEUR'} · FORMATION` : roleAffiches[effectiveRole] ?? 'UTILISATEUR'}
          roleCode={effectiveRole}
          realRoleCode={realRoleCode}
          compact={isDesktop && !expanded}
          onNavClick={isDesktop ? undefined : closeMobile}
          onToggle={isDesktop ? toggleExpanded : undefined}
          onSignOut={handleSignOut}
        />
      </aside>

      <SignalerContext.Provider value={{ openSignaler, variant: btnVariant, visible: showDesktopSignaler }}>
        <div
          className="transition-[margin] duration-300 ease-out"
          style={{ marginLeft: isDesktop ? sidebarWidth : 0, paddingTop: bannerH }}
        >
          <main className={cn('min-h-screen overflow-x-hidden bg-[linear-gradient(180deg,rgba(69,215,245,0.04),rgba(16,19,26,0)_260px)]', !isDesktop && 'pt-14')}>
            <BandeauContactUrgence />
            <GardeControleMensuel>
              <Outlet />
            </GardeControleMensuel>
          </main>
        </div>
      </SignalerContext.Provider>

      <ModaleSignalerV2
        open={signalerOpen}
        onClose={() => setSignalerOpen(false)}
        via={signalerVia}
        parcId={signalerParcId}
        modeExpert={expert}
      />
    </div>
  );
}
