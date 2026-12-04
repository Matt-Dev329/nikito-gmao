/// <reference types="vite-plugin-pwa/client" />
import { registerSW } from 'virtual:pwa-register';

/**
 * Mises à jour de l'application installée (écran d'accueil / tablette).
 *
 * L'appli installée ne se recharge jamais d'elle-même : sans ce module, une
 * nouvelle version téléchargée en arrière-plan n'était utilisée qu'après avoir
 * complètement fermé l'appli. On vérifie donc la présence d'une nouvelle
 * version au retour dans l'appli, toutes les 30 minutes et à la demande
 * (tirer pour rafraîchir, bouton « Actualiser ») ; en mode autoUpdate la page
 * se recharge dès que la nouvelle version est prête (les saisies en cours
 * sont gardées en brouillon).
 */

let registration: ServiceWorkerRegistration | undefined;

/**
 * Version publiée (version.json, jamais mis en cache) comparée à celle qui
 * tourne : si une nouvelle version est en ligne, l'appli se met à jour seule
 * — tout de suite au retour sur l'appli, sinon dès que l'écran n'a pas été
 * touché depuis 2 minutes (pour ne pas recharger en pleine saisie ; les
 * saisies en cours sont de toute façon gardées en brouillon).
 */
let nouvelleVersionEnLigne = false;
let derniereActivite = Date.now();
const CLE_TENTATIVE = 'alba:maj_tentee';

async function nouvelleVersionPubliee(): Promise<boolean> {
  if (!navigator.onLine || typeof __ALBA_BUILD__ === 'undefined') return false;
  try {
    const r = await fetch(`/version.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!r.ok) return false;
    const { build } = (await r.json()) as { build?: string };
    return !!build && build !== __ALBA_BUILD__;
  } catch {
    return false;
  }
}

/** Événement affiché par le bandeau « Nouvelle version » (BandeauMiseAJour) */
export const EVT_NOUVELLE_VERSION = 'alba:nouvelle-version';
export const nouvelleVersionDisponible = () => nouvelleVersionEnLigne;

async function appliquerSiNouvelleVersion(immediat: boolean): Promise<void> {
  if (!nouvelleVersionEnLigne) {
    nouvelleVersionEnLigne = await nouvelleVersionPubliee();
    if (nouvelleVersionEnLigne) window.dispatchEvent(new Event(EVT_NOUVELLE_VERSION));
  }
  if (!nouvelleVersionEnLigne) return;
  // Mise à jour d'office dès qu'une nouvelle version est en ligne, sauf pendant
  // qu'on tape dans un champ (attendu jusqu'à la sortie du champ ; les saisies
  // sont de toute façon gardées en brouillon)
  if (!immediat && saisieEnCours()) return;
  // Garde-fou : une seule tentative toutes les 10 minutes (évite une boucle de rechargements)
  try {
    const derniere = Number(sessionStorage.getItem(CLE_TENTATIVE) ?? 0);
    if (Date.now() - derniere < 10 * 60 * 1000) return;
    sessionStorage.setItem(CLE_TENTATIVE, String(Date.now()));
  } catch {
    // stockage indisponible : on tente quand même
  }
  await actualiserApplication();
}

function saisieEnCours(): boolean {
  const el = document.activeElement as HTMLElement | null;
  const champ = !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
  return champ && Date.now() - derniereActivite < 2 * 60 * 1000;
}

function surveillerNouvelleVersion(): void {
  for (const evt of ['pointerdown', 'keydown', 'touchstart']) {
    window.addEventListener(evt, () => (derniereActivite = Date.now()), { passive: true });
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void appliquerSiNouvelleVersion(true);
  });
  // Vérification toutes les minutes ; une fois la nouvelle version repérée,
  // essai toutes les 15 s jusqu'à la sortie du champ en cours de saisie
  window.setInterval(() => void appliquerSiNouvelleVersion(false), 60 * 1000);
  window.setInterval(() => {
    if (nouvelleVersionEnLigne) void appliquerSiNouvelleVersion(false);
  }, 15 * 1000);
  void appliquerSiNouvelleVersion(false);
}

export function initialiserMisesAJour(): void {
  if (typeof window === 'undefined') return;
  void verifierMiseAJourBloquee();
  surveillerNouvelleVersion();
  if (!('serviceWorker' in navigator)) return;
  registerSW({
    immediate: true,
    onRegisteredSW(_url, reg) {
      registration = reg;
      if (!reg) return;
      window.setInterval(() => {
        if (navigator.onLine) reg.update().catch(() => undefined);
      }, 30 * 60 * 1000);
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && navigator.onLine) reg.update().catch(() => undefined);
      });
    },
  });
}

/** Demande au navigateur de vérifier s'il existe une nouvelle version. */
export async function verifierMiseAJour(): Promise<void> {
  if (!registration || !navigator.onLine) return;
  try {
    await registration.update();
  } catch {
    // réseau instable : on réessaiera
  }
}

/**
 * Attend que la nouvelle version en cours d'installation soit active
 * (au plus `delaiMs`). Sans cette attente, le rechargement repartait sur
 * l'ancienne version encore en cache.
 */
function attendreNouvelleVersion(delaiMs: number): Promise<void> {
  const nouvelle = registration?.installing ?? registration?.waiting;
  if (!nouvelle) return Promise.resolve();
  return new Promise((resolve) => {
    const fin = window.setTimeout(resolve, delaiMs);
    const terminer = () => {
      window.clearTimeout(fin);
      resolve();
    };
    navigator.serviceWorker.addEventListener('controllerchange', terminer, { once: true });
    nouvelle.addEventListener('statechange', () => {
      if (nouvelle.state === 'activated' || nouvelle.state === 'redundant') terminer();
    });
  });
}

const CLE_MAJ_DEPUIS = 'alba:maj_depuis';
const CLE_MAJ_FORCEE = 'alba:maj_forcee';

/**
 * Remise à zéro : supprime le service worker et les caches de l'appli, puis
 * recharge depuis le réseau. Utilisé quand la mise à jour normale ne prend pas
 * (l'appareil restait sur l'ancienne version et le bandeau revenait sans fin).
 * Les brouillons de saisie (localStorage) ne sont pas touchés.
 */
async function miseAJourForcee(): Promise<void> {
  try {
    sessionStorage.setItem(CLE_MAJ_FORCEE, '1');
  } catch {
    // stockage indisponible
  }
  try {
    const regs = (await navigator.serviceWorker?.getRegistrations()) ?? [];
    await Promise.all(regs.map((r) => r.unregister()));
  } catch {
    // pas de service worker
  }
  try {
    const noms = (await window.caches?.keys()) ?? [];
    await Promise.all(noms.map((n) => window.caches.delete(n)));
  } catch {
    // pas de cache
  }
  window.location.reload();
}

/** Après un rechargement, toujours l'ancienne version alors qu'une nouvelle est en ligne : remise à zéro (une fois). */
export async function verifierMiseAJourBloquee(): Promise<void> {
  try {
    if (typeof __ALBA_BUILD__ === 'undefined') return;
    const depuis = sessionStorage.getItem(CLE_MAJ_DEPUIS);
    if (!depuis) return;
    if (depuis !== __ALBA_BUILD__) {
      sessionStorage.removeItem(CLE_MAJ_DEPUIS); // mise à jour réussie
      return;
    }
    if (sessionStorage.getItem(CLE_MAJ_FORCEE)) return; // déjà tenté : pas de boucle
    if (await nouvelleVersionPubliee()) await miseAJourForcee();
  } catch {
    // stockage indisponible
  }
}

/** Vérifie la version, attend qu'elle soit installée, puis recharge complètement l'appli. */
export async function actualiserApplication(): Promise<void> {
  let dejaTente = false;
  try {
    dejaTente = sessionStorage.getItem(CLE_MAJ_DEPUIS) === __ALBA_BUILD__;
    sessionStorage.setItem(CLE_MAJ_DEPUIS, __ALBA_BUILD__);
  } catch {
    // stockage indisponible
  }
  // Deuxième essai dans la même session sans succès : remise à zéro directe
  if (dejaTente) return miseAJourForcee();
  await verifierMiseAJour();
  await attendreNouvelleVersion(15000);
  window.location.reload();
}
