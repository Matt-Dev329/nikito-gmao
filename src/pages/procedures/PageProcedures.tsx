import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/hooks/useAuth';
import { cn } from '@/lib/utils';
import { peutRemplirProcedures } from '@/lib/acces';
import { VueProcedure, type Procedure } from '@/pages/procedures/VueProcedure';
import { useProceduresStaff } from '@/hooks/queries/useProceduresStaff';

interface LigneBrute extends Omit<Procedure, 'exercices' | 'emargements'> {
  exercices: (Procedure['exercices'][number] & { supprime_le: string | null })[];
  emargements: (Procedure['emargements'][number] & { supprime_le: string | null })[];
}

/**
 * Procédures des parcs (1re : évacuation Airspace SGB en cas de coupure de
 * courant). Tout le monde la lit ; techniciens et staff en lecture seule.
 */
export function PageProcedures() {
  const { utilisateur } = useAuth();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const { data = [], isLoading, error } = useQuery({
    queryKey: ['procedures-parc'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('procedures_parc')
        .select(
          `id, parc_id, code, titre, infos, maj_le, parc:parcs(code, nom),
           exercices:procedure_exercices(id, date_exercice, participants, temps_evacuation, remarques, supprime_le),
           emargements:procedure_emargements(id, nom, poste, date_formation, formateur, signature_path, supprime_le)`
        )
        .order('titre');
      if (error) throw error;
      return ((data ?? []) as unknown as LigneBrute[]).map(
        (p): Procedure => ({
          ...p,
          exercices: p.exercices.filter((x) => !x.supprime_le).sort((a, b) => b.date_exercice.localeCompare(a.date_exercice)),
          emargements: p.emargements
            .filter((m) => !m.supprime_le)
            .sort((a, b) => b.date_formation.localeCompare(a.date_formation) || a.nom.localeCompare(b.nom, 'fr')),
        })
      );
    },
  });
  const choisie = data.find((p) => p.id === params.get('id')) ?? (data.length === 1 ? data[0] : null);
  const modifiable = peutRemplirProcedures(utilisateur);

  return (
    <div className="p-4 md:p-6 max-w-[960px] mx-auto flex flex-col gap-4">
      <div>
        <h1 className="text-xl md:text-[22px] font-semibold m-0">Procédures</h1>
        <p className="text-[13px] text-dim mt-1 mb-0">
          Procédures de sécurité des parcs, à connaître par toute l’équipe.
          {!modifiable && ' Lecture seule.'}
        </p>
      </div>

      {isLoading ? (
        <div className="text-dim text-sm animate-pulse">Chargement…</div>
      ) : error ? (
        <div className="text-red text-sm">Impossible de charger les procédures : {(error as Error).message}</div>
      ) : data.length === 0 ? (
        <div className="text-dim text-sm">Aucune procédure pour tes parcs.</div>
      ) : (
        <>
          {data.length > 1 && (
            <div className="flex flex-wrap gap-2">
              {data.map((p) => (
                <button
                  key={p.id}
                  onClick={() => setParams({ id: p.id }, { replace: true })}
                  className={cn(
                    'min-h-[40px] px-4 rounded-full text-[13px] border text-left',
                    choisie?.id === p.id ? 'bg-nikito-cyan/15 border-nikito-cyan text-nikito-cyan' : 'border-white/[0.08] text-dim'
                  )}
                >
                  {p.parc?.code} · {p.titre}
                </button>
              ))}
            </div>
          )}
          {choisie && (
            <>
              <div>
                <div className="text-[12px] text-dim">{choisie.parc?.nom}</div>
                <h2 className="text-[17px] font-semibold m-0">{choisie.titre}</h2>
              </div>
              <VueProcedure
                key={choisie.id}
                procedure={choisie}
                modifiable={modifiable}
                nomUtilisateur={utilisateur ? `${utilisateur.prenom} ${utilisateur.nom}`.trim() : undefined}
                onMaj={() => qc.invalidateQueries({ queryKey: ['procedures-parc'] })}
              />
            </>
          )}
        </>
      )}
    </div>
  );
}

/** Page staff : procédures du parc, en lecture seule */
export function PageProceduresStaff() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const parcId = params.get('parc');
  const { data = [], isLoading } = useProceduresStaff(parcId);
  const [ouverte, setOuverte] = useState<string | null>(null);
  const choisie = data.find((p) => p.id === ouverte) ?? (data.length === 1 ? data[0] : null);

  return (
    <div className="min-h-screen text-text p-4 md:p-6 max-w-[960px] mx-auto flex flex-col gap-4">
      <button onClick={() => navigate(-1)} className="text-nikito-cyan text-sm self-start min-h-[44px]">
        &lsaquo; Retour
      </button>
      <h1 className="text-[22px] font-semibold m-0">Procédures</h1>
      {isLoading ? (
        <div className="text-dim text-sm animate-pulse">Chargement…</div>
      ) : data.length === 0 ? (
        <div className="text-dim text-sm">Aucune procédure pour ce parc.</div>
      ) : (
        <>
          {data.length > 1 &&
            data.map((p) => (
              <button key={p.id} onClick={() => setOuverte(p.id)} className="text-left bg-bg-card rounded-xl p-4 min-h-[44px]">
                {p.titre}
              </button>
            ))}
          {choisie && (
            <>
              <h2 className="text-[17px] font-semibold m-0">{choisie.titre}</h2>
              <VueProcedure procedure={choisie} modifiable={false} />
            </>
          )}
        </>
      )}
    </div>
  );
}
