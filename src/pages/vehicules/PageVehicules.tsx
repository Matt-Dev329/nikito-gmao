import { useEffect, useMemo, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import QRCode from 'qrcode';
import { supabase } from '@/lib/supabase';
import { cn } from '@/lib/utils';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/components/ui/ToastProvider';
import { voitVehicules } from '@/lib/acces';

/** Suivi des véhicules de la société (réservé aux comptes acces_vehicules : Ryad + Matthieu) */

interface Voiture {
  id: string;
  immatriculation: string;
  marque: string | null;
  modele: string | null;
  annee: number | null;
  kilometrage: number;
  prochain_ct: string | null;
  prochaine_revision: string | null;
  revision_km: number | null;
  assurance_echeance: string | null;
  notes: string | null;
  vin: string | null;
  mise_en_circulation: string | null;
  date_achat: string | null;
  prix_achat: number | null;
  assureur: string | null;
  contrat_assurance: string | null;
  traceur_imei: string | null;
}

interface Emprunt {
  id: string;
  vehicule_id: string;
  emprunteur_nom: string;
  pris_le: string;
  km_depart: number;
  retour_prevu_le: string | null;
  motif: string | null;
  rendu_le: string | null;
  km_retour: number | null;
  probleme: string | null;
  rendu_par_nom?: string | null;
}

type TypeEntretien = 'revision' | 'ct' | 'reparation' | 'pneus' | 'assurance' | 'autre';
interface Entretien {
  id: string;
  vehicule_id: string;
  type: TypeEntretien;
  date_entretien: string;
  kilometrage: number | null;
  cout: number | null;
  prestataire: string | null;
  notes: string | null;
}

const TYPES_ENTRETIEN: Record<TypeEntretien, string> = {
  revision: 'Révision',
  ct: 'Contrôle technique',
  reparation: 'Réparation',
  pneus: 'Pneus',
  assurance: 'Assurance',
  autre: 'Autre',
};

export const URL_QR_VEHICULE = 'https://nikito.tech/vehicule';

const champ =
  'w-full bg-bg-deep border border-white/[0.08] rounded-[10px] p-3 text-text text-[13px] outline-none focus:border-nikito-cyan min-h-[44px]';
const dateFr = (d: string) => new Date(d.length === 10 ? `${d}T12:00:00` : d).toLocaleDateString('fr-FR');
const dateHeureFr = (d: string) =>
  new Date(d).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const km = (n: number) => `${n.toLocaleString('fr-FR')} km`;
const libelle = (v: { marque: string | null; modele: string | null }) => [v.marque, v.modele].filter(Boolean).join(' ');

/** Niveau d'une échéance : dépassée, dans les 30 jours, ou OK */
function niveau(date: string | null): 'depasse' | 'proche' | 'ok' | null {
  if (!date) return null;
  const jours = (new Date(`${date}T12:00:00`).getTime() - Date.now()) / 86_400_000;
  if (jours < 0) return 'depasse';
  if (jours <= 30) return 'proche';
  return 'ok';
}
const CLASSE_NIVEAU = {
  depasse: 'bg-red/15 text-red',
  proche: 'bg-amber/15 text-amber',
  ok: 'bg-white/[0.06] text-dim',
};

function useVoitures() {
  return useQuery({
    queryKey: ['voitures'],
    queryFn: async () => {
      const [v, e] = await Promise.all([
        supabase.from('voitures').select('*').eq('actif', true).order('immatriculation'),
        supabase.from('voitures_emprunts').select('*').is('rendu_le', null),
      ]);
      if (v.error) throw v.error;
      if (e.error) throw e.error;
      return { voitures: (v.data ?? []) as Voiture[], enCours: (e.data ?? []) as Emprunt[] };
    },
  });
}

export function PageVehicules() {
  const { utilisateur } = useAuth();
  const { data, isLoading } = useVoitures();
  const [ouvert, setOuvert] = useState<string | null>(null);
  const [ajout, setAjout] = useState(false);
  const [qr, setQr] = useState(false);

  if (utilisateur && !voitVehicules(utilisateur)) return <Navigate to="/gmao" replace />;

  const voitures = data?.voitures ?? [];
  const enCours = new Map((data?.enCours ?? []).map((e) => [e.vehicule_id, e]));
  const detail = voitures.find((v) => v.id === ouvert) ?? null;

  return (
    <div className="p-4 md:p-6 max-w-[1100px]">
      <div className="flex flex-wrap items-center gap-2 mb-1">
        <h1 className="text-xl font-bold flex-1">Véhicules</h1>
        <button onClick={() => setQr(true)} className="bg-white/[0.06] text-text px-4 rounded-[10px] text-[13px] font-semibold min-h-[44px]">
          QR code d’emprunt
        </button>
        <button onClick={() => setAjout(true)} className="bg-gradient-cta text-text px-4 rounded-[10px] text-[13px] font-bold min-h-[44px]">
          + Ajouter un véhicule
        </button>
      </div>
      <p className="text-[13px] text-dim mb-4">
        Kilométrage, révisions, contrôles techniques et emprunts. Toi et Matthieu recevez un rappel dans le récap de 18 h 30 jours avant chaque échéance.
      </p>

      {ajout && <FormulaireVoiture onFini={(id) => { setAjout(false); if (id) setOuvert(id); }} />}

      {isLoading ? (
        <div className="text-dim text-sm">Chargement…</div>
      ) : voitures.length === 0 ? (
        <div className="bg-bg-card rounded-xl border border-white/[0.06] p-6 text-center text-dim text-[13px]">
          Aucun véhicule pour l’instant. Ajoute le premier avec « + Ajouter un véhicule ».
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {voitures.map((v) => (
            <CarteVoiture key={v.id} voiture={v} emprunt={enCours.get(v.id)} onOuvrir={() => setOuvert(v.id)} />
          ))}
        </div>
      )}

      {detail && <DetailVoiture voiture={detail} emprunt={enCours.get(detail.id)} onFermer={() => setOuvert(null)} />}
      {qr && <ModaleQr onFermer={() => setQr(false)} />}
    </div>
  );
}

function Echeances({ v }: { v: Voiture }) {
  const items: [string, string | null][] = [
    ['CT', v.prochain_ct],
    ['Révision', v.prochaine_revision],
    ['Assurance', v.assurance_echeance],
  ];
  const kmRestant = v.revision_km != null ? v.revision_km - v.kilometrage : null;
  return (
    <div className="flex flex-wrap gap-1.5">
      {items.map(([nom, d]) => {
        const n = niveau(d);
        return n ? (
          <span key={nom} className={cn('text-[11px] px-2 py-0.5 rounded font-semibold', CLASSE_NIVEAU[n])}>
            {nom} {dateFr(d!)}
          </span>
        ) : null;
      })}
      {kmRestant != null && (
        <span
          className={cn(
            'text-[11px] px-2 py-0.5 rounded font-semibold',
            kmRestant <= 0 ? CLASSE_NIVEAU.depasse : kmRestant <= 1000 ? CLASSE_NIVEAU.proche : CLASSE_NIVEAU.ok
          )}
        >
          Révision à {km(v.revision_km!)}
        </span>
      )}
    </div>
  );
}

function CarteVoiture({ voiture: v, emprunt, onOuvrir }: { voiture: Voiture; emprunt?: Emprunt; onOuvrir: () => void }) {
  return (
    <button
      onClick={onOuvrir}
      className="text-left bg-bg-card rounded-xl border border-white/[0.06] hover:border-nikito-cyan/40 p-4 flex flex-col gap-2 transition-colors"
    >
      <div className="flex items-center gap-2">
        <span className="font-mono text-[14px] font-bold tracking-wide">{v.immatriculation}</span>
        <span
          className={cn(
            'ml-auto text-[11px] px-2 py-0.5 rounded font-semibold',
            emprunt ? 'bg-nikito-violet/15 text-nikito-violet' : 'bg-green/15 text-green'
          )}
        >
          {emprunt ? 'Emprunté' : 'Disponible'}
        </span>
      </div>
      <div className="text-[14px] font-semibold">{libelle(v) || 'Véhicule'}</div>
      <div className="text-[13px] text-dim">{v.kilometrage > 0 ? km(v.kilometrage) : 'Kilométrage à renseigner'}</div>
      {emprunt && (
        <div className="text-[12px] text-nikito-violet">
          {emprunt.emprunteur_nom} depuis le {dateHeureFr(emprunt.pris_le)}
          {emprunt.retour_prevu_le && ` · retour prévu ${dateHeureFr(emprunt.retour_prevu_le)}`}
        </div>
      )}
      <Echeances v={v} />
    </button>
  );
}

const versNombre = (s: string) => (s.trim() === '' ? null : Number(s.replace(/\s/g, '')));

function ChampsVoiture({
  valeurs,
  onChange,
}: {
  valeurs: Record<string, string>;
  onChange: (cle: string, valeur: string) => void;
}) {
  const ligne = (cle: string, label: string, type = 'text', placeholder?: string) => (
    <label className="grid gap-1 text-[12px] text-dim">
      {label}
      <input
        type={type}
        inputMode={type === 'number' ? 'numeric' : undefined}
        value={valeurs[cle] ?? ''}
        onChange={(e) => onChange(cle, e.target.value)}
        placeholder={placeholder}
        className={champ}
      />
    </label>
  );
  return (
    <div className="grid gap-2.5 sm:grid-cols-2">
      {ligne('immatriculation', 'Immatriculation *', 'text', 'AB-123-CD')}
      {ligne('kilometrage', 'Kilométrage actuel', 'number')}
      {ligne('marque', 'Marque', 'text', 'Renault')}
      {ligne('modele', 'Modèle', 'text', 'Kangoo')}
      {ligne('annee', 'Année', 'number')}
      {ligne('prochain_ct', 'Prochain contrôle technique', 'date')}
      {ligne('prochaine_revision', 'Prochaine révision (date)', 'date')}
      {ligne('revision_km', 'Prochaine révision (km)', 'number')}
      {ligne('assurance_echeance', 'Échéance assurance', 'date')}
      {ligne('assureur', 'Assureur', 'text', 'MMA')}
      {ligne('contrat_assurance', 'N° de contrat d’assurance')}
      {ligne('vin', 'N° de série (VIN)')}
      {ligne('mise_en_circulation', 'Mise en circulation', 'date')}
      {ligne('date_achat', 'Date d’achat', 'date')}
      {ligne('prix_achat', 'Prix d’achat TTC (€)', 'text')}
      {ligne('traceur_imei', 'Traceur GPS (IMEI)')}
      <label className="grid gap-1 text-[12px] text-dim sm:col-span-2">
        Notes
        <textarea
          value={valeurs.notes ?? ''}
          onChange={(e) => onChange('notes', e.target.value)}
          rows={2}
          maxLength={2000}
          className={cn(champ, 'resize-y')}
        />
      </label>
    </div>
  );
}

const VIDE: Record<string, string> = {};
const versValeurs = (v: Voiture): Record<string, string> => ({
  immatriculation: v.immatriculation,
  marque: v.marque ?? '',
  modele: v.modele ?? '',
  annee: v.annee?.toString() ?? '',
  kilometrage: v.kilometrage.toString(),
  prochain_ct: v.prochain_ct ?? '',
  prochaine_revision: v.prochaine_revision ?? '',
  revision_km: v.revision_km?.toString() ?? '',
  assurance_echeance: v.assurance_echeance ?? '',
  notes: v.notes ?? '',
  vin: v.vin ?? '',
  mise_en_circulation: v.mise_en_circulation ?? '',
  date_achat: v.date_achat ?? '',
  prix_achat: v.prix_achat?.toString() ?? '',
  assureur: v.assureur ?? '',
  contrat_assurance: v.contrat_assurance ?? '',
  traceur_imei: v.traceur_imei ?? '',
});
function versLigne(val: Record<string, string>) {
  const immat = (val.immatriculation ?? '').trim().toUpperCase();
  if (immat.length < 2) throw new Error('Indique l’immatriculation');
  const nombres = { kilometrage: versNombre(val.kilometrage ?? ''), annee: versNombre(val.annee ?? ''), revision_km: versNombre(val.revision_km ?? '') };
  for (const [cle, n] of Object.entries(nombres)) {
    if (n != null && (!Number.isInteger(n) || n < 0)) throw new Error(`Valeur invalide : ${cle.replace('_', ' ')}`);
  }
  const prixTexte = (val.prix_achat ?? '').replace(/\s/g, '').replace(',', '.');
  const prix = prixTexte === '' ? null : Number(prixTexte);
  if (prix != null && (!Number.isFinite(prix) || prix < 0)) throw new Error('Prix d’achat invalide');
  return {
    immatriculation: immat,
    marque: val.marque?.trim() || null,
    modele: val.modele?.trim() || null,
    annee: nombres.annee,
    kilometrage: nombres.kilometrage ?? 0,
    prochain_ct: val.prochain_ct || null,
    prochaine_revision: val.prochaine_revision || null,
    revision_km: nombres.revision_km || null,
    assurance_echeance: val.assurance_echeance || null,
    notes: val.notes?.trim() || null,
    vin: val.vin?.trim().toUpperCase() || null,
    mise_en_circulation: val.mise_en_circulation || null,
    date_achat: val.date_achat || null,
    prix_achat: prix,
    assureur: val.assureur?.trim() || null,
    contrat_assurance: val.contrat_assurance?.trim() || null,
    traceur_imei: val.traceur_imei?.trim() || null,
  };
}

function FormulaireVoiture({ onFini }: { onFini: (id?: string) => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [valeurs, setValeurs] = useState<Record<string, string>>(VIDE);
  const creer = useMutation({
    mutationFn: async () => {
      const { data, error } = await supabase.from('voitures').insert(versLigne(valeurs)).select('id').single();
      if (error) throw error.code === '23505' ? new Error('Ce véhicule existe déjà') : error;
      return data.id as string;
    },
    onSuccess: (id) => {
      toast.success('Véhicule ajouté');
      qc.invalidateQueries({ queryKey: ['voitures'] });
      onFini(id);
    },
    onError: (e) => toast.error((e as Error).message),
  });
  return (
    <div className="bg-bg-card rounded-xl border border-nikito-cyan/30 p-4 mb-4 grid gap-3 max-w-[720px]">
      <div className="text-[14px] font-semibold">Nouveau véhicule</div>
      <ChampsVoiture valeurs={valeurs} onChange={(c, v) => setValeurs((x) => ({ ...x, [c]: v }))} />
      <div className="flex gap-2 justify-end">
        <button onClick={() => onFini()} className="text-dim text-[13px] px-3 min-h-[44px]">
          Annuler
        </button>
        <button
          onClick={() => creer.mutate()}
          disabled={creer.isPending}
          className={cn('bg-gradient-cta text-text px-5 rounded-[10px] text-[13px] font-bold min-h-[44px]', creer.isPending && 'opacity-40')}
        >
          Ajouter
        </button>
      </div>
    </div>
  );
}

function DetailVoiture({ voiture: v, emprunt, onFermer }: { voiture: Voiture; emprunt?: Emprunt; onFermer: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [onglet, setOnglet] = useState<'fiche' | 'documents' | 'entretiens' | 'emprunts'>('fiche');
  const [valeurs, setValeurs] = useState<Record<string, string>>(() => versValeurs(v));
  const [confirmer, setConfirmer] = useState(false);

  useEffect(() => setValeurs(versValeurs(v)), [v]);

  const enregistrer = useMutation({
    mutationFn: async (ligne: Record<string, unknown>) => {
      const { error } = await supabase.from('voitures').update(ligne).eq('id', v.id);
      if (error) throw error.code === '23505' ? new Error('Cette immatriculation existe déjà') : error;
    },
    onSuccess: (_, ligne) => {
      qc.invalidateQueries({ queryKey: ['voitures'] });
      if (ligne.actif === false) {
        toast.success('Véhicule retiré');
        onFermer();
      } else toast.success('Fiche enregistrée');
    },
    onError: (e) => toast.error((e as Error).message),
  });

  return (
    <div className="fixed inset-0 z-[150] bg-black/60 flex items-end md:items-center justify-center md:p-4" onClick={onFermer}>
      <div
        className="bg-bg-card w-full md:max-w-[760px] max-h-[92vh] overflow-y-auto rounded-t-2xl md:rounded-2xl border border-white/[0.08] p-4 md:p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-2 mb-3">
          <div className="flex-1">
            <div className="font-mono text-[16px] font-bold">{v.immatriculation}</div>
            <div className="text-[13px] text-dim">
              {libelle(v) || 'Véhicule'} · {km(v.kilometrage)}
            </div>
          </div>
          <button onClick={onFermer} className="text-dim text-[22px] leading-none min-w-[44px] min-h-[44px]" aria-label="Fermer">
            ×
          </button>
        </div>

        {emprunt && (
          <div className="bg-nikito-violet/10 border border-nikito-violet/30 rounded-xl p-3 mb-3 text-[13px]">
            Emprunté par <b>{emprunt.emprunteur_nom}</b> depuis le {dateHeureFr(emprunt.pris_le)} ({km(emprunt.km_depart)})
            {emprunt.motif && <> · {emprunt.motif}</>}
          </div>
        )}

        <div className="flex gap-1.5 mb-3">
          {(
            [
              ['fiche', 'Fiche'],
              ['documents', 'Documents'],
              ['entretiens', 'Entretiens'],
              ['emprunts', 'Emprunts'],
            ] as const
          ).map(([cle, nom]) => (
            <button
              key={cle}
              onClick={() => setOnglet(cle)}
              className={cn(
                'px-3 rounded-lg text-[13px] min-h-[40px]',
                onglet === cle ? 'bg-white/[0.08] text-text font-semibold' : 'text-dim hover:text-text'
              )}
            >
              {nom}
            </button>
          ))}
        </div>

        {onglet === 'fiche' && (
          <div className="grid gap-3">
            <ChampsVoiture valeurs={valeurs} onChange={(c, x) => setValeurs((s) => ({ ...s, [c]: x }))} />
            <div className="flex flex-wrap gap-2 justify-end">
              {confirmer ? (
                <>
                  <span className="text-[13px] text-red self-center">Retirer ce véhicule du suivi ?</span>
                  <button onClick={() => setConfirmer(false)} className="text-dim text-[13px] px-3 min-h-[44px]">
                    Non
                  </button>
                  <button
                    onClick={() => enregistrer.mutate({ actif: false })}
                    className="bg-red/15 text-red px-4 rounded-[10px] text-[13px] font-semibold min-h-[44px]"
                  >
                    Oui, retirer
                  </button>
                </>
              ) : (
                <button onClick={() => setConfirmer(true)} className="text-red text-[13px] px-3 min-h-[44px] mr-auto">
                  Retirer le véhicule
                </button>
              )}
              <button
                onClick={() => {
                  try {
                    enregistrer.mutate(versLigne(valeurs));
                  } catch (e) {
                    toast.error((e as Error).message);
                  }
                }}
                disabled={enregistrer.isPending}
                className={cn('bg-gradient-cta text-text px-5 rounded-[10px] text-[13px] font-bold min-h-[44px]', enregistrer.isPending && 'opacity-40')}
              >
                Enregistrer
              </button>
            </div>
          </div>
        )}
        {onglet === 'documents' && <Documents voiture={v} />}
        {onglet === 'entretiens' && <Entretiens voiture={v} />}
        {onglet === 'emprunts' && <Emprunts voiture={v} />}
      </div>
    </div>
  );
}

const CATEGORIES_DOC: Record<string, string> = {
  carte_grise: 'Carte grise',
  achat: 'Achat',
  assurance: 'Assurance',
  controle_technique: 'Contrôle technique',
  entretien: 'Entretien',
  reparation: 'Réparation',
  sinistre: 'Sinistre',
  amende: 'Amende',
  traceur: 'Traceur GPS',
  autre: 'Autre',
};
interface DocVoiture {
  id: string;
  categorie: string;
  titre: string;
  date_document: string | null;
  resume: string | null;
  chemin: string | null;
  nom_fichier: string | null;
}

function Documents({ voiture: v }: { voiture: Voiture }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { utilisateur } = useAuth();
  const [filtre, setFiltre] = useState('');
  const [ajout, setAjout] = useState(false);
  const [categorie, setCategorie] = useState('autre');
  const [titre, setTitre] = useState('');
  const [dateDoc, setDateDoc] = useState('');
  const [fichier, setFichier] = useState<File | null>(null);

  const { data: docs } = useQuery({
    queryKey: ['voitures-documents', v.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('voitures_documents')
        .select('id, categorie, titre, date_document, resume, chemin, nom_fichier')
        .eq('vehicule_id', v.id)
        .order('date_document', { ascending: false, nullsFirst: false });
      if (error) throw error;
      return (data ?? []) as DocVoiture[];
    },
  });

  const ouvrir = async (d: DocVoiture) => {
    if (!d.chemin) return;
    const fenetre = window.open('', '_blank');
    const { data, error } = await supabase.storage.from('alba-vehicules').createSignedUrl(d.chemin, 600);
    if (error || !data) {
      fenetre?.close();
      toast.error('Impossible d’ouvrir le document');
      return;
    }
    if (fenetre) fenetre.location.href = data.signedUrl;
    else window.location.href = data.signedUrl;
  };

  const ajouter = useMutation({
    mutationFn: async () => {
      if (!titre.trim()) throw new Error('Indique un titre');
      let chemin: string | null = null;
      if (fichier) {
        if (fichier.size > 20 * 1024 * 1024) throw new Error('Fichier trop lourd (20 Mo max)');
        const ext = (fichier.name.split('.').pop() ?? 'pdf').toLowerCase().replace(/[^a-z0-9]/g, '');
        chemin = `docs/${v.id}/${Date.now()}.${ext}`;
        const { error } = await supabase.storage.from('alba-vehicules').upload(chemin, fichier, { contentType: fichier.type });
        if (error) throw new Error('Envoi du fichier impossible (PDF ou photo uniquement)');
      }
      const { error } = await supabase.from('voitures_documents').insert({
        vehicule_id: v.id,
        categorie,
        titre: titre.trim(),
        date_document: dateDoc || null,
        chemin,
        nom_fichier: fichier?.name ?? null,
        mime: fichier?.type ?? null,
        cree_par_id: utilisateur?.id ?? null,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success('Document ajouté');
      setAjout(false);
      setTitre('');
      setDateDoc('');
      setFichier(null);
      qc.invalidateQueries({ queryKey: ['voitures-documents', v.id] });
    },
    onError: (e) => toast.error((e as Error).message),
  });

  const liste = (docs ?? []).filter((d) => !filtre || d.categorie === filtre);
  const presentes = Array.from(new Set((docs ?? []).map((d) => d.categorie)));

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap gap-1.5 items-center">
        <button
          onClick={() => setFiltre('')}
          className={cn('px-2.5 rounded-lg text-[12px] min-h-[34px]', !filtre ? 'bg-white/[0.08] text-text' : 'text-dim')}
        >
          Tout ({docs?.length ?? 0})
        </button>
        {presentes.map((c) => (
          <button
            key={c}
            onClick={() => setFiltre(c)}
            className={cn('px-2.5 rounded-lg text-[12px] min-h-[34px]', filtre === c ? 'bg-white/[0.08] text-text' : 'text-dim')}
          >
            {CATEGORIES_DOC[c] ?? c}
          </button>
        ))}
        <button onClick={() => setAjout((x) => !x)} className="ml-auto text-nikito-cyan text-[13px] px-2 min-h-[34px]">
          {ajout ? 'Annuler' : '+ Ajouter un document'}
        </button>
      </div>

      {ajout && (
        <div className="bg-bg-deep rounded-xl p-3 grid gap-2 sm:grid-cols-2">
          <label className="grid gap-1 text-[12px] text-dim">
            Type
            <select value={categorie} onChange={(e) => setCategorie(e.target.value)} className={champ}>
              {Object.entries(CATEGORIES_DOC).map(([c, n]) => (
                <option key={c} value={c}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-[12px] text-dim">
            Date du document
            <input type="date" value={dateDoc} onChange={(e) => setDateDoc(e.target.value)} className={champ} />
          </label>
          <label className="grid gap-1 text-[12px] text-dim sm:col-span-2">
            Titre *
            <input value={titre} onChange={(e) => setTitre(e.target.value)} maxLength={200} className={champ} />
          </label>
          <label className="grid gap-1 text-[12px] text-dim sm:col-span-2">
            Fichier (PDF ou photo)
            <input type="file" accept="application/pdf,image/*" onChange={(e) => setFichier(e.target.files?.[0] ?? null)} className="text-[13px] text-dim" />
          </label>
          <button
            onClick={() => ajouter.mutate()}
            disabled={ajouter.isPending}
            className={cn('sm:col-span-2 bg-gradient-cta text-text rounded-[10px] text-[13px] font-bold min-h-[44px]', ajouter.isPending && 'opacity-40')}
          >
            Enregistrer le document
          </button>
        </div>
      )}

      {liste.length === 0 ? (
        <div className="text-[13px] text-dim">Aucun document pour ce véhicule.</div>
      ) : (
        <div className="grid gap-1.5">
          {liste.map((d) => (
            <div key={d.id} className="bg-bg-deep rounded-xl px-3 py-2 flex gap-3 items-start">
              <div className="flex-1 min-w-0">
                <div className="flex flex-wrap gap-x-2 items-baseline">
                  <span className="text-[11px] px-1.5 rounded bg-white/[0.06] text-dim">{CATEGORIES_DOC[d.categorie] ?? d.categorie}</span>
                  <span className="text-[13px] font-semibold text-text">{d.titre}</span>
                  {d.date_document && <span className="text-[12px] text-faint">{new Date(d.date_document).toLocaleDateString('fr-FR')}</span>}
                </div>
                {d.resume && <div className="text-[12px] text-dim mt-0.5">{d.resume}</div>}
              </div>
              {d.chemin && (
                <button onClick={() => ouvrir(d)} className="text-nikito-cyan text-[13px] px-2 min-h-[36px] whitespace-nowrap">
                  Ouvrir
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Entretiens({ voiture: v }: { voiture: Voiture }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [type, setType] = useState<TypeEntretien>('revision');
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [kmSaisi, setKmSaisi] = useState(String(v.kilometrage));
  const [cout, setCout] = useState('');
  const [prestataire, setPrestataire] = useState('');
  const [notes, setNotes] = useState('');

  const { data: entretiens } = useQuery({
    queryKey: ['voitures-entretiens', v.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('voitures_entretiens')
        .select('*')
        .eq('vehicule_id', v.id)
        .order('date_entretien', { ascending: false });
      if (error) throw error;
      return (data ?? []) as Entretien[];
    },
  });

  const ajouter = useMutation({
    mutationFn: async () => {
      const k = versNombre(kmSaisi);
      const c = cout.trim() ? Number(cout.replace(',', '.')) : null;
      if (k != null && (!Number.isInteger(k) || k < 0)) throw new Error('Kilométrage invalide');
      if (c != null && (Number.isNaN(c) || c < 0)) throw new Error('Coût invalide');
      const { error } = await supabase.from('voitures_entretiens').insert({
        vehicule_id: v.id,
        type,
        date_entretien: date,
        kilometrage: k,
        cout: c,
        prestataire: prestataire.trim() || null,
        notes: notes.trim() || null,
      });
      if (error) throw error;
      if (k != null && k > v.kilometrage) {
        const { error: e2 } = await supabase.from('voitures').update({ kilometrage: k }).eq('id', v.id);
        if (e2) throw e2;
      }
    },
    onSuccess: () => {
      toast.success('Entretien ajouté. Pense à mettre à jour la prochaine échéance dans la fiche.');
      setCout('');
      setPrestataire('');
      setNotes('');
      qc.invalidateQueries({ queryKey: ['voitures-entretiens', v.id] });
      qc.invalidateQueries({ queryKey: ['voitures'] });
    },
    onError: (e) => toast.error((e as Error).message),
  });

  const total = useMemo(() => (entretiens ?? []).reduce((s, e) => s + (e.cout ?? 0), 0), [entretiens]);

  return (
    <div className="grid gap-3">
      <div className="bg-bg-deep rounded-xl border border-white/[0.06] p-3 grid gap-2.5 sm:grid-cols-3">
        <select value={type} onChange={(e) => setType(e.target.value as TypeEntretien)} className={champ}>
          {Object.entries(TYPES_ENTRETIEN).map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </select>
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={champ} />
        <input inputMode="numeric" value={kmSaisi} onChange={(e) => setKmSaisi(e.target.value)} placeholder="Kilométrage" className={champ} />
        <input inputMode="decimal" value={cout} onChange={(e) => setCout(e.target.value)} placeholder="Coût (€)" className={champ} />
        <input value={prestataire} onChange={(e) => setPrestataire(e.target.value)} placeholder="Garage / prestataire" className={cn(champ, 'sm:col-span-2')} />
        <textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          rows={2}
          maxLength={2000}
          placeholder="Détails (travaux faits, pièces changées…)"
          className={cn(champ, 'resize-y sm:col-span-3')}
        />
        <button
          onClick={() => ajouter.mutate()}
          disabled={ajouter.isPending}
          className={cn('bg-gradient-cta text-text px-5 rounded-[10px] text-[13px] font-bold min-h-[44px] sm:col-start-3', ajouter.isPending && 'opacity-40')}
        >
          Ajouter l’entretien
        </button>
      </div>
      {(entretiens ?? []).length === 0 ? (
        <div className="text-[13px] text-dim">Aucun entretien enregistré.</div>
      ) : (
        <>
          <div className="text-[12px] text-dim">Total des coûts : {total.toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' })}</div>
          {(entretiens ?? []).map((e) => (
            <div key={e.id} className="bg-bg-deep rounded-xl border border-white/[0.06] p-3 text-[13px]">
              <div className="flex flex-wrap gap-x-3 gap-y-1">
                <b>{TYPES_ENTRETIEN[e.type]}</b>
                <span className="text-dim">{dateFr(e.date_entretien)}</span>
                {e.kilometrage != null && <span className="text-dim">{km(e.kilometrage)}</span>}
                {e.cout != null && <span className="ml-auto">{Number(e.cout).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' })}</span>}
              </div>
              {(e.prestataire || e.notes) && (
                <div className="text-dim mt-1">{[e.prestataire, e.notes].filter(Boolean).join(' · ')}</div>
              )}
            </div>
          ))}
        </>
      )}
    </div>
  );
}

function Emprunts({ voiture: v }: { voiture: Voiture }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [kmRetour, setKmRetour] = useState('');
  const { data: emprunts } = useQuery({
    queryKey: ['voitures-emprunts', v.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('voitures_emprunts')
        .select('*')
        .eq('vehicule_id', v.id)
        .order('pris_le', { ascending: false })
        .limit(100);
      if (error) throw error;
      return (data ?? []) as Emprunt[];
    },
  });
  // Photos avant / après (liens signés, 1 h)
  const { data: photos } = useQuery({
    queryKey: ['voitures-photos', v.id, (emprunts ?? []).map((e) => e.id).join(',')],
    enabled: (emprunts ?? []).length > 0,
    queryFn: async () => {
      const ids = (emprunts ?? []).map((e) => e.id);
      const { data, error } = await supabase.from('voitures_photos').select('emprunt_id, moment, chemin').in('emprunt_id', ids).order('cree_le');
      if (error) throw error;
      const lignes = (data ?? []) as { emprunt_id: string; moment: 'avant' | 'apres'; chemin: string }[];
      if (lignes.length === 0) return [];
      const { data: urls, error: e2 } = await supabase.storage.from('alba-vehicules').createSignedUrls(lignes.map((l) => l.chemin), 3600);
      if (e2) throw e2;
      return lignes.map((l, i) => ({ ...l, url: urls?.[i]?.signedUrl ?? null }));
    },
  });
  const cloturer = useMutation({
    mutationFn: async (e: Emprunt) => {
      const k = versNombre(kmRetour);
      if (k == null || !Number.isInteger(k)) throw new Error('Indique le kilométrage au retour');
      const { error } = await supabase.rpc('rendre_vehicule', { p_emprunt_id: e.id, p_km: k, p_probleme: null });
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success('Emprunt clôturé');
      setKmRetour('');
      qc.invalidateQueries({ queryKey: ['voitures-emprunts', v.id] });
      qc.invalidateQueries({ queryKey: ['voitures'] });
    },
    onError: (e) => toast.error((e as Error).message),
  });

  if ((emprunts ?? []).length === 0) return <div className="text-[13px] text-dim">Aucun emprunt pour l’instant.</div>;
  return (
    <div className="grid gap-2">
      {(emprunts ?? []).map((e) => (
        <div key={e.id} className="bg-bg-deep rounded-xl border border-white/[0.06] p-3 text-[13px] grid gap-1">
          <div className="flex flex-wrap gap-x-3">
            <b>{e.emprunteur_nom}</b>
            <span className="text-dim">
              {dateHeureFr(e.pris_le)} → {e.rendu_le ? dateHeureFr(e.rendu_le) : 'en cours'}
            </span>
            {e.km_retour != null && <span className="ml-auto">{km(e.km_retour - e.km_depart)}</span>}
          </div>
          <div className="text-dim">
            {km(e.km_depart)}
            {e.km_retour != null && ` → ${km(e.km_retour)}`}
            {e.motif && ` · ${e.motif}`}
          </div>
          {e.rendu_par_nom && e.rendu_par_nom !== e.emprunteur_nom && <div className="text-dim">Rendu par {e.rendu_par_nom}</div>}
          {(['avant', 'apres'] as const).map((m) => {
            const liste = (photos ?? []).filter((p) => p.emprunt_id === e.id && p.moment === m && p.url);
            return liste.length > 0 ? (
              <div key={m} className="grid gap-1">
                <div className="text-[12px] text-dim">{m === 'avant' ? 'Photos au départ' : 'Photos au retour'}</div>
                <div className="flex flex-wrap gap-1.5">
                  {liste.map((p) => (
                    <a key={p.chemin} href={p.url!} target="_blank" rel="noreferrer">
                      <img src={p.url!} alt={m === 'avant' ? 'Photo au départ' : 'Photo au retour'} className="w-16 h-16 object-cover rounded-lg border border-white/[0.08]" />
                    </a>
                  ))}
                </div>
              </div>
            ) : null;
          })}
          {e.probleme && <div className="text-amber">⚠️ {e.probleme}</div>}
          {!e.rendu_le && (
            <div className="flex gap-2 mt-1">
              <input
                inputMode="numeric"
                value={kmRetour}
                onChange={(x) => setKmRetour(x.target.value)}
                placeholder="Km au retour"
                className={cn(champ, 'max-w-[160px]')}
              />
              <button
                onClick={() => cloturer.mutate(e)}
                disabled={cloturer.isPending}
                className="bg-white/[0.06] text-text px-4 rounded-[10px] text-[13px] font-semibold min-h-[44px]"
              >
                Clôturer à sa place
              </button>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

function ModaleQr({ onFermer }: { onFermer: () => void }) {
  const toast = useToast();
  const [lien, setLien] = useState<string | null>(null);
  const [image, setImage] = useState<string | null>(null);
  const [confirmer, setConfirmer] = useState(false);

  const charger = async (nouveau: boolean) => {
    const { data, error } = await supabase.rpc('voitures_qr_jeton', { p_nouveau: nouveau });
    if (error || !data) {
      toast.error(error?.message ?? 'Impossible de générer le QR code');
      return;
    }
    const url = `${URL_QR_VEHICULE}?c=${data as string}`;
    setLien(url);
    setImage(await QRCode.toDataURL(url, { width: 640, margin: 2, errorCorrectionLevel: 'M' }));
    if (nouveau) toast.success('Nouveau QR code créé : les anciens ne marchent plus');
  };
  useEffect(() => {
    void charger(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const imprimer = () => {
    if (!image) return;
    const w = window.open('', '_blank');
    if (!w) return;
    w.document.write(
      `<!doctype html><html><head><meta charset="utf-8"><title>QR véhicules</title></head><body style="font-family:sans-serif;text-align:center;padding:40px">` +
        `<h1 style="font-size:28px;margin:0 0 8px">Emprunt d’un véhicule</h1>` +
        `<p style="font-size:16px;margin:0 0 24px">Scanne ce code avec ton téléphone, tape ton nom, choisis le véhicule et note le kilométrage.<br/>Au retour, rescanne pour rendre le véhicule.</p>` +
        `<img src="${image}" style="width:360px;height:360px" alt="QR code"/></body></html>`
    );
    w.document.close();
    w.onload = () => w.print();
  };

  return (
    <div className="fixed inset-0 z-[150] bg-black/60 flex items-center justify-center p-4" onClick={onFermer}>
      <div className="bg-bg-card w-full max-w-[420px] rounded-2xl border border-white/[0.08] p-5 text-center" onClick={(e) => e.stopPropagation()}>
        <div className="text-[15px] font-semibold mb-1">QR code d’emprunt</div>
        <p className="text-[12px] text-dim mb-3">
          Un seul QR pour tous les véhicules, sans compte : la personne scanne, tape son nom, choisit la voiture et note le kilométrage. Le QR contient un code secret : sans lui, la page ne s’ouvre pas.
        </p>
        {image ? <img src={image} alt="QR code d’emprunt" className="mx-auto w-[240px] h-[240px] rounded-lg bg-text" /> : <div className="text-dim text-sm">Génération…</div>}
        <div className="flex flex-wrap gap-2 justify-center mt-4">
          <button onClick={onFermer} className="text-dim text-[13px] px-3 min-h-[44px]">
            Fermer
          </button>
          {image && (
            <a href={image} download="QR_emprunt_vehicule.png" className="bg-white/[0.06] text-text px-4 rounded-[10px] text-[13px] font-semibold min-h-[44px] flex items-center">
              Télécharger
            </a>
          )}
          {lien && (
            <a href={lien} target="_blank" rel="noreferrer" className="bg-white/[0.06] text-text px-4 rounded-[10px] text-[13px] font-semibold min-h-[44px] flex items-center">
              Tester
            </a>
          )}
          <button onClick={imprimer} disabled={!image} className="bg-gradient-cta text-text px-4 rounded-[10px] text-[13px] font-bold min-h-[44px]">
            Imprimer
          </button>
        </div>
        <div className="mt-4 text-[12px]">
          {confirmer ? (
            <span className="flex flex-wrap items-center justify-center gap-2">
              <span className="text-red">Les QR déjà collés ne marcheront plus. Continuer ?</span>
              <button onClick={() => setConfirmer(false)} className="text-dim px-2 min-h-[36px]">
                Non
              </button>
              <button
                onClick={() => {
                  setConfirmer(false);
                  void charger(true);
                }}
                className="text-red font-semibold px-2 min-h-[36px]"
              >
                Oui, nouveau QR
              </button>
            </span>
          ) : (
            <button onClick={() => setConfirmer(true)} className="text-dim underline min-h-[36px]">
              QR perdu ou partagé ? Créer un nouveau QR
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export default PageVehicules;
