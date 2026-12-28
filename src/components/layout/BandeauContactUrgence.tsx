import { Outlet } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { estTechnicienArcade } from '@/lib/acces';

const NUMERO_AFFICHE = '07 50 74 48 05';
const NUMERO_INTERNATIONAL = '33750744805';

/**
 * Bandeau en haut des pages : numéro à contacter en cas d'urgence ou pour une
 * question (appel ou WhatsApp). Visible par tout le monde sauf l'arcade.
 */
export function BandeauContactUrgence() {
  const { utilisateur } = useAuth();
  if (utilisateur && (utilisateur.role_code === 'consultation_arcade' || estTechnicienArcade(utilisateur))) return null;

  return (
    <div className="flex items-center justify-center gap-2 px-2 py-1 md:py-2 bg-nikito-cyan/10 border-b border-nikito-cyan/30 text-[11px] md:text-[13px] text-text whitespace-nowrap overflow-hidden">
      <span className="truncate">
        📞 <span className="hidden md:inline">En cas d’urgence ou pour une question, contactez le </span>
        <span className="md:hidden">Urgence ou question : </span>
        <span className="font-extrabold text-[15px] md:text-[18px] text-nikito-cyan tracking-wide">{NUMERO_AFFICHE}</span>
        <span className="hidden md:inline"> par appel ou WhatsApp</span>
      </span>
      <a
        href={`tel:+${NUMERO_INTERNATIONAL}`}
        className="shrink-0 rounded bg-nikito-cyan/20 px-2 py-0.5 md:px-2.5 md:py-1 font-semibold text-nikito-cyan hover:bg-nikito-cyan/30"
      >
        Appeler
      </a>
      <a
        href={`https://wa.me/${NUMERO_INTERNATIONAL}`}
        target="_blank"
        rel="noopener noreferrer"
        className="shrink-0 rounded bg-green/20 px-2 py-0.5 md:px-2.5 md:py-1 font-semibold text-green hover:bg-green/30"
      >
        WhatsApp
      </a>
    </div>
  );
}

/** Route parente des pages staff : bandeau puis la page */
export function AvecBandeauContactUrgence() {
  return (
    <>
      <BandeauContactUrgence />
      <Outlet />
    </>
  );
}
