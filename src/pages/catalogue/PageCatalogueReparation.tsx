import { useMemo, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/hooks/useAuth';
import { voitTableauDeBord } from '@/lib/acces';

/** Catalogue de réparation : tous les comptes internes (pas le staff au code PIN ni la consultation arcade) */
export const ROLES_CATALOGUE_REPARATION = ['direction', 'chef_maintenance', 'admin_it', 'directeur_parc', 'manager_parc', 'technicien'];
import { useToast } from '@/components/ui/ToastProvider';
import { cn } from '@/lib/utils';

/**
 * Catalogue de réparation (tous les comptes internes, hors arcade) :
 * fiches écrites par l'IA à partir des tickets résolus et des bons
 * d'intervention, mises à jour chaque semaine.
 */

export interface PieceFiche {
  nom: string;
  reference: string | null;
  produit_id: string | null;
  photo_url?: string | null;
}

export interface FicheReparation {
  id: string;
  categorie_id: string;
  activite: string | null;
  titre: string;
  probleme: string;
  causes: string[];
  etapes: string[];
  /** Pièces : objets du catalogue (nom, référence, photo) ; anciennes fiches : texte */
  pieces: (string | PieceFiche)[];
  pieges: string[];
  temps_moyen_min: number | null;
  nb_cas: number;
  tickets: string[];
  confiance: 'faible' | 'moyenne' | 'elevee';
  statut: 'a_valider' | 'valide' | 'refuse';
  note: string | null;
  maj_le: string;
}

const CONFIANCE = {
  faible: 'peu de retours',
  moyenne: 'quelques retours',
  elevee: 'beaucoup de retours',
};

export function useFichesReparation(actif = true) {
  return useQuery({
    queryKey: ['fiches-reparation'],
    enabled: actif,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('fiches_reparation_liste');
      if (error) throw error;
      return (data ?? []) as FicheReparation[];
    },
  });
}

const duree = (min: number | null) => (min === null ? null : min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}`);

/** Une fiche, dépliable (réutilisée sur la page du ticket) */
export function CarteFiche({ fiche, ouverte, onBasculer }: { fiche: FicheReparation; ouverte: boolean; onBasculer: () => void }) {
  const [voirTickets, setVoirTickets] = useState(false);
  const pieces = fiche.pieces.map((p) => (typeof p === 'string' ? { nom: p, reference: null, produit_id: null, photo_url: null } : p));

  return (
    <div className="bg-bg-card rounded-xl border border-white/[0.06]">
      <button onClick={onBasculer} className="w-full text-left px-3.5 py-3 flex flex-wrap items-center gap-2">
        <span className="text-[15px] font-semibold flex-1 min-w-[180px]">{fiche.titre}</span>
        <span className="text-[11px] text-dim">
          {fiche.nb_cas} cas · {CONFIANCE[fiche.confiance]}
          {fiche.temps_moyen_min !== null && ` · ~${duree(fiche.temps_moyen_min)}`}
        </span>
      </button>
      {ouverte && (
        <div className="px-3.5 pb-3.5 flex flex-col gap-3.5 border-t border-white/[0.06] pt-3">
          <p className="text-[14px]">{fiche.probleme}</p>

          {fiche.causes.length > 0 && (
            <div>
              <div className="text-[12px] font-bold text-nikito-cyan mb-1.5">🔍 À vérifier d’abord</div>
              <div className="flex flex-wrap gap-1.5">
                {fiche.causes.map((c, i) => (
                  <span key={i} className="text-[13px] bg-nikito-cyan/10 border border-nikito-cyan/25 rounded-lg px-2.5 py-1">
                    {i + 1}. {c}
                  </span>
                ))}
              </div>
            </div>
          )}

          {fiche.etapes.length > 0 && (
            <div>
              <div className="text-[12px] font-bold text-green mb-1.5">🔧 Réparer</div>
              <ol className="flex flex-col gap-1.5">
                {fiche.etapes.map((e, i) => (
                  <li key={i} className="flex gap-2.5 items-start text-[14px]">
                    <span className="shrink-0 w-6 h-6 rounded-full bg-green/15 text-green text-[12px] font-bold flex items-center justify-center">{i + 1}</span>
                    <span className="pt-0.5">{e}</span>
                  </li>
                ))}
              </ol>
            </div>
          )}

          {pieces.length > 0 && (
            <div>
              <div className="text-[12px] font-bold text-nikito-violet mb-1.5">🧩 Pièces</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {pieces.map((p, i) => (
                  <div key={i} className="flex items-center gap-2.5 bg-bg-deep rounded-lg p-2">
                    {p.photo_url ? (
                      <img src={p.photo_url} alt="" className="w-12 h-12 rounded-md object-contain bg-white shrink-0" loading="lazy" />
                    ) : (
                      <span className="w-12 h-12 rounded-md bg-white/[0.04] flex items-center justify-center text-[18px] shrink-0">🧩</span>
                    )}
                    <div className="min-w-0">
                      <div className="text-[13px] font-medium">{p.nom}</div>
                      {p.reference && <div className="text-[11px] text-dim font-mono">Réf. {p.reference}</div>}
                      {p.produit_id && <div className="text-[11px] text-nikito-cyan">Dans le catalogue de commande</div>}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {fiche.pieges.length > 0 && (
            <div className="bg-amber/[0.08] border border-amber/30 rounded-lg px-3 py-2">
              <div className="text-[12px] font-bold text-amber mb-1">⚠️ Attention</div>
              {fiche.pieges.map((t, i) => (
                <div key={i} className="text-[13px]">{t}</div>
              ))}
            </div>
          )}

          {fiche.tickets.length > 0 && (
            <div className="text-[12px] text-dim">
              <button onClick={() => setVoirTickets(!voirTickets)} className="underline">
                Basée sur {fiche.tickets.length} réparation{fiche.tickets.length > 1 ? 's' : ''}
              </button>
              {voirTickets && (
                <div className="mt-1">
                  {fiche.tickets.map((t, i) => (
                    <span key={t}>
                      {i > 0 && ', '}
                      {t.startsWith('BT-') ? <Link to={`/gmao/operations/${t}`} className="text-nikito-cyan underline">{t}</Link> : t}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function PageCatalogueReparation() {
  const { utilisateur } = useAuth();
  if (utilisateur && !ROLES_CATALOGUE_REPARATION.includes(utilisateur.role_code)) return <Navigate to="/gmao/operations" replace />;
  return <ContenuCatalogue />;
}

function ContenuCatalogue() {
  const { utilisateur } = useAuth();
  const proprietaire = voitTableauDeBord(utilisateur);
  const { data: toutes, isLoading, error } = useFichesReparation();
  // Les fiches arcade ont leur propre page (Analyse arcade)
  const data = useMemo(() => toutes?.filter((f) => (f.activite ?? '').toLowerCase() !== 'arcade'), [toutes]);
  const qc = useQueryClient();
  const toast = useToast();
  const [activite, setActivite] = useState('toutes');
  const [recherche, setRecherche] = useState('');
  const [ouverte, setOuverte] = useState<string | null>(null);
  const [maj, setMaj] = useState<string | null>(null);

  const activites = useMemo(() => [...new Set((data ?? []).map((f) => f.activite ?? 'Autre'))].sort((a, b) => a.localeCompare(b, 'fr')), [data]);
  const fiches = useMemo(() => {
    const q = recherche.trim().toLowerCase();
    return (data ?? []).filter(
      (f) =>
        (activite === 'toutes' || (f.activite ?? 'Autre') === activite) &&
        (!q || [f.titre, f.probleme, ...f.causes, ...f.etapes, ...f.pieces].join(' ').toLowerCase().includes(q))
    );
  }, [data, activite, recherche]);

  // « Mettre à jour » : traite un type d'équipement à la fois tant qu'il y a de nouveaux cas
  const mettreAJour = async () => {
    try {
      for (let i = 0; i < 20; i++) {
        setMaj(`Analyse des réparations… (${i + 1})`);
        const { data: r, error: e } = await supabase.functions.invoke('generer-catalogue-reparation', { body: { mode: 'lot' } });
        if (e) throw e;
        if (!r?.success) throw new Error(r?.error ?? 'Mise à jour impossible');
        await qc.invalidateQueries({ queryKey: ['fiches-reparation'] });
        if (r.termine) break;
      }
      toast.success('Catalogue à jour');
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setMaj(null);
    }
  };

  const champ = 'bg-bg-card border border-white/[0.08] rounded-lg px-3 min-h-[40px] text-[13px]';
  const parActivite = useMemo(() => {
    const m = new Map<string, FicheReparation[]>();
    fiches.forEach((f) => m.set(f.activite ?? 'Autre', [...(m.get(f.activite ?? 'Autre') ?? []), f]));
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0], 'fr'));
  }, [fiches]);

  return (
    <div className="p-4 md:p-6 md:px-7 flex flex-col gap-4 max-w-[1000px]">
      <div className="flex flex-wrap items-start gap-3">
        <div className="flex-1 min-w-[240px]">
          <h1 className="text-xl font-semibold">📘 Catalogue de réparation</h1>
          <p className="text-[13px] text-dim mt-0.5">
            Comment réparer, étape par étape : fiches tirées des réparations faites dans ALBA (hors arcade), mises à jour chaque semaine.
          </p>
        </div>
        {proprietaire && (
        <button onClick={mettreAJour} disabled={!!maj} className="bg-gradient-cta text-text px-4 rounded-[10px] text-[12px] font-bold min-h-[40px] disabled:opacity-60">
          {maj ?? 'Mettre à jour maintenant'}
        </button>
        )}
      </div>

      <div className="flex flex-wrap gap-2">
        <select value={activite} onChange={(e) => setActivite(e.target.value)} className={champ}>
          <option value="toutes">Toutes les activités</option>
          {activites.map((a) => <option key={a} value={a}>{a}</option>)}
        </select>
        <input value={recherche} onChange={(e) => setRecherche(e.target.value)} placeholder="Chercher un problème, une pièce…" className={cn(champ, 'flex-1 min-w-[180px]')} />
      </div>

      {error ? (
        <div className="text-red text-[13px]">Catalogue indisponible : {(error as Error).message}</div>
      ) : isLoading ? (
        <div className="text-dim text-[13px] py-8 text-center">Chargement…</div>
      ) : (data ?? []).length === 0 ? (
        <div className="text-dim text-[13px] py-8 text-center">Aucune fiche pour l’instant : clique sur « Mettre à jour maintenant ».</div>
      ) : (
        parActivite.map(([act, liste]) => (
          <div key={act} className="flex flex-col gap-2">
            <div className="text-[12px] font-semibold text-nikito-cyan uppercase tracking-wider">{act} · {liste.length}</div>
            {liste.map((f) => (
              <CarteFiche key={f.id} fiche={f} ouverte={ouverte === f.id} onBasculer={() => setOuverte(ouverte === f.id ? null : f.id)} />
            ))}
          </div>
        ))
      )}
    </div>
  );
}

/** Sur la page d'un ticket : fiches du même type d'équipement (Ryad uniquement pour l'instant) */
export function FichesPourTicket({ categorieId }: { categorieId: string | null | undefined }) {
  const { utilisateur } = useAuth();
  const visible = !!utilisateur && ROLES_CATALOGUE_REPARATION.includes(utilisateur.role_code) && !!categorieId;
  const { data } = useFichesReparation(visible);
  const [ouverte, setOuverte] = useState<string | null>(null);
  const fiches = (data ?? []).filter((f) => f.categorie_id === categorieId);
  if (!visible || fiches.length === 0) return null;
  return (
    <div className="my-3 flex flex-col gap-2">
      <div className="text-[12px] font-semibold text-nikito-cyan uppercase tracking-wider">📘 Catalogue de réparation · {fiches.length} fiche{fiches.length > 1 ? 's' : ''}</div>
      {fiches.map((f) => (
        <CarteFiche key={f.id} fiche={f} ouverte={ouverte === f.id} onBasculer={() => setOuverte(ouverte === f.id ? null : f.id)} />
      ))}
    </div>
  );
}
