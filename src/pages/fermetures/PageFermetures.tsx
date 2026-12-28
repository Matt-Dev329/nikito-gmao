import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { useToast } from '@/components/ui/ToastProvider';
import { useParcs } from '@/hooks/queries/useReferentiel';
import { cn } from '@/lib/utils';
import { PhotosMultiples } from '@/components/shared/PhotosMultiples';
import { useSignedUrls } from '@/hooks/useSignedUrl';
import { CAUSES_FERMETURE, activitesDuParc, dureeLisible, type FermetureActivite } from '@/lib/fermetures';

const dateHeure = (iso: string) =>
  new Date(iso).toLocaleString('fr-FR', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

/** Valeur d'un champ datetime-local (heure locale) */
const versChampDate = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};

/** Vignettes des photos d'une fermeture (clic : ouvre en grand) */
function PhotosFermeture({ chemins }: { chemins: string[] }) {
  const { data: urls } = useSignedUrls(chemins, 'alba-incidents');
  if (chemins.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-2 mt-1">
      {chemins.map((c, i) =>
        urls?.[c] ? (
          <a key={c} href={urls[c]} target="_blank" rel="noreferrer" className="w-20 h-20 rounded-lg overflow-hidden bg-bg-deep">
            <img src={urls[c]} alt={`Photo ${i + 1}`} loading="lazy" className="w-full h-full object-cover" />
          </a>
        ) : (
          <div key={c} className="w-20 h-20 rounded-lg bg-bg-deep animate-pulse" />
        )
      )}
    </div>
  );
}

const invaliderFermetures = (qc: ReturnType<typeof useQueryClient>) => {
  qc.invalidateQueries({ queryKey: ['fermetures_activite'] });
  qc.invalidateQueries({ queryKey: ['zones_fermees'] });
  qc.invalidateQueries({ queryKey: ['points_controle'] });
};

const champ = 'bg-bg-app border border-white/10 rounded-lg px-3 min-h-[44px] text-[14px] w-full';

function useFermetures() {
  return useQuery({
    queryKey: ['fermetures_activite'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('fermetures_activite')
        .select('*, parcs(code, nom)')
        .order('ferme_le', { ascending: false })
        .limit(200);
      if (error) throw error;
      return (data ?? []) as FermetureActivite[];
    },
  });
}

/** Fermetures d'activité : signaler qu'une activité est fermée (cause, zone, réouverture prévue), puis la rouvrir */
export function PageFermetures() {
  const { data: fermetures = [], isLoading } = useFermetures();
  const { data: parcs = [] } = useParcs();
  const [parcFiltre, setParcFiltre] = useState<string>('');
  const [nouvelle, setNouvelle] = useState(false);
  const [aRouvrir, setARouvrir] = useState<FermetureActivite | null>(null);

  const parcsVisibles = parcs.filter((p) => p.code !== 'ECO');
  const liste = parcFiltre ? fermetures.filter((f) => f.parc_id === parcFiltre) : fermetures;
  const enCours = liste.filter((f) => !f.rouvert_le);
  const historique = liste.filter((f) => f.rouvert_le);

  return (
    <div className="p-4 md:p-6 max-w-4xl mx-auto flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex-1 min-w-[200px]">
          <h1 className="text-[20px] font-bold">⛔ Fermetures d’activité</h1>
          <div className="text-[13px] text-dim">Signale une activité fermée avec la cause, puis rouvre-la quand c’est réglé.</div>
        </div>
        <button
          onClick={() => setNouvelle(true)}
          className="px-4 min-h-[44px] rounded-[10px] text-[14px] font-bold bg-gradient-cta text-text"
        >
          ⛔ Signaler une fermeture
        </button>
      </div>

      {parcsVisibles.length > 1 && (
        <select value={parcFiltre} onChange={(e) => setParcFiltre(e.target.value)} className={cn(champ, 'md:max-w-xs')}>
          <option value="">Tous les parcs</option>
          {parcsVisibles.map((p) => (
            <option key={p.id} value={p.id}>
              {p.nom}
            </option>
          ))}
        </select>
      )}

      <section className="flex flex-col gap-2">
        <h2 className="text-[13px] text-dim uppercase tracking-wider">En cours ({enCours.length})</h2>
        {isLoading ? (
          <div className="text-[13px] text-dim">Chargement…</div>
        ) : enCours.length === 0 ? (
          <div className="bg-bg-card rounded-xl px-4 py-3 text-[13px] text-dim">✅ Aucune activité fermée en ce moment.</div>
        ) : (
          enCours.map((f) => {
            const enRetard = !!f.reouverture_prevue && new Date(f.reouverture_prevue).getTime() < Date.now();
            return (
              <div key={f.id} className="bg-bg-card rounded-xl border border-red/40 px-4 py-3 flex flex-col gap-1.5">
                <div className="flex flex-wrap items-center gap-2 text-[14px]">
                  <span className="text-[11px] font-semibold bg-red/15 text-red px-2 py-0.5 rounded-md">Fermé</span>
                  <strong>{f.activite}</strong>
                  {f.perimetre && <span className="text-dim">· {f.perimetre}</span>}
                  <span className="text-nikito-cyan font-semibold">{f.parcs?.code}</span>
                  <span className="text-dim text-[12px] ml-auto">depuis {dureeLisible(f.ferme_le, null)}</span>
                </div>
                <div className="text-[13px]">
                  <span className="text-dim">Cause :</span> <strong>{f.cause}</strong>
                </div>
                {f.detail && <div className="text-[13px] whitespace-pre-wrap">{f.detail}</div>}
                <PhotosFermeture chemins={f.photos ?? []} />
                {!f.perimetre && (
                  <div className="text-[12px] text-dim">🔒 Retiré des contrôles staff et technicien jusqu’à la réouverture.</div>
                )}
                <div className="text-[12px] text-dim">
                  Fermé le {dateHeure(f.ferme_le)}
                  {f.declare_par_nom ? ` par ${f.declare_par_nom}` : ''}
                  {f.reouverture_prevue && (
                    <span className={cn(enRetard && 'text-amber font-semibold')}>
                      {' '}
                      · réouverture prévue {dateHeure(f.reouverture_prevue)}
                      {enRetard ? ' (dépassée)' : ''}
                    </span>
                  )}
                </div>
                <div>
                  <button
                    onClick={() => setARouvrir(f)}
                    className="mt-1 px-4 min-h-[44px] rounded-[10px] text-[13px] font-bold bg-green/20 text-green border border-green/40"
                  >
                    ✓ Rouvrir l’activité
                  </button>
                </div>
              </div>
            );
          })
        )}
      </section>

      {historique.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-[13px] text-dim uppercase tracking-wider">Historique</h2>
          {historique.map((f) => (
            <div key={f.id} className="bg-bg-card rounded-xl border border-white/[0.06] px-4 py-2.5 flex flex-col gap-1">
              <div className="flex flex-wrap items-center gap-2 text-[13px]">
                <span className="text-[11px] bg-green/15 text-green px-2 py-0.5 rounded-md">Rouvert</span>
                <strong>{f.activite}</strong>
                {f.perimetre && <span className="text-dim">· {f.perimetre}</span>}
                <span className="text-nikito-cyan font-semibold">{f.parcs?.code}</span>
                <span className="text-dim text-[12px] ml-auto">fermé {dureeLisible(f.ferme_le, f.rouvert_le)}</span>
              </div>
              <div className="text-[12px] text-dim">
                {f.cause}
                {f.detail ? ` · ${f.detail}` : ''}
              </div>
              <div className="text-[12px] text-dim">
                Du {dateHeure(f.ferme_le)} au {dateHeure(f.rouvert_le as string)}
                {f.rouvert_par_nom ? ` · rouvert par ${f.rouvert_par_nom}` : ''}
                {f.note_reouverture ? ` · ${f.note_reouverture}` : ''}
              </div>
              <PhotosFermeture chemins={f.photos ?? []} />
            </div>
          ))}
        </section>
      )}

      {nouvelle && <ModaleFermeture parcs={parcsVisibles} onClose={() => setNouvelle(false)} />}
      {aRouvrir && <ModaleReouverture fermeture={aRouvrir} onClose={() => setARouvrir(null)} />}
    </div>
  );
}

function Puces({ options, valeur, onChange }: { options: string[]; valeur: string; onChange: (v: string) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((o) => (
        <button
          key={o}
          type="button"
          onClick={() => onChange(o)}
          className={cn(
            'px-3 min-h-[40px] rounded-[10px] text-[13px] border',
            valeur === o ? 'border-nikito-cyan bg-nikito-cyan/15 text-text font-semibold' : 'border-white/10 text-dim'
          )}
        >
          {o}
        </button>
      ))}
    </div>
  );
}

function ModaleFermeture({ parcs, onClose }: { parcs: { id: string; code: string; nom: string }[]; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [parcId, setParcId] = useState(parcs.length === 1 ? parcs[0].id : '');
  const [activite, setActivite] = useState('');
  const [activiteAutre, setActiviteAutre] = useState('');
  const [perimetre, setPerimetre] = useState('');
  const [cause, setCause] = useState('');
  const [causeAutre, setCauseAutre] = useState('');
  const [detail, setDetail] = useState('');
  const [fermeLe, setFermeLe] = useState(versChampDate(new Date()));
  const [reouverture, setReouverture] = useState('');
  const [photos, setPhotos] = useState<string[]>([]);
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);

  const parc = parcs.find((p) => p.id === parcId);
  const activites = useMemo(() => activitesDuParc(parc?.code), [parc?.code]);
  const activiteFinale = activite === 'Autre' ? activiteAutre.trim() : activite;
  const causeFinale = cause === 'Autre' ? (causeAutre.trim() ? `Autre : ${causeAutre.trim()}` : '') : cause;
  const valide = !!parcId && !!activiteFinale && !!causeFinale && !!fermeLe;

  const enregistrer = async () => {
    if (!valide) return;
    setEnvoi(true);
    setErreur(null);
    try {
      const { data: id, error } = await supabase.rpc('declarer_fermeture_activite', {
        p_parc_id: parcId,
        p_activite: activiteFinale,
        p_perimetre: perimetre.trim(),
        p_cause: causeFinale,
        p_detail: detail.trim(),
        p_ferme_le: new Date(fermeLe).toISOString(),
        p_reouverture_prevue: reouverture ? new Date(reouverture).toISOString() : null,
      });
      if (error) throw error;
      if (photos.length > 0 && id) {
        const { error: errPhotos } = await supabase.rpc('ajouter_photos_fermeture', { p_id: id, p_photos: photos });
        if (errPhotos) toast.error('Fermeture enregistrée, mais les photos n’ont pas pu être jointes');
      }
      toast.success(`${activiteFinale} signalé fermé${parc ? ` · ${parc.nom}` : ''}`);
      invaliderFermetures(qc);
      onClose();
    } catch (e) {
      setErreur(e instanceof Error ? e.message : 'Enregistrement impossible');
    } finally {
      setEnvoi(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[150] bg-black/60 flex items-end md:items-center justify-center md:p-4" onClick={onClose}>
      <div
        className="w-full md:max-w-[560px] max-h-[92vh] overflow-y-auto bg-bg-card rounded-t-[18px] md:rounded-[18px] border border-red/30 p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] flex flex-col gap-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="text-[16px] font-bold">⛔ Signaler une fermeture d’activité</div>

        {parcs.length > 1 && (
          <label className="flex flex-col gap-1.5">
            <span className="text-[13px] font-semibold">Parc</span>
            <select
              value={parcId}
              onChange={(e) => {
                setParcId(e.target.value);
                setActivite('');
              }}
              className={champ}
            >
              <option value="">Choisir le parc…</option>
              {parcs.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.nom}
                </option>
              ))}
            </select>
          </label>
        )}

        {parcId && (
          <div className="flex flex-col gap-1.5">
            <span className="text-[13px] font-semibold">Activité fermée</span>
            <Puces options={activites} valeur={activite} onChange={setActivite} />
            {activite === 'Autre' && (
              <input
                value={activiteAutre}
                onChange={(e) => setActiviteAutre(e.target.value)}
                placeholder="Quelle activité ?"
                className={champ}
              />
            )}
          </div>
        )}

        <label className="flex flex-col gap-1.5">
          <span className="text-[13px] font-semibold">
            Partie concernée <span className="font-normal text-dim">(facultatif, si ce n’est pas toute l’activité)</span>
          </span>
          <input
            value={perimetre}
            onChange={(e) => setPerimetre(e.target.value)}
            placeholder="Ex. : zone toboggan, piste 3, salle 12…"
            className={champ}
          />
        </label>

        <div className="flex flex-col gap-1.5">
          <span className="text-[13px] font-semibold">Cause</span>
          <Puces options={CAUSES_FERMETURE} valeur={cause} onChange={setCause} />
          {cause === 'Autre' && (
            <input value={causeAutre} onChange={(e) => setCauseAutre(e.target.value)} placeholder="Préciser la cause" className={champ} />
          )}
        </div>

        <label className="flex flex-col gap-1.5">
          <span className="text-[13px] font-semibold">
            Détails <span className="font-normal text-dim">(facultatif)</span>
          </span>
          <textarea
            value={detail}
            onChange={(e) => setDetail(e.target.value)}
            rows={3}
            maxLength={2000}
            placeholder="Ce qui s’est passé, ce qui est prévu, numéro de ticket…"
            className="bg-bg-app border border-white/10 rounded-lg px-3 py-2 text-[14px]"
          />
        </label>

        {parc && (
          <div className="flex flex-col gap-1.5">
            <span className="text-[13px] font-semibold">
              Photos <span className="font-normal text-dim">(facultatif)</span>
            </span>
            <PhotosMultiples
              bucketName="alba-incidents"
              storagePath={`${parc.code}/fermetures`}
              chemins={photos}
              onChange={setPhotos}
              label="📷 Ajouter une photo"
            />
          </div>
        )}

        <div className="grid sm:grid-cols-2 gap-3">
          <label className="flex flex-col gap-1.5">
            <span className="text-[13px] font-semibold">Fermé depuis</span>
            <input type="datetime-local" value={fermeLe} onChange={(e) => setFermeLe(e.target.value)} className={champ} />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-[13px] font-semibold">
              Réouverture prévue <span className="font-normal text-dim">(facultatif)</span>
            </span>
            <input type="datetime-local" value={reouverture} onChange={(e) => setReouverture(e.target.value)} className={champ} />
          </label>
        </div>

        <div className="text-[12px] text-dim">
          Les responsables du parc reçoivent une notification.
          {!perimetre.trim() && ' L’activité sort des contrôles staff et technicien jusqu’à sa réouverture.'}
        </div>
        {erreur && <div className="text-[13px] text-red">{erreur}</div>}

        <div className="flex gap-2 justify-end">
          <button onClick={onClose} className="px-4 min-h-[44px] rounded-[10px] text-[13px] text-dim">
            Annuler
          </button>
          <button
            onClick={enregistrer}
            disabled={!valide || envoi}
            className="px-4 min-h-[44px] rounded-[10px] text-[13px] font-bold bg-gradient-cta text-text disabled:opacity-50"
          >
            {envoi ? 'Enregistrement…' : 'Signaler la fermeture'}
          </button>
        </div>
      </div>
    </div>
  );
}

function ModaleReouverture({ fermeture, onClose }: { fermeture: FermetureActivite; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [note, setNote] = useState('');
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);

  const rouvrir = async () => {
    setEnvoi(true);
    setErreur(null);
    try {
      const { error } = await supabase.rpc('rouvrir_activite', { p_id: fermeture.id, p_note: note.trim() });
      if (error) throw error;
      toast.success(`${fermeture.activite} rouvert après ${dureeLisible(fermeture.ferme_le, null)}`);
      invaliderFermetures(qc);
      onClose();
    } catch (e) {
      setErreur(e instanceof Error ? e.message : 'Réouverture impossible');
    } finally {
      setEnvoi(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[150] bg-black/60 flex items-end md:items-center justify-center md:p-4" onClick={onClose}>
      <div
        className="w-full md:max-w-[460px] bg-bg-card rounded-t-[18px] md:rounded-[18px] border border-green/30 p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] flex flex-col gap-3"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="text-[16px] font-bold">✓ Rouvrir {fermeture.activite}</div>
        <div className="text-[13px] text-dim">
          {fermeture.parcs?.nom} · fermé depuis {dureeLisible(fermeture.ferme_le, null)} · {fermeture.cause}
        </div>
        <label className="flex flex-col gap-1">
          <span className="text-[12px] text-dim">Ce qui a été fait (facultatif)</span>
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={3}
            maxLength={1000}
            placeholder="Ex. : filet remplacé, contrôle OK"
            className="bg-bg-app border border-white/10 rounded-lg px-3 py-2 text-[14px]"
          />
        </label>
        {erreur && <div className="text-[13px] text-red">{erreur}</div>}
        <div className="flex gap-2 justify-end">
          <button onClick={onClose} className="px-4 min-h-[44px] rounded-[10px] text-[13px] text-dim">
            Annuler
          </button>
          <button
            onClick={rouvrir}
            disabled={envoi}
            className="px-4 min-h-[44px] rounded-[10px] text-[13px] font-bold bg-green/20 text-green border border-green/40 disabled:opacity-50"
          >
            {envoi ? 'Enregistrement…' : 'Rouvrir l’activité'}
          </button>
        </div>
      </div>
    </div>
  );
}
