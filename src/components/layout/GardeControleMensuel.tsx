import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useLocation, useNavigate } from 'react-router-dom';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/hooks/useAuth';
import { useParcCourant } from '@/hooks/useParcCourant';
import { useParcs } from '@/hooks/queries/useReferentiel';

export interface ParcBloque {
  parc_id: string;
  parc_code: string;
  parc_nom: string;
  activites_manquantes: string[];
}

/** Activités principales à faire en priorité au contrôle mensuel (déblocage du parc) */
export function estActivitePrincipale(nom: string): boolean {
  const n = nom
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\s-]/g, '')
    .toLowerCase();
  return n === 'trampoline' || n === 'softplay' || n === 'chateaugonflable';
}

/**
 * Parcs bloqués pour l'utilisateur connecté : à partir du 15 du mois, pour les
 * comptes marqués « blocage_controle_mensuel », tant que Trampoline, SoftPlay et
 * Château gonflable (s'il y en a un) ne sont pas validés au contrôle mensuel.
 */
export function useParcsBloquesControleMensuel() {
  const { utilisateur } = useAuth();
  return useQuery({
    queryKey: ['parcs_bloques_controle_mensuel', utilisateur?.id],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('parcs_bloques_controle_mensuel');
      if (error) throw error;
      return (data ?? []) as ParcBloque[];
    },
    enabled: !!utilisateur?.id,
    staleTime: 60_000,
  });
}

/** Pages toujours ouvertes même si le parc est bloqué */
const CHEMINS_LIBRES = ['/controle-mensuel', '/procedures', '/profil'];

export function GardeControleMensuel({ children }: { children: ReactNode }) {
  const { data: bloques } = useParcsBloquesControleMensuel();
  const location = useLocation();
  const navigate = useNavigate();
  const parcCourant = useParcCourant((s) => s.parc);
  const tous = useParcCourant((s) => s.tous);
  const setParc = useParcCourant((s) => s.setParc);
  const { utilisateur } = useAuth();
  const { data: allParcs } = useParcs();

  if (!bloques?.length) return <>{children}</>;
  if (CHEMINS_LIBRES.some((c) => location.pathname.includes(c))) return <>{children}</>;

  const parcBloque = tous || !parcCourant || bloques.some((b) => b.parc_id === parcCourant.id);
  if (!parcBloque) return <>{children}</>;

  const idsBloques = new Set(bloques.map((b) => b.parc_id));
  const parcsLibres = (allParcs ?? []).filter(
    (p) => (utilisateur?.parc_ids ?? []).includes(p.id) && !idsBloques.has(p.id) && p.code !== 'MAR'
  );

  const faireControle = (b: ParcBloque) => {
    setParc({ id: b.parc_id, code: b.parc_code, nom: b.parc_nom });
    navigate(`/tech/controle-mensuel?parc=${b.parc_id}`);
  };

  return (
    <div className="p-4 md:p-8 max-w-[760px] mx-auto">
      <div className="bg-bg-card border border-red/40 rounded-2xl p-5 md:p-6">
        <div className="text-3xl mb-2">🔒</div>
        <h1 className="text-xl font-bold mb-1">Contrôle mensuel à faire</h1>
        <p className="text-dim text-sm mb-5">
          Depuis le 15 du mois, ALBA est bloqué sur ces parcs tant que les activités principales du contrôle
          mensuel ne sont pas validées. Dès qu'elles le sont, le parc se débloque tout seul.
        </p>

        <div className="flex flex-col gap-3">
          {bloques.map((b) => (
            <div key={b.parc_id} className="bg-bg-deep rounded-xl p-4 flex flex-col md:flex-row md:items-center gap-3">
              <div className="flex-1 min-w-0">
                <div className="font-semibold">
                  {b.parc_code} · {b.parc_nom}
                </div>
                <div className="flex flex-wrap gap-1.5 mt-2">
                  {b.activites_manquantes.map((a) => (
                    <span key={a} className="px-2.5 py-1 rounded-lg text-[12px] font-semibold bg-red/15 text-red">
                      {a} à faire
                    </span>
                  ))}
                </div>
              </div>
              <button
                onClick={() => faireControle(b)}
                className="bg-gradient-cta text-text px-4 py-3 rounded-[10px] text-[13px] font-bold min-h-[44px] flex-shrink-0"
              >
                Faire le contrôle mensuel
              </button>
            </div>
          ))}
        </div>

        {parcsLibres.length > 0 && (
          <div className="mt-5">
            <div className="text-[12px] text-dim mb-2">Parcs déjà débloqués :</div>
            <div className="flex flex-wrap gap-2">
              {parcsLibres.map((p) => (
                <button
                  key={p.id}
                  onClick={() => setParc({ id: p.id, code: p.code, nom: p.nom })}
                  className="bg-green/15 text-green border border-green/30 px-3 py-2 rounded-[10px] text-[13px] font-semibold min-h-[44px]"
                >
                  ✓ {p.code} · ouvrir
                </button>
              ))}
            </div>
          </div>
        )}

        <p className="text-[12px] text-faint mt-5">
          Urgence ou panne : le bouton Signaler et les procédures restent disponibles.
        </p>
      </div>
    </div>
  );
}
