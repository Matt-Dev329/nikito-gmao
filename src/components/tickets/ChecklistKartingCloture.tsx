import { cn } from '@/lib/utils';
import { POINTS_CHECKLIST_KARTING, checklistKartingComplete, type ChecklistKarting } from '@/lib/checklistKarting';

/** Clôture d'un ticket karting : 4 vérifications Oui / Non, en gros */
export function ChecklistKartingCloture({
  valeur,
  onChange,
  desactive,
}: {
  valeur: ChecklistKarting;
  onChange: (v: ChecklistKarting) => void;
  desactive?: boolean;
}) {
  const complete = checklistKartingComplete(valeur);
  return (
    <div className={cn('bg-bg-card rounded-xl p-3.5 px-4 border-2', complete ? 'border-white/[0.06]' : 'border-amber/60')}>
      <div className="text-[16px] font-bold mb-1">🏎️ Vérifications karting *</div>
      <div className="text-[12px] text-dim mb-3">Obligatoire pour fermer le ticket : réponds Oui ou Non à chaque point.</div>
      <div className="flex flex-col gap-3">
        {POINTS_CHECKLIST_KARTING.map((p) => {
          const v = valeur[p.cle];
          return (
            <div key={p.cle} className="flex flex-col gap-2">
              <div className="text-[15px] font-semibold">{p.libelle} ?</div>
              <div className="flex gap-2.5">
                <button
                  type="button"
                  disabled={desactive}
                  onClick={() => onChange({ ...valeur, [p.cle]: true })}
                  className={cn(
                    'flex-1 py-3.5 rounded-[10px] text-[16px] font-bold min-h-[52px]',
                    v === true ? 'bg-gradient-to-r from-green to-lime text-bg-app' : 'bg-bg-deep border border-white/10 text-text'
                  )}
                >
                  Oui
                </button>
                <button
                  type="button"
                  disabled={desactive}
                  onClick={() => onChange({ ...valeur, [p.cle]: false })}
                  className={cn(
                    'flex-1 py-3.5 rounded-[10px] text-[16px] font-bold min-h-[52px]',
                    v === false ? 'bg-red text-text' : 'bg-bg-deep border border-white/10 text-text'
                  )}
                >
                  Non
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
