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
    <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1.5 px-3 py-2 bg-nikito-cyan/10 border-b border-nikito-cyan/30 text-[12px] md:text-[13px] text-text text-center">
      <span>
        📞 En cas d’urgence ou pour une question, contactez le <span className="font-bold whitespace-nowrap">{NUMERO_AFFICHE}</span> par appel ou WhatsApp
      </span>
      <span className="flex gap-2">
        <a
          href={`tel:+${NUMERO_INTERNATIONAL}`}
          className="rounded-md bg-nikito-cyan/20 px-2.5 py-1 font-semibold text-nikito-cyan hover:bg-nikito-cyan/30"
        >
          Appeler
        </a>
        <a
          href={`https://wa.me/${NUMERO_INTERNATIONAL}`}
          target="_blank"
          rel="noopener noreferrer"
          className="rounded-md bg-green/20 px-2.5 py-1 font-semibold text-green hover:bg-green/30"
        >
          WhatsApp
        </a>
      </span>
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
