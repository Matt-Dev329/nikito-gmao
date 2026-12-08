import { useEcranLarge } from '@/hooks/useEcranLarge';

/** Écran de chargement : visuel Nikito Maintenance (fourgon gris) plein écran (vertical sur téléphone) */
export function EcranChargement() {
  const large = useEcranLarge();
  return (
    <div className="fixed inset-0 z-[400] bg-fond-nuit-haut">
      <img
        src={large ? '/fond-fourgon-paysage.webp' : '/fond-fourgon-portrait.webp'}
        alt="Nikito Maintenance"
        className="w-full h-full object-cover"
      />
      <div className="absolute inset-x-0 bottom-[max(env(safe-area-inset-bottom),32px)] text-center text-dim text-sm animate-pulse">
        Chargement…
      </div>
    </div>
  );
}
