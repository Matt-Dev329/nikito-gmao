import { useZonesFermees } from '@/hooks/queries/useControles';

/** Rappel en tête des contrôles : activités fermées, retirées du contrôle jusqu'à leur réouverture */
export function BandeauZonesFermees({ parcId }: { parcId: string | undefined }) {
  const { data: zones = [] } = useZonesFermees(parcId);
  // Plusieurs zones peuvent appartenir à la même activité : une ligne par activité
  const activites = Array.from(new Map(zones.map((z) => [z.activite, z])).values());
  if (activites.length === 0) return null;
  return (
    <div className="mx-3 md:mx-[18px] mt-3 rounded-xl border border-red/40 bg-red/10 px-3.5 py-2.5 text-[13px]">
      <div className="font-semibold text-red">⛔ Activité fermée : pas de contrôle à faire</div>
      {activites.map((z) => (
        <div key={z.activite} className="text-text">
          <strong>{z.activite}</strong> <span className="text-dim">· {z.cause}</span>
        </div>
      ))}
    </div>
  );
}
