import { useState, type ReactNode } from 'react';
import { supabase } from '@/lib/supabase';
import { cn } from '@/lib/utils';
import { aujourdhuiParis } from '@/lib/dates';
import { useToast } from '@/components/ui/ToastProvider';
import { ZoneSignature } from '@/components/ui/ZoneSignature';
import { useSignedUrls } from '@/hooks/useSignedUrl';
import {
  CHAMPS_A_COMPLETER,
  FicheReflexeAirspace,
  ProcedureEvacuationAirspace,
  type InfosAirspace,
} from '@/pages/procedures/ContenuEvacuationAirspace';

export interface ExerciceProcedure {
  id: string;
  date_exercice: string;
  participants: string | null;
  temps_evacuation: string | null;
  remarques: string | null;
}

export interface EmargementProcedure {
  id: string;
  nom: string;
  poste: string | null;
  date_formation: string;
  formateur: string | null;
  /** Comptes connectés : chemin de la signature ; staff : seulement « signé » */
  signature_path?: string | null;
  signe?: boolean;
}

export interface Procedure {
  id: string;
  parc_id: string;
  code: string;
  titre: string;
  infos: InfosAirspace;
  maj_le: string;
  parc?: { code: string; nom: string } | null;
  exercices: ExerciceProcedure[];
  emargements: EmargementProcedure[];
}

const champ =
  'w-full bg-bg-deep border border-white/[0.08] rounded-[10px] px-3 text-text text-[14px] outline-none focus:border-nikito-cyan min-h-[44px]';
const dateFr = (d: string | null) => (d ? new Date(`${d.slice(0, 10)}T12:00:00`).toLocaleDateString('fr-FR') : '—');

function Bloc({ titre, children, droite }: { titre: string; children: ReactNode; droite?: ReactNode }) {
  return (
    <section className="bg-bg-card rounded-xl border border-white/[0.06] p-4">
      <div className="flex items-center justify-between gap-3 mb-3">
        <h2 className="text-[15px] font-semibold m-0">{titre}</h2>
        {droite}
      </div>
      {children}
    </section>
  );
}

/**
 * Une procédure : fiche réflexe, procédure complète, champs à compléter,
 * registre des exercices et feuille d'émargement. `modifiable` = saisie
 * autorisée (pas les techniciens ni le staff, cf RLS procedure_modifiable).
 */
export function VueProcedure({
  procedure,
  modifiable,
  nomUtilisateur,
  onMaj,
}: {
  procedure: Procedure;
  modifiable: boolean;
  nomUtilisateur?: string;
  onMaj?: () => void;
}) {
  const [complete, setComplete] = useState(false);
  return (
    <div className="flex flex-col gap-4">
      <FicheReflexeAirspace />

      <Bloc
        titre="📄 Procédure complète"
        droite={
          <button onClick={() => setComplete((v) => !v)} className="text-[13px] text-nikito-cyan min-h-[40px] px-2">
            {complete ? 'Replier' : 'Lire la procédure'}
          </button>
        }
      >
        {complete ? (
          <ProcedureEvacuationAirspace infos={procedure.infos} />
        ) : (
          <p className="text-[13px] text-dim m-0">
            Rôles, vérifications avant l’ouverture, conduite à tenir, cas particuliers, remise en service, moyens techniques et formation.
          </p>
        )}
      </Bloc>

      <ChampsACompleter procedure={procedure} modifiable={modifiable} onMaj={onMaj} />
      <RegistreExercices procedure={procedure} modifiable={modifiable} onMaj={onMaj} />
      <Emargement procedure={procedure} modifiable={modifiable} nomUtilisateur={nomUtilisateur} onMaj={onMaj} />
    </div>
  );
}

function ChampsACompleter({ procedure, modifiable, onMaj }: { procedure: Procedure; modifiable: boolean; onMaj?: () => void }) {
  const toast = useToast();
  const [edition, setEdition] = useState(false);
  const [valeurs, setValeurs] = useState<InfosAirspace>(procedure.infos);
  const [envoi, setEnvoi] = useState(false);

  const enregistrer = async () => {
    setEnvoi(true);
    const infos = Object.fromEntries(CHAMPS_A_COMPLETER.map((c) => [c.cle, valeurs[c.cle]?.trim() || null]));
    const { data: moi } = await supabase.rpc('current_utilisateur_id');
    const { error } = await supabase
      .from('procedures_parc')
      .update({ infos: { ...procedure.infos, ...infos }, maj_le: new Date().toISOString(), maj_par_id: moi ?? null })
      .eq('id', procedure.id);
    setEnvoi(false);
    if (error) return toast.error(error.message);
    toast.success('Procédure mise à jour');
    setEdition(false);
    onMaj?.();
  };

  return (
    <Bloc
      titre="✏️ Informations à compléter"
      droite={
        modifiable &&
        !edition && (
          <button onClick={() => setEdition(true)} className="text-[13px] text-nikito-cyan min-h-[40px] px-2">
            Modifier
          </button>
        )
      }
    >
      <div className="flex flex-col gap-3">
        {CHAMPS_A_COMPLETER.map((c) => (
          <div key={c.cle}>
            <div className="text-[12px] text-dim">{c.label}</div>
            {edition ? (
              <input
                value={valeurs[c.cle] ?? ''}
                onChange={(e) => setValeurs((v) => ({ ...v, [c.cle]: e.target.value }))}
                placeholder={c.aide}
                className={cn(champ, 'mt-1')}
              />
            ) : procedure.infos[c.cle] ? (
              <div className="text-[14px] font-semibold">{procedure.infos[c.cle]}</div>
            ) : (
              <div className="text-[14px] text-amber">À compléter</div>
            )}
          </div>
        ))}
        {edition && (
          <div className="flex gap-2">
            <button
              disabled={envoi}
              onClick={enregistrer}
              className="bg-gradient-cta text-text px-5 rounded-[10px] text-[13px] font-bold min-h-[44px] disabled:opacity-50"
            >
              Enregistrer
            </button>
            <button
              onClick={() => {
                setValeurs(procedure.infos);
                setEdition(false);
              }}
              className="border border-white/[0.08] px-5 rounded-[10px] text-[13px] min-h-[44px]"
            >
              Annuler
            </button>
          </div>
        )}
      </div>
    </Bloc>
  );
}

async function retirerLigne(table: 'procedure_exercices' | 'procedure_emargements', id: string) {
  return supabase.from(table).update({ supprime_le: new Date().toISOString() }).eq('id', id);
}

function RegistreExercices({ procedure, modifiable, onMaj }: { procedure: Procedure; modifiable: boolean; onMaj?: () => void }) {
  const toast = useToast();
  const [ouvert, setOuvert] = useState(false);
  const [date, setDate] = useState(aujourdhuiParis());
  const [participants, setParticipants] = useState('');
  const [temps, setTemps] = useState('');
  const [remarques, setRemarques] = useState('');
  const [envoi, setEnvoi] = useState(false);

  const ajouter = async () => {
    if (!date) return;
    setEnvoi(true);
    const { data: moi } = await supabase.rpc('current_utilisateur_id');
    const { error } = await supabase.from('procedure_exercices').insert({
      procedure_id: procedure.id,
      date_exercice: date,
      participants: participants.trim() || null,
      temps_evacuation: temps.trim() || null,
      remarques: remarques.trim() || null,
      saisi_par_id: moi ?? null,
    });
    setEnvoi(false);
    if (error) return toast.error(error.message);
    toast.success('Exercice ajouté au registre');
    setParticipants('');
    setTemps('');
    setRemarques('');
    setOuvert(false);
    onMaj?.();
  };

  const retirer = async (id: string) => {
    if (!window.confirm('Retirer cet exercice du registre ?')) return;
    const { error } = await retirerLigne('procedure_exercices', id);
    if (error) return toast.error(error.message);
    onMaj?.();
  };

  const dernier = procedure.exercices[0]?.date_exercice ?? null;
  const joursDepuis = dernier ? Math.floor((Date.now() - new Date(`${dernier}T12:00:00`).getTime()) / 86_400_000) : null;

  return (
    <Bloc
      titre="⏱️ Registre des exercices d’évacuation"
      droite={
        modifiable && (
          <button onClick={() => setOuvert((v) => !v)} className="text-[13px] text-nikito-cyan min-h-[40px] px-2">
            {ouvert ? 'Annuler' : '+ Ajouter'}
          </button>
        )
      }
    >
      <p className={cn('text-[12px] mt-0 mb-3', joursDepuis === null || joursDepuis > 92 ? 'text-amber' : 'text-dim')}>
        Au moins un exercice chronométré par trimestre.{' '}
        {joursDepuis === null ? 'Aucun exercice enregistré pour l’instant.' : joursDepuis === 0 ? 'Dernier exercice aujourd’hui.' : `Dernier exercice il y a ${joursDepuis} jour${joursDepuis > 1 ? 's' : ''}.`}
      </p>
      {ouvert && (
        <div className="grid md:grid-cols-2 gap-2 mb-3">
          <label className="text-[12px] text-dim">
            Date
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={cn(champ, 'mt-1')} />
          </label>
          <label className="text-[12px] text-dim">
            Temps d’évacuation
            <input value={temps} onChange={(e) => setTemps(e.target.value)} placeholder="ex. 1 min 40" className={cn(champ, 'mt-1')} />
          </label>
          <label className="text-[12px] text-dim md:col-span-2">
            Participants
            <input value={participants} onChange={(e) => setParticipants(e.target.value)} placeholder="Noms des participants" className={cn(champ, 'mt-1')} />
          </label>
          <label className="text-[12px] text-dim md:col-span-2">
            Remarques et actions
            <textarea value={remarques} onChange={(e) => setRemarques(e.target.value)} rows={2} className={cn(champ, 'mt-1 py-2')} />
          </label>
          <button
            disabled={envoi || !date}
            onClick={ajouter}
            className="bg-gradient-cta text-text px-5 rounded-[10px] text-[13px] font-bold min-h-[44px] disabled:opacity-50 md:col-span-2"
          >
            Enregistrer l’exercice
          </button>
        </div>
      )}
      {procedure.exercices.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-[13px] border-collapse">
            <thead>
              <tr className="text-left text-[11px] uppercase tracking-wide text-dim">
                <th className="font-normal px-1 py-1.5">Date</th>
                <th className="font-normal px-1 py-1.5">Participants</th>
                <th className="font-normal px-1 py-1.5">Temps</th>
                <th className="font-normal px-1 py-1.5">Remarques et actions</th>
                {modifiable && <th />}
              </tr>
            </thead>
            <tbody>
              {procedure.exercices.map((x) => (
                <tr key={x.id} className="border-t border-white/[0.06] align-top">
                  <td className="px-1 py-2 whitespace-nowrap">{dateFr(x.date_exercice)}</td>
                  <td className="px-1 py-2">{x.participants ?? '—'}</td>
                  <td className="px-1 py-2 whitespace-nowrap font-semibold">{x.temps_evacuation ?? '—'}</td>
                  <td className="px-1 py-2">{x.remarques ?? '—'}</td>
                  {modifiable && (
                    <td className="px-1 py-2 text-right">
                      <button onClick={() => retirer(x.id)} className="text-[12px] text-red min-h-[32px] px-1">
                        Retirer
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Bloc>
  );
}

function Emargement({
  procedure,
  modifiable,
  nomUtilisateur,
  onMaj,
}: {
  procedure: Procedure;
  modifiable: boolean;
  nomUtilisateur?: string;
  onMaj?: () => void;
}) {
  const toast = useToast();
  const [ouvert, setOuvert] = useState(false);
  const [nom, setNom] = useState('');
  const [poste, setPoste] = useState('Opérateur Airspace');
  const [date, setDate] = useState(aujourdhuiParis());
  const [formateur, setFormateur] = useState(nomUtilisateur ?? '');
  const [signature, setSignature] = useState<Blob | null>(null);
  const [cleSignature, setCleSignature] = useState(0);
  const [envoi, setEnvoi] = useState(false);
  const { data: urls } = useSignedUrls(
    procedure.emargements.map((m) => m.signature_path),
    'alba-signatures'
  );

  const ajouter = async () => {
    if (!nom.trim() || !date || !signature) return;
    setEnvoi(true);
    try {
      const id = crypto.randomUUID();
      const chemin = `procedures/${procedure.parc?.code ?? 'parc'}/${procedure.code}/${id}.png`;
      const { error: e1 } = await supabase.storage.from('alba-signatures').upload(chemin, signature, { contentType: 'image/png', upsert: false });
      if (e1) throw e1;
      const { data: moi } = await supabase.rpc('current_utilisateur_id');
      const { error } = await supabase.from('procedure_emargements').insert({
        id,
        procedure_id: procedure.id,
        nom: nom.trim(),
        poste: poste.trim() || null,
        date_formation: date,
        formateur: formateur.trim() || null,
        signature_path: chemin,
        saisi_par_id: moi ?? null,
      });
      if (error) throw error;
      toast.success('Émargement enregistré');
      setNom('');
      setSignature(null);
      setCleSignature((k) => k + 1);
      setOuvert(false);
      onMaj?.();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setEnvoi(false);
    }
  };

  const retirer = async (id: string) => {
    if (!window.confirm('Retirer cette ligne de la feuille d’émargement ?')) return;
    const { error } = await retirerLigne('procedure_emargements', id);
    if (error) return toast.error(error.message);
    onMaj?.();
  };

  return (
    <Bloc
      titre="✍️ Feuille d’émargement"
      droite={
        modifiable && (
          <button onClick={() => setOuvert((v) => !v)} className="text-[13px] text-nikito-cyan min-h-[40px] px-2">
            {ouvert ? 'Annuler' : '+ Faire signer'}
          </button>
        )
      }
    >
      <p className="text-[12px] text-dim mt-0 mb-3">
        En signant, la personne certifie avoir été formée à la procédure d’évacuation de l’Airspace de Nikito SGDB en cas de coupure de courant et savoir
        l’appliquer. {procedure.emargements.length} personne{procedure.emargements.length > 1 ? 's' : ''} formée
        {procedure.emargements.length > 1 ? 's' : ''}.
      </p>
      {ouvert && (
        <div className="grid md:grid-cols-2 gap-2 mb-3">
          <label className="text-[12px] text-dim">
            Nom et prénom
            <input value={nom} onChange={(e) => setNom(e.target.value)} className={cn(champ, 'mt-1')} />
          </label>
          <label className="text-[12px] text-dim">
            Poste
            <input value={poste} onChange={(e) => setPoste(e.target.value)} className={cn(champ, 'mt-1')} />
          </label>
          <label className="text-[12px] text-dim">
            Date de formation
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={cn(champ, 'mt-1')} />
          </label>
          <label className="text-[12px] text-dim">
            Formateur
            <input value={formateur} onChange={(e) => setFormateur(e.target.value)} className={cn(champ, 'mt-1')} />
          </label>
          <ZoneSignature key={cleSignature} libelle="Signature de la personne formée" onChange={setSignature} className="md:col-span-2" />
          <button
            disabled={envoi || !nom.trim() || !date || !signature}
            onClick={ajouter}
            className="bg-gradient-cta text-text px-5 rounded-[10px] text-[13px] font-bold min-h-[44px] disabled:opacity-50 md:col-span-2"
          >
            Enregistrer la signature
          </button>
        </div>
      )}
      {procedure.emargements.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-[13px] border-collapse">
            <thead>
              <tr className="text-left text-[11px] uppercase tracking-wide text-dim">
                <th className="font-normal px-1 py-1.5">Nom et prénom</th>
                <th className="font-normal px-1 py-1.5">Poste</th>
                <th className="font-normal px-1 py-1.5">Date</th>
                <th className="font-normal px-1 py-1.5">Formateur</th>
                <th className="font-normal px-1 py-1.5">Signature</th>
                {modifiable && <th />}
              </tr>
            </thead>
            <tbody>
              {procedure.emargements.map((m) => {
                const url = m.signature_path ? urls?.[m.signature_path] : undefined;
                return (
                  <tr key={m.id} className="border-t border-white/[0.06] align-middle">
                    <td className="px-1 py-2 font-semibold">{m.nom}</td>
                    <td className="px-1 py-2">{m.poste ?? '—'}</td>
                    <td className="px-1 py-2 whitespace-nowrap">{dateFr(m.date_formation)}</td>
                    <td className="px-1 py-2">{m.formateur ?? '—'}</td>
                    <td className="px-1 py-2">
                      {url ? (
                        <img src={url} alt={`Signature de ${m.nom}`} className="h-10 rounded bg-white" />
                      ) : m.signature_path || m.signe ? (
                        <span className="text-green">✓ signé</span>
                      ) : (
                        <span className="text-amber">non signé</span>
                      )}
                    </td>
                    {modifiable && (
                      <td className="px-1 py-2 text-right">
                        <button onClick={() => retirer(m.id)} className="text-[12px] text-red min-h-[32px] px-1">
                          Retirer
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Bloc>
  );
}
