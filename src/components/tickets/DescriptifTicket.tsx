import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { useToast } from '@/components/ui/ToastProvider';

/**
 * Descriptif du ticket, modifiable par la direction, le chef de maintenance,
 * les directeurs de parc (leurs parcs) et les managers principaux (badge MGR).
 * Même règle en base : peut_modifier_descriptif_ticket. L'ancien texte reste dans l'historique.
 */
export function DescriptifTicket({ incidentId, description }: { incidentId: string; description: string | null }) {
  const [edition, setEdition] = useState(false);
  const [texte, setTexte] = useState(description ?? '');
  const [envoi, setEnvoi] = useState(false);
  const qc = useQueryClient();
  const toast = useToast();

  const enregistrer = async () => {
    setEnvoi(true);
    const { error } = await supabase.rpc('modifier_descriptif_ticket', {
      p_incident_id: incidentId,
      p_description: texte,
    });
    setEnvoi(false);
    if (error) {
      toast.error(error.message || 'Impossible de modifier le descriptif');
      return;
    }
    toast.success('Descriptif modifié');
    setEdition(false);
    qc.invalidateQueries({ queryKey: ['incidents'] });
    qc.invalidateQueries({ queryKey: ['historique-ticket', incidentId] });
  };

  return (
    <div className="bg-bg-card rounded-xl px-4 py-3 border border-white/[0.06]">
      <div className="flex items-center justify-between gap-2 mb-1">
        <div className="text-[11px] text-dim uppercase tracking-wider">Descriptif du ticket</div>
        {!edition && (
          <button
            onClick={() => {
              setTexte(description ?? '');
              setEdition(true);
            }}
            className="px-3 rounded-lg text-[12px] font-semibold min-h-[36px] border border-nikito-cyan/40 text-nikito-cyan"
          >
            ✏️ Modifier
          </button>
        )}
      </div>
      {edition ? (
        <>
          <textarea
            value={texte}
            onChange={(e) => setTexte(e.target.value)}
            rows={4}
            autoFocus
            placeholder="Décris le problème…"
            className="w-full bg-bg-app border border-white/[0.08] rounded-[8px] p-2.5 text-[14px] text-text outline-none focus:border-nikito-cyan resize-y placeholder:text-faint"
          />
          <div className="flex gap-2 mt-2 justify-end">
            <button
              onClick={() => setEdition(false)}
              disabled={envoi}
              className="px-4 rounded-lg text-[13px] min-h-[40px] border border-white/[0.12] text-dim"
            >
              Annuler
            </button>
            <button
              onClick={enregistrer}
              disabled={envoi}
              className="px-4 rounded-lg text-[13px] font-bold min-h-[40px] bg-gradient-cta text-text disabled:opacity-50"
            >
              {envoi ? 'Enregistrement…' : 'Enregistrer'}
            </button>
          </div>
          <div className="text-[11px] text-faint mt-1.5">L'ancien texte et l'auteur de la modification sont conservés dans l'historique.</div>
        </>
      ) : (
        <div className={description ? 'text-[14px] whitespace-pre-line' : 'text-[14px] text-faint'}>
          {description || 'Pas de description'}
        </div>
      )}
    </div>
  );
}
