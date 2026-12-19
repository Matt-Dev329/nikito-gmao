import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { cn } from '@/lib/utils';

/** Historique d'un ticket : qui a fait quoi et quand (création, validation, refus, assignation, interventions…) */

interface Evenement {
  le: string;
  action: string;
  qui: string | null;
  detail: string | null;
}

const LIBELLES: Record<string, { texte: string; icone: string; couleur?: string }> = {
  cree: { texte: 'Ticket créé', icone: '🆕' },
  probleme_ajoute: { texte: 'Autre problème ajouté', icone: '➕' },
  valide: { texte: 'Ticket validé', icone: '✅', couleur: 'text-green' },
  refuse: { texte: 'Ticket refusé', icone: '⛔', couleur: 'text-red' },
  supprime: { texte: 'Ticket supprimé', icone: '🗑️', couleur: 'text-red' },
  assigne: { texte: 'Assigné à', icone: '👤' },
  desassigne: { texte: 'Plus assigné', icone: '👤' },
  statut_ouvert: { texte: 'Remis à faire', icone: '↩️' },
  statut_assigne: { texte: 'Pris en charge', icone: '👤' },
  statut_en_cours: { texte: 'Passé en cours', icone: '🔧' },
  statut_en_pause: { texte: 'Mis en pause', icone: '⏸️', couleur: 'text-amber' },
  rouvert: { texte: 'Ticket rouvert', icone: '🔁', couleur: 'text-amber' },
  piece_attente: { texte: 'Pièce en attente', icone: '📦', couleur: 'text-amber' },
  piece_recue: { texte: 'Pièce reçue', icone: '📦' },
  externe: { texte: 'Confié à l’extérieur', icone: '🏢' },
  externe_fin: { texte: 'Retour de l’extérieur', icone: '🏢' },
  niveau: { texte: 'Niveau changé', icone: '🎚️' },
  intervention_debut: { texte: 'Intervention démarrée', icone: '▶️' },
  intervention_fin: { texte: 'Intervention terminée', icone: '⏹️' },
  resolu: { texte: 'Ticket résolu', icone: '✔️', couleur: 'text-green' },
  descriptif_modifie: { texte: 'Descriptif modifié', icone: '✏️' },
};

const quand = (iso: string) =>
  new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

export function HistoriqueTicket({ incidentId }: { incidentId: string }) {
  const [ouvert, setOuvert] = useState(false);
  const { data, isLoading } = useQuery({
    queryKey: ['historique-ticket', incidentId],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('historique_ticket', { p_incident_id: incidentId });
      if (error) throw error;
      return (data ?? []) as Evenement[];
    },
  });

  const evenements = data ?? [];
  // Qui a fait quoi, en résumé (à côté du ticket)
  const dernier = (actions: string[]) => [...evenements].reverse().find((e) => actions.includes(e.action));
  const resume = [
    { label: 'Créé par', e: dernier(['cree']) },
    { label: 'Validé par', e: dernier(['valide']) },
    { label: 'Refusé par', e: dernier(['refuse']) },
    { label: 'Travaillé par', e: dernier(['intervention_debut', 'intervention_fin']) },
    { label: 'Résolu par', e: dernier(['resolu']) },
  ].filter((r) => r.e?.qui);

  if (isLoading || evenements.length === 0) return null;

  return (
    <div className="bg-bg-card rounded-xl border border-white/[0.06] p-3.5 my-3">
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-[12px]">
        {resume.map((r) => (
          <span key={r.label}>
            <span className="text-dim">{r.label} </span>
            <span className="font-semibold">{r.e!.qui}</span>
          </span>
        ))}
      </div>
      <button onClick={() => setOuvert(!ouvert)} className="mt-2 text-[12px] text-nikito-cyan min-h-[36px]">
        {ouvert ? '▲ Masquer l’historique' : `▼ Voir tout l’historique (${evenements.length})`}
      </button>
      {ouvert && (
        <ol className="mt-1 flex flex-col">
          {evenements.map((e, i) => {
            const l = LIBELLES[e.action] ?? { texte: e.action, icone: '•' };
            return (
              <li key={i} className="flex gap-3 py-1.5 border-t border-white/[0.04] text-[12px]">
                <span className="w-[86px] shrink-0 text-dim">{quand(e.le)}</span>
                <span className="shrink-0">{l.icone}</span>
                <span className="min-w-0">
                  <span className={cn('font-semibold', l.couleur)}>{l.texte}</span>
                  {e.action === 'assigne' && e.detail ? <span> {e.detail}</span> : null}
                  {e.qui && <span className="text-dim"> · par {e.qui}</span>}
                  {e.detail && e.action !== 'assigne' && <span className="block text-dim">{e.detail}</span>}
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
