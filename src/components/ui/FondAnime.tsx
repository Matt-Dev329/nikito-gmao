import { useEcranLarge } from '@/hooks/useEcranLarge';

/**
 * Fond de l'application : visuel Nikito Maintenance (fourgon gris), image fixe
 * derrière le contenu. Version verticale sur téléphone, horizontale sur écran
 * large (ordinateur, tablette en largeur).
 */
export function FondAnime() {
  const large = useEcranLarge();
  return (
    <div aria-hidden className="fixed inset-0 -z-10 pointer-events-none bg-fond-nuit-haut">
      <img
        src={large ? '/fond-fourgon-paysage.webp' : '/fond-fourgon-portrait.webp'}
        alt=""
        className="w-full h-full object-cover"
      />
      {/* Voile sombre : le visuel reste visible mais les textes posés dessus se lisent bien */}
      <div className="absolute inset-0 bg-fond-nuit-haut/[0.82]" />
    </div>
  );
}
