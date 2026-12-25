import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { CorrectionIA } from '@/components/ui/CorrectionIA';
import { cn } from '@/lib/utils';
import { supabase, supabaseUrl, supabaseAnonKey } from '@/lib/supabase';
import { envoyerPhotoOuMettreEnFile, estErreurReseau, mettreActionEnFile } from '@/lib/horsLigne/file';
import { dateParis } from '@/lib/dates';
import { useAuth } from '@/hooks/useAuth';
import { chargerToutesLesPages } from '@/lib/paginer';
import { uploadPhotoControle } from '@/lib/uploadPhotoControle';
import type { RoleUtilisateur } from '@/types/database';

type Etape = 'parc' | 'categorie' | 'equipement' | 'doublon' | 'niveau1' | 'symptome' | 'photo' | 'recap' | 'succes';

/** Ticket déjà en cours sur le même équipement (RPC tickets_en_cours_similaires) */
interface TicketEnCours {
  id: string;
  numero_bt: string;
  titre: string | null;
  description: string | null;
  statut: string;
  declare_le: string;
  declare_par_nom: string | null;
}

interface Categorie {
  id: string;
  nom: string;
  criticite_defaut: string;
  nb: number;
}

interface EquipementItem {
  id: string;
  code: string;
  libelle: string;
  photo_url: string | null;
  zone_nom: string | null;
  /** Fiche technique arcade liée (dépannage niveau 1) ; null si la borne n'en a pas */
  fiche_arcade_id: string | null;
}

interface Symptome {
  id: string;
  libelle: string;
  icone: string | null;
}

interface ParcOption {
  id: string;
  code: string;
  nom: string;
}

interface SignalementState {
  categorie: Categorie | null;
  equipement: EquipementItem | null;
  equipementManquantLabel: string | null;
  symptome: Symptome | null;
  symptomeLibre: string | null;
  photoUrl: string | null;
  photoPreview: string | null;
  /** Le média joint est une vidéo (sinon une photo) */
  mediaVideo: boolean;
  prioriteEscaladee: boolean;
  prioriteOverride: string | null;
  /** Niveau choisi par le déclarant (obligatoire) : bloquant / majeur / mineur */
  prioriteChoisie: string | null;
  technicienAssigneId: string | null;
  echeanceSouhaitee: string | null;
}

const INITIAL_STATE: SignalementState = {
  categorie: null,
  equipement: null,
  equipementManquantLabel: null,
  symptome: null,
  symptomeLibre: null,
  photoUrl: null,
  photoPreview: null,
  mediaVideo: false,
  prioriteEscaladee: false,
  prioriteOverride: null,
  prioriteChoisie: null,
  technicienAssigneId: null,
  echeanceSouhaitee: null,
};

export type SignalerVia = 'tablette_signalement' | 'desktop_topbar' | 'mobile_app' | 'interv_contextuel';

export interface ModaleSignalerV2Props {
  open: boolean;
  onClose: () => void;
  via: SignalerVia;
  parcId?: string;
  equipementId?: string;
  modeExpert?: boolean;
}

const CATEGORIE_ICONS: Record<string, string> = {
  'Arcade': '\u{1F579}\u{FE0F}', 'Ascenseur': '\u{1F6D7}', 'Bowling': '\u{1F3B3}', 'Casier': '\u{1F510}',
  // « Cuisine anniversaire » avant « Cuisine » : la recherche se fait par début de nom
  'Cuisine anniversaire': '\u{1F373}\u{1F973}', 'Cuisine': '\u{1F373}',
  'Ch\u00e2teau': '\u{1F3F0}', '\u00c9clairage': '\u{1F4A1}', 'Escalator': '\u{1FA9C}', 'Fl\u00e9chettes': '\u{1F3AF}',
  'I-Quiz': '\u{2753}', 'Immersive': '\u{1F97D}', 'Karaok\u00e9': '\u{1F3A4}', 'Karting': '\u{1F3CE}\u{FE0F}',
  'Lancer': '\u{1FA93}', 'Laser': '\u{1F52B}', 'Mini-golf': '\u{26F3}', 'Monte-charge': '\u{1F4E6}',
  'Ninja': '\u{1F9D7}', 'Octogone': '\u{1F94A}', 'Palomano': '\u{26BD}', 'Prison': '\u{1F512}',
  'Projecteur': '\u{1F3AC}', 'Sanitaire': '\u{1F6BB}', 'S\u00e9curit\u00e9': '\u{1F6A8}', 'SoftPlay': '\u{1F9F8}',
  'TGBT': '\u{26A1}', 'Trampoline': '\u{1F938}',
};

function getCategorieIcon(nom: string): string {
  for (const [key, icon] of Object.entries(CATEGORIE_ICONS)) {
    if (nom.startsWith(key)) return icon;
  }
  return '\u{1F4E6}';
}

function useUserContext() {
  const { utilisateur } = useAuth();
  const [staffSession, setStaffSession] = useState<{
    utilisateur: { utilisateur_id: string; prenom: string; nom: string; role_code: string };
    parc: { id: string; code: string; nom: string };
  } | null>(null);

  useEffect(() => {
    const raw = sessionStorage.getItem('staff_session');
    if (raw) {
      try { setStaffSession(JSON.parse(raw)); } catch { /* ignore */ }
    }
  }, []);

  if (utilisateur) {
    return {
      userId: utilisateur.id,
      prenom: utilisateur.prenom,
      nom: utilisateur.nom,
      roleCode: utilisateur.role_code as RoleUtilisateur,
      parcIds: utilisateur.parc_ids,
      isStaff: utilisateur.role_code === 'staff_operationnel',
    };
  }

  if (staffSession) {
    return {
      userId: staffSession.utilisateur.utilisateur_id,
      prenom: staffSession.utilisateur.prenom,
      nom: staffSession.utilisateur.nom,
      roleCode: staffSession.utilisateur.role_code as RoleUtilisateur,
      parcIds: [staffSession.parc.id],
      isStaff: true,
    };
  }

  return null;
}

export function ModaleSignalerV2({ open, onClose, via, parcId: propParcId, modeExpert = false }: ModaleSignalerV2Props) {
  const userCtx = useUserContext();
  const [state, setState] = useState<SignalementState>(INITIAL_STATE);
  const [parcId, setParcId] = useState<string | null>(propParcId ?? null);
  const [parcCode, setParcCode] = useState<string>('');
  const [etape, setEtape] = useState<Etape>('categorie');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [resultBt, setResultBt] = useState<string | null>(null);
  const [resultPriorite, setResultPriorite] = useState<string | null>(null);
  const [resultValidation, setResultValidation] = useState<string | null>(null);
  const [resultRegroupe, setResultRegroupe] = useState(false);
  const [resultNiveau1Resolu, setResultNiveau1Resolu] = useState(false);
  const [recherche, setRecherche] = useState('');
  const [doublons, setDoublons] = useState<TicketEnCours[]>([]);

  /** Étape suivant le choix d'équipement : dépannage niveau 1 si la borne a une fiche, sinon symptôme */
  const etapeApresDoublon = useCallback(
    (eq: EquipementItem | null): Etape => (eq?.fiche_arcade_id ? 'niveau1' : 'symptome'),
    []
  );

  // Équipement choisi : s'il a déjà un ticket en cours, on le montre avant de continuer
  const apresEquipement = useCallback(
    async (eq: EquipementItem | null, categorieId: string) => {
      setRecherche('');
      if (parcId) {
        const { data } = await supabase.rpc('tickets_en_cours_similaires', {
          p_parc_id: parcId,
          p_equipement_id: eq?.id ?? null,
          p_categorie_id: categorieId,
        });
        if (data && data.length > 0) {
          setDoublons(data as TicketEnCours[]);
          setEtape('doublon');
          return;
        }
      }
      setDoublons([]);
      setEtape(etapeApresDoublon(eq));
    },
    [parcId, etapeApresDoublon]
  );

  useEffect(() => {
    if (!open) return;
    setState(INITIAL_STATE);
    setSubmitting(false);
    setSubmitError(null);
    setResultBt(null);
    setResultRegroupe(false);
    setResultNiveau1Resolu(false);
    setResultPriorite(null);
    setResultValidation(null);
    setRecherche('');

    const resolvedParcId = propParcId ?? null;
    setParcId(resolvedParcId);
    setParcCode('');

    if (resolvedParcId) {
      supabase.from('parcs').select('code').eq('id', resolvedParcId).maybeSingle()
        .then(({ data }) => { if (data) setParcCode(data.code); });
      setEtape('categorie');
    } else if (userCtx && userCtx.parcIds.length === 1) {
      setParcId(userCtx.parcIds[0]);
      supabase.from('parcs').select('code').eq('id', userCtx.parcIds[0]).maybeSingle()
        .then(({ data }) => { if (data) setParcCode(data.code); });
      setEtape('categorie');
    } else {
      setEtape('parc');
    }
  }, [open, propParcId, userCtx?.parcIds?.join(',')]);

  const update = useCallback((patch: Partial<SignalementState>) => {
    setState((prev) => ({ ...prev, ...patch }));
  }, []);

  const resetFlow = useCallback(() => {
    setState(INITIAL_STATE);
    setRecherche('');
    setSubmitError(null);
    setResultBt(null);
    setResultRegroupe(false);
    setResultNiveau1Resolu(false);
    if (parcId) {
      setEtape('categorie');
    } else {
      setEtape('parc');
    }
  }, [parcId]);

  const STEPS: Etape[] = useMemo(() => {
    const steps: Etape[] = [];
    if (!propParcId && userCtx && userCtx.parcIds.length > 1) steps.push('parc');
    steps.push('categorie', 'equipement', 'symptome', 'photo', 'recap');
    return steps;
  }, [propParcId, userCtx]);

  const goBack = useCallback(() => {
    if (etape === 'doublon' || etape === 'niveau1') {
      setEtape('equipement');
      return;
    }
    const idx = STEPS.indexOf(etape);
    if (idx > 0) {
      setEtape(STEPS[idx - 1]);
      setRecherche('');
    } else {
      onClose();
    }
  }, [etape, STEPS, onClose]);

  const currentStepNum = STEPS.indexOf(etape === 'doublon' || etape === 'niveau1' ? 'equipement' : etape) + 1;
  const totalSteps = STEPS.length;

  const handleSubmit = useCallback(async () => {
    // Photo / vidéo obligatoire (contrôlé aussi côté serveur)
    if (!parcId || !state.categorie || !userCtx || !state.photoUrl) return;
    setSubmitting(true);
    setSubmitError(null);

    const apiUrl = `${supabaseUrl}/functions/v1/creer-incident-signalement`;
    const headers = {
      'Authorization': `Bearer ${supabaseAnonKey}`,
      'Content-Type': 'application/json',
    };

    const payload = {
      parc_id: parcId,
      equipement_id: state.equipement?.id ?? null,
      categorie_id: state.categorie.id,
      symptome_id: state.symptome?.id ?? null,
      symptome_libre: state.symptomeLibre,
      photo_url: state.photoUrl,
      priorite_escaladee: state.prioriteEscaladee,
      priorite_choisie: state.prioriteChoisie,
      equipement_manquant_label: state.equipementManquantLabel,
      declare_par_id: userCtx.userId,
      via,
      role_signaleur: userCtx.roleCode,
      mode_expert: modeExpert && (state.prioriteOverride || state.technicienAssigneId || state.echeanceSouhaitee) ? {
        priorite_override: state.prioriteOverride,
        technicien_assigne_id: state.technicienAssigneId,
        echeance_souhaitee: state.echeanceSouhaitee,
      } : null,
    };

    let res: Response;
    try {
      res = await fetch(apiUrl, { method: 'POST', headers, body: JSON.stringify(payload) });
    } catch (e) {
      // Sans réseau : le signalement est gardé sur l'appareil et envoyé automatiquement
      if (estErreurReseau(e)) {
        try {
          await mettreActionEnFile(
            'signalement',
            `${state.categorie.nom}${state.equipement ? ` · ${state.equipement.code}` : ''}`,
            payload
          );
          setResultBt(null);
          setResultRegroupe(false);
          setResultPriorite(
            state.prioriteOverride ?? state.prioriteChoisie ?? (state.prioriteEscaladee ? 'bloquant' : (state.categorie.criticite_defaut ?? 'mineur'))
          );
          setResultValidation('hors_ligne');
          setEtape('succes');
          setSubmitting(false);
          return;
        } catch {
          // stockage local indisponible
        }
      }
      setSubmitError('Erreur reseau -- verifiez votre connexion');
      setSubmitting(false);
      return;
    }
    try {
      const data = await res.json();
      if (!data.success) {
        setSubmitError(data.error ?? 'Erreur inconnue');
        setSubmitting(false);
        return;
      }
      setResultBt(data.numero_bt);
      setResultRegroupe(data.regroupe === true);
      setResultPriorite(data.priorite_code);
      setResultValidation(data.validation_manager);
      setEtape('succes');
    } catch {
      setSubmitError('Réponse du serveur illisible — réessaie dans un instant');
    }
    setSubmitting(false);
  }, [parcId, state, userCtx, via, modeExpert]);

  // Dépannage niveau 1 réussi : on journalise (sans incident) puis on affiche l'écran de succès.
  const handleResoudreNiveau1 = useCallback(async () => {
    if (!state.equipement || !userCtx) return;
    setSubmitting(true);
    setSubmitError(null);
    const { error } = await supabase.rpc('arcade_resoudre_niveau1', {
      p_equipement_id: state.equipement.id,
      p_resolu_par_id: userCtx.userId,
    });
    setSubmitting(false);
    if (error) {
      setSubmitError("Impossible d'enregistrer la résolution — réessaie dans un instant");
      return;
    }
    setResultBt(null);
    setResultRegroupe(false);
    setResultPriorite(null);
    setResultValidation(null);
    setResultNiveau1Resolu(true);
    setEtape('succes');
  }, [state.equipement, userCtx]);

  if (!open) return null;

  if (!userCtx) {
    return (
      <div className="fixed inset-0 z-[200] bg-black/70 flex items-center justify-center">
        <div className="text-dim text-sm">Chargement...</div>
      </div>
    );
  }

  const stepTitle: Record<Etape, string> = {
    parc: 'Pour quel parc ?',
    categorie: "Qu'est-ce qui pose probleme ?",
    equipement: 'Lequel exactement ?',
    doublon: 'Déjà signalé ?',
    niveau1: "Essayez d'abord ceci",
    symptome: "Qu'observez-vous ?",
    photo: 'Prenez une photo',
    recap: "Verifiez avant d'envoyer",
    succes: '',
  };

  return (
    <div className="fixed inset-0 z-[200] bg-black/70 flex items-end md:items-center justify-center" onClick={(e) => { if (e.target === e.currentTarget && etape !== 'succes') onClose(); }}>
      <div
        className="w-full md:max-w-[640px] bg-[#0a0e27] md:rounded-2xl md:border md:border-white/[0.08] text-text flex flex-col overflow-hidden"
        style={{ maxHeight: 'min(94vh, 900px)' }}
      >
        {/* Header */}
        {etape !== 'succes' && (
          <header className="flex-shrink-0 bg-[#0a0e27] border-b border-white/[0.06] px-4 py-3 flex items-center gap-3">
            <button
              onClick={goBack}
              className="bg-[#131836] border border-white/[0.08] text-dim w-10 h-10 rounded-xl text-lg active:scale-95 transition-transform flex items-center justify-center flex-shrink-0"
            >
              {STEPS.indexOf(etape) === 0 ? <CloseIcon /> : <ChevronLeftIcon />}
            </button>
            <div className="flex-1 min-w-0">
              <div className="text-[10px] text-dim uppercase tracking-[1.4px]">Signaler un incident</div>
              <div className="text-[15px] font-semibold text-white truncate">{stepTitle[etape]}</div>
            </div>
            <StepIndicator current={currentStepNum} total={totalSteps} />
          </header>
        )}

        {/* Content */}
        <div className="flex-1 overflow-y-auto">
          {etape === 'parc' && (
            <EtapeParc
              parcIds={userCtx.parcIds}
              onSelect={(p) => {
                setParcId(p.id);
                setParcCode(p.code);
                setEtape('categorie');
              }}
            />
          )}
          {etape === 'categorie' && (
            <EtapeCategorie
              parcId={parcId}
              staffKartingId={userCtx?.isStaff ? userCtx.userId : null}
              recherche={recherche}
              onRecherche={setRecherche}
              onSelect={(cat) => { update({ categorie: cat }); setEtape('equipement'); setRecherche(''); }}
            />
          )}
          {etape === 'equipement' && state.categorie && (
            <EtapeEquipement
              parcId={parcId}
              staffKartingId={userCtx?.isStaff ? userCtx.userId : null}
              categorie={state.categorie}
              recherche={recherche}
              onRecherche={setRecherche}
              onSelect={(eq) => { update({ equipement: eq, equipementManquantLabel: null }); void apresEquipement(eq, state.categorie!.id); }}
              onManquant={(label) => { update({ equipement: null, equipementManquantLabel: label }); void apresEquipement(null, state.categorie!.id); }}
            />
          )}
          {etape === 'doublon' && (
            <EtapeDoublon
              tickets={doublons}
              connecte={!!userCtx && !userCtx.isStaff}
              onContinuer={() => setEtape(etapeApresDoublon(state.equipement))}
              onFermer={onClose}
            />
          )}
          {etape === 'niveau1' && state.equipement?.fiche_arcade_id && (
            <EtapeNiveau1
              ficheId={state.equipement.fiche_arcade_id}
              onResolu={() => void handleResoudreNiveau1()}
              onNonResolu={() => setEtape('symptome')}
              resolution={submitting}
            />
          )}
          {etape === 'symptome' && state.categorie && (
            <EtapeSymptome
              categorieId={state.categorie.id}
              staffKartingId={userCtx?.isStaff ? userCtx.userId : null}
              onSelect={(s, libre) => { update({ symptome: s, symptomeLibre: libre }); setEtape('photo'); }}
            />
          )}
          {etape === 'photo' && (
            <EtapePhoto
              parcCode={parcCode}
              userName={`${userCtx.prenom} ${userCtx.nom}`}
              onDone={(url, preview, video) => { update({ photoUrl: url, photoPreview: preview, mediaVideo: video }); setEtape('recap'); }}
            />
          )}
          {etape === 'recap' && (
            <EtapeRecap
              state={state}
              isStaff={userCtx.isStaff}
              modeExpert={modeExpert}
              parcId={parcId}
              onPrioriteChoisie={(code) => update({ prioriteChoisie: code })}
              onTechnicienAssigne={(id) => update({ technicienAssigneId: id })}
              onEcheance={(date) => update({ echeanceSouhaitee: date })}
              onModifier={goBack}
              onEnvoyer={handleSubmit}
              submitting={submitting}
              error={submitError}
            />
          )}
          {etape === 'succes' && (
            <EtapeSucces
              numeroBt={resultBt}
              prioriteCode={resultPriorite}
              validationManager={resultValidation}
              regroupe={resultRegroupe}
              niveau1Resolu={resultNiveau1Resolu}
              onNouveau={resetFlow}
              onRetour={onClose}
            />
          )}
        </div>
      </div>
    </div>
  );
}

// ─── Icons ─────────────────────────────────────────────────────

function CloseIcon() {
  return (
    <svg className="w-4 h-4" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <path d="M2 2l12 12M14 2L2 14" />
    </svg>
  );
}

function ChevronLeftIcon() {
  return <span className="text-lg leading-none">{'\u2039'}</span>;
}

function StepIndicator({ current, total }: { current: number; total: number }) {
  return (
    <div className="flex items-center gap-1.5">
      {Array.from({ length: total }).map((_, i) => (
        <div
          key={i}
          className={cn(
            'h-1.5 rounded-full transition-all',
            i < current ? 'bg-[#5DE5FF] w-5' : 'bg-white/10 w-3',
          )}
        />
      ))}
      <span className="text-[10px] text-dim ml-1">{current}/{total}</span>
    </div>
  );
}

// ─── Step 0: Parc (conditional) ────────────────────────────────

interface EquipementKartingStaff {
  id: string;
  code: string;
  libelle: string;
  photo_url: string | null;
  zone_nom: string | null;
  categorie_id: string;
  categorie_nom: string;
  criticite_defaut: string;
  fiche_arcade_id: string | null;
}

/** Équipements karting du parc, pour le staff autorisé (connecté par code PIN, sans compte) */
async function equipementsKartingStaff(staffId: string, parcId: string): Promise<EquipementKartingStaff[]> {
  const { data, error } = await supabase.rpc('staff_karting_equipements', { p_utilisateur: staffId, p_parc: parcId });
  if (error) return [];
  return (data ?? []) as EquipementKartingStaff[];
}

function EtapeParc({ parcIds, onSelect }: { parcIds: string[]; onSelect: (p: ParcOption) => void }) {
  const [parcs, setParcs] = useState<ParcOption[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    supabase
      .from('parcs')
      .select('id, code, nom')
      .in('id', parcIds)
      .eq('actif', true)
      .order('nom')
      .then(({ data }) => {
        if (data) setParcs(data);
        setLoading(false);
      });
  }, [parcIds.join(',')]);

  if (loading) return <Loading />;

  return (
    <div className="p-4 pb-24">
      <div className="flex flex-col gap-3">
        {parcs.map((p) => (
          <button
            key={p.id}
            onClick={() => onSelect(p)}
            className="bg-[#131836] border border-white/[0.08] rounded-2xl p-5 text-left active:scale-[0.98] active:border-[#5DE5FF] transition-all min-h-[72px]"
          >
            <div className="text-sm font-bold text-white">{p.nom}</div>
            <div className="text-[11px] text-dim mt-1">{p.code}</div>
          </button>
        ))}
      </div>
    </div>
  );
}

// ─── Step 1: Categorie ─────────────────────────────────────────

function EtapeCategorie({
  parcId,
  staffKartingId,
  recherche,
  onRecherche,
  onSelect,
}: {
  parcId: string | null;
  /** Staff autorisé au karting (connecté par code PIN) : uniquement le karting */
  staffKartingId?: string | null;
  recherche: string;
  onRecherche: (v: string) => void;
  onSelect: (cat: Categorie) => void;
}) {
  const [categories, setCategories] = useState<Categorie[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!parcId) return;
    setLoading(true);
    if (staffKartingId) {
      void equipementsKartingStaff(staffKartingId, parcId).then((rows) => {
        const map = new Map<string, Categorie>();
        for (const r of rows) {
          const existing = map.get(r.categorie_id);
          if (existing) existing.nb++;
          else map.set(r.categorie_id, { id: r.categorie_id, nom: r.categorie_nom, criticite_defaut: r.criticite_defaut, nb: 1 });
        }
        setCategories(Array.from(map.values()).sort((a, b) => a.nom.localeCompare(b.nom)));
        setLoading(false);
      });
      return;
    }
    chargerToutesLesPages<any>((debut, fin) =>
      supabase
        .from('equipements')
        .select('categorie_id, categories_equipement!inner(id, nom, criticite_defaut, activite)')
        .eq('parc_id', parcId)
        .eq('statut', 'actif')
        .order('id')
        .range(debut, fin)
    )
      .then((data) => {
        const map = new Map<string, Categorie>();
        for (const row of data) {
          const cat = row.categories_equipement as any;
          const existing = map.get(cat.id);
          if (existing) { existing.nb++; } else {
            map.set(cat.id, { id: cat.id, nom: cat.nom, criticite_defaut: cat.criticite_defaut, nb: 1 });
          }
        }
        setCategories(Array.from(map.values()).sort((a, b) => a.nom.localeCompare(b.nom)));
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, [parcId, staffKartingId]);

  const filtered = recherche
    ? categories.filter((c) => c.nom.toLowerCase().includes(recherche.toLowerCase()))
    : categories;

  if (loading) return <Loading />;

  return (
    <div className="p-4 pb-24">
      {categories.length > 12 && (
        <input
          type="text"
          value={recherche}
          onChange={(e) => onRecherche(e.target.value)}
          placeholder="Rechercher une categorie..."
          className="w-full bg-[#131836] border border-white/[0.08] rounded-xl p-3.5 text-text text-sm outline-none mb-4 min-h-[48px]"
        />
      )}
      <div className="grid grid-cols-2 gap-3">
        {filtered.map((cat) => (
          <button
            key={cat.id}
            onClick={() => onSelect(cat)}
            className="bg-[#131836] border border-white/[0.08] rounded-2xl p-4 text-left active:scale-[0.97] active:border-[#E85A9B] transition-all min-h-[90px] relative"
          >
            {cat.criticite_defaut === 'bloquant' && (
              <span className="absolute top-2.5 right-2.5 bg-[#FF4D6D]/20 text-[#FF4D6D] text-[9px] font-bold px-1.5 py-0.5 rounded-md uppercase">
                Critique
              </span>
            )}
            <div className="text-2xl mb-2">{getCategorieIcon(cat.nom)}</div>
            <div className="text-[13px] font-semibold text-white leading-tight mb-1">{cat.nom}</div>
            <div className="text-[11px] text-dim">{cat.nb} equipement{cat.nb > 1 ? 's' : ''}</div>
          </button>
        ))}
      </div>
    </div>
  );
}

// ─── Step 2: Equipement ────────────────────────────────────────

function EtapeEquipement({
  parcId,
  staffKartingId,
  categorie,
  recherche,
  onRecherche,
  onSelect,
  onManquant,
}: {
  parcId: string | null;
  staffKartingId?: string | null;
  categorie: Categorie;
  recherche: string;
  onRecherche: (v: string) => void;
  onSelect: (eq: EquipementItem) => void;
  onManquant: (label: string) => void;
}) {
  const [equipements, setEquipements] = useState<EquipementItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [showManquant, setShowManquant] = useState(false);
  const [manquantLabel, setManquantLabel] = useState('');

  useEffect(() => {
    if (!parcId) return;
    setLoading(true);
    if (staffKartingId) {
      void equipementsKartingStaff(staffKartingId, parcId).then((rows) => {
        setEquipements(rows.filter((r) => r.categorie_id === categorie.id).map((r) => ({
          id: r.id, code: r.code, libelle: r.libelle, photo_url: r.photo_url, zone_nom: r.zone_nom,
          fiche_arcade_id: r.fiche_arcade_id ?? null,
        })));
        setLoading(false);
      });
      return;
    }
    chargerToutesLesPages<any>((debut, fin) =>
      supabase
        .from('equipements')
        .select('id, code, libelle, photo_url, fiche_arcade_id, zones!left(nom, ordre)')
        .eq('parc_id', parcId)
        .eq('categorie_id', categorie.id)
        .eq('statut', 'actif')
        .order('code')
        .order('id')
        .range(debut, fin)
    )
      .then((data) => {
        if (data) {
          setEquipements(data.map((e: any) => ({
            id: e.id, code: e.code, libelle: e.libelle, photo_url: e.photo_url,
            zone_nom: e.zones?.nom ?? null,
            fiche_arcade_id: e.fiche_arcade_id ?? null,
          })));
        }
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, [parcId, categorie.id, staffKartingId]);

  const filtered = recherche
    ? equipements.filter((e) =>
        e.code.toLowerCase().includes(recherche.toLowerCase()) ||
        e.libelle.toLowerCase().includes(recherche.toLowerCase())
      )
    : equipements;

  const grouped = useMemo(() => {
    const map = new Map<string, EquipementItem[]>();
    for (const eq of filtered) {
      const zone = eq.zone_nom ?? 'Sans zone';
      if (!map.has(zone)) map.set(zone, []);
      map.get(zone)!.push(eq);
    }
    return Array.from(map.entries());
  }, [filtered]);

  if (loading) return <Loading />;

  return (
    <div className="p-4 pb-24">
      {equipements.length > 10 && (
        <input
          type="text"
          value={recherche}
          onChange={(e) => onRecherche(e.target.value)}
          placeholder="Rechercher par code ou libelle..."
          className="w-full bg-[#131836] border border-white/[0.08] rounded-xl p-3.5 text-text text-sm outline-none mb-4 min-h-[48px]"
        />
      )}

      {grouped.map(([zone, eqs]) => (
        <div key={zone} className="mb-4">
          <div className="text-[10px] text-dim uppercase tracking-wider px-1 mb-2">{zone}</div>
          <div className="flex flex-col gap-2">
            {eqs.map((eq) => (
              <button
                key={eq.id}
                onClick={() => onSelect(eq)}
                className="bg-[#131836] border border-white/[0.08] rounded-xl p-3.5 flex items-center gap-3 text-left active:scale-[0.98] active:border-[#E85A9B] transition-all min-h-[72px]"
              >
                <div className="w-16 h-16 bg-[#0a0e27] rounded-lg flex items-center justify-center flex-shrink-0 overflow-hidden">
                  {eq.photo_url ? (
                    <img src={eq.photo_url} alt="" className="w-full h-full object-cover rounded-lg" />
                  ) : (
                    <span className="text-2xl">{getCategorieIcon(categorie.nom)}</span>
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-bold text-white truncate">{eq.code}</div>
                  <div className="text-[12px] text-dim truncate">{eq.libelle}</div>
                </div>
              </button>
            ))}
          </div>
        </div>
      ))}

      {!showManquant ? (
        <button
          onClick={() => setShowManquant(true)}
          className="w-full mt-4 py-3 text-[12px] text-amber border border-dashed border-amber/30 rounded-xl active:bg-amber/5 min-h-[48px]"
        >
          Equipement absent de la liste
        </button>
      ) : (
        <div className="mt-4 bg-[#131836] border border-amber/30 rounded-xl p-4">
          <div className="text-xs text-amber mb-2 font-semibold">Decrivez l'equipement</div>
          <input
            type="text"
            value={manquantLabel}
            onChange={(e) => setManquantLabel(e.target.value)}
            placeholder="Ex: Borne d'accueil zone B"
            className="w-full bg-[#0a0e27] border border-white/[0.08] rounded-lg p-3 text-text text-sm outline-none mb-3 min-h-[48px]"
          />
          <button
            onClick={() => { if (manquantLabel.trim()) onManquant(manquantLabel.trim()); }}
            disabled={!manquantLabel.trim()}
            className={cn(
              'w-full py-3 rounded-xl text-sm font-semibold min-h-[48px]',
              manquantLabel.trim() ? 'bg-amber/20 text-amber' : 'bg-white/5 text-dim opacity-50'
            )}
          >
            Continuer sans equipement
          </button>
        </div>
      )}
    </div>
  );
}

// ─── Step 3: Symptome ──────────────────────────────────────────

function EtapeSymptome({
  categorieId,
  staffKartingId,
  onSelect,
}: {
  categorieId: string;
  staffKartingId?: string | null;
  onSelect: (symptome: Symptome | null, libre: string | null) => void;
}) {
  const [symptomes, setSymptomes] = useState<Symptome[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<Symptome | null>(null);
  const [commentaire, setCommentaire] = useState('');
  const [isAutre, setIsAutre] = useState(false);
  const [listening, setListening] = useState(false);
  const recognitionRef = useRef<any>(null);

  useEffect(() => {
    if (staffKartingId) {
      void supabase
        .rpc('staff_karting_symptomes', { p_utilisateur: staffKartingId, p_categorie: categorieId })
        .then(({ data }) => {
          if (data) setSymptomes(data as Symptome[]);
          setLoading(false);
        });
      return;
    }
    supabase
      .from('symptomes')
      .select('id, libelle, icone')
      .eq('categorie_id', categorieId)
      .eq('actif', true)
      .order('ordre')
      .order('libelle')
      .then(({ data }) => {
        if (data) setSymptomes(data);
        setLoading(false);
      });
  }, [categorieId, staffKartingId]);

  const toggleVoice = useCallback(() => {
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) return;

    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }

    const recognition = new SR();
    recognition.lang = 'fr-FR';
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;
    recognition.onresult = (e: any) => {
      const transcript = e.results[0][0].transcript;
      setCommentaire((prev) => prev ? `${prev} ${transcript}` : transcript);
    };
    recognition.onend = () => setListening(false);
    recognition.onerror = () => setListening(false);
    recognitionRef.current = recognition;
    recognition.start();
    setListening(true);
  }, [listening]);

  if (loading) return <Loading />;

  // « Autre problème » (bouton en fin de liste) : on décrit le problème ; le titre du
  // ticket reprend le début de la description. Catégorie sans liste : description directe.
  const normalSymptomes = symptomes.filter((s) => !/^autre\b/i.test(s.libelle.trim()));
  const sansListe = normalSymptomes.length === 0;

  if (selected || isAutre || sansListe) {
    return (
      <div className="p-4 pb-24">
        <div className="bg-[#131836] rounded-2xl p-4 mb-4 border border-[#5DE5FF]/20">
          <div className="flex items-center gap-2 mb-3">
            <span className="text-xl">{selected ? selected.icone : '\u270F\uFE0F'}</span>
            <span className="text-sm font-semibold text-white">{selected ? selected.libelle : 'Décris le problème'}</span>
          </div>
          <div className="relative">
            <textarea
              value={commentaire}
              onChange={(e) => setCommentaire(e.target.value)}
              placeholder="Décris le problème observé (obligatoire)..."
              rows={3}
              className="w-full bg-[#0a0e27] border border-white/[0.08] rounded-xl p-3 pr-12 text-text text-sm outline-none resize-none min-h-[72px]"
            />
            <button
              onClick={toggleVoice}
              className={cn(
                'absolute right-2 top-2 w-10 h-10 rounded-lg flex items-center justify-center text-lg',
                listening ? 'bg-[#FF4D6D]/20 text-[#FF4D6D] animate-pulse' : 'bg-white/5 text-dim'
              )}
              title="Dictee vocale"
            >
              {'\u{1F3A4}'}
            </button>
          </div>
          <CorrectionIA valeur={commentaire} onChange={setCommentaire} />
        </div>
        <div className="flex gap-3">
          {!sansListe && (
            <button
              onClick={() => { setSelected(null); setIsAutre(false); setCommentaire(''); }}
              className="flex-1 bg-[#131836] border border-white/[0.08] rounded-xl py-3.5 text-dim text-sm min-h-[56px]"
            >
              Changer
            </button>
          )}
          <button
            onClick={() => {
              // Description du problème obligatoire pour tout ticket
              if (!commentaire.trim()) return;
              onSelect(selected, commentaire.trim());
            }}
            disabled={!commentaire.trim()}
            className={cn(
              'flex-1 rounded-xl py-3.5 text-sm font-bold min-h-[56px]',
              !commentaire.trim() ? 'bg-white/5 text-dim' : 'bg-gradient-to-r from-[#E85A9B] to-[#5DE5FF] text-white'
            )}
          >
            Continuer
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="p-4 pb-24">
      <div className="grid grid-cols-2 gap-3 mb-3">
        {normalSymptomes.map((s) => (
          <button
            key={s.id}
            onClick={() => setSelected(s)}
            className="bg-[#131836] border border-white/[0.08] rounded-2xl p-4 text-center active:scale-[0.97] active:border-[#E85A9B] transition-all min-h-[90px] flex flex-col items-center justify-center gap-2"
          >
            <span className="text-3xl">{s.icone ?? '\u{1F527}'}</span>
            <span className="text-[12px] text-white leading-tight">{s.libelle}</span>
          </button>
        ))}
        <button
          onClick={() => setIsAutre(true)}
          className="bg-[#131836] border border-dashed border-white/[0.15] rounded-2xl p-4 text-center active:scale-[0.97] active:border-[#E85A9B] transition-all min-h-[90px] flex flex-col items-center justify-center gap-2"
        >
          <span className="text-3xl">{'\u270F\uFE0F'}</span>
          <span className="text-[12px] text-white leading-tight">Autre problème (décrire)</span>
        </button>
      </div>
    </div>
  );
}

// ─── Step 4: Photo ─────────────────────────────────────────────

function EtapePhoto({
  parcCode,
  userName,
  onDone,
}: {
  parcCode: string;
  userName: string;
  onDone: (url: string | null, preview: string, video: boolean) => void;
}) {
  const photoRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLInputElement>(null);
  const galerieRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [estVideo, setEstVideo] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const VIDEO_MAX_MO = 50;

  const handlePhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const apercu = URL.createObjectURL(file);
    setPreview(apercu);
    setEstVideo(false);
    setError(null);
    setUploading(true);
    setProgress(10);
    const fakeProgress = setInterval(() => setProgress((p) => Math.min(p + 15, 85)), 300);
    try {
      const result = await uploadPhotoControle(file, {
        bucket: 'alba-incidents',
        parcCode: parcCode || 'UNKN',
        contexte: dateParis(),
        utilisateurNom: userName,
        maxDimension: 1920,
        maxSizeMB: 1,
      });
      setProgress(100);
      onDone(result.path, apercu, false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erreur lors de l'envoi");
      setUploading(false);
      setProgress(0);
    } finally {
      clearInterval(fakeProgress);
    }
  };

  const handleVideo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > VIDEO_MAX_MO * 1024 * 1024) {
      setError(`Vidéo trop lourde (${Math.round(file.size / 1024 / 1024)} Mo, max ${VIDEO_MAX_MO} Mo) : filme environ 30 secondes.`);
      if (videoRef.current) videoRef.current.value = '';
      if (galerieRef.current) galerieRef.current.value = '';
      return;
    }
    const apercu = URL.createObjectURL(file);
    setPreview(apercu);
    setEstVideo(true);
    setError(null);
    setUploading(true);
    setProgress(10);
    const fakeProgress = setInterval(() => setProgress((p) => Math.min(p + 5, 90)), 500);
    try {
      const ext = (file.name.split('.').pop() || 'mp4').toLowerCase().replace(/[^a-z0-9]/g, '') || 'mp4';
      const horodatage = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const chemin = `${parcCode || 'UNKN'}/${dateParis()}/${horodatage}_${Math.random().toString(36).slice(2, 10)}.${ext}`;
      // Sans réseau, la vidéo est gardée sur l'appareil et partira toute seule
      await envoyerPhotoOuMettreEnFile('alba-incidents', chemin, file, file.type || 'video/mp4');
      setProgress(100);
      onDone(chemin, apercu, true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erreur lors de l'envoi de la vidéo");
      setUploading(false);
      setProgress(0);
    } finally {
      clearInterval(fakeProgress);
    }
  };

  const handleRetake = () => {
    setPreview(null);
    setEstVideo(false);
    setUploading(false);
    setProgress(0);
    setError(null);
    if (photoRef.current) photoRef.current.value = '';
    if (videoRef.current) videoRef.current.value = '';
    if (galerieRef.current) galerieRef.current.value = '';
  };

  // Photo ou vidéo déjà dans la galerie du téléphone / de la tablette
  const handleGalerie = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.type.startsWith('video/')) void handleVideo(e);
    else void handlePhoto(e);
  };

  return (
    <div className="p-4 pb-24 flex flex-col items-center">
      <input ref={photoRef} type="file" accept="image/*" capture="environment" onChange={handlePhoto} className="hidden" />
      <input ref={videoRef} type="file" accept="video/*" capture="environment" onChange={handleVideo} className="hidden" />
      <input ref={galerieRef} type="file" accept="image/*,video/*" onChange={handleGalerie} className="hidden" />

      {!preview ? (
        <div className="flex-1 flex flex-col items-center justify-center py-8 w-full">
          <div className="text-sm text-dim text-center mb-6 max-w-[300px]">
            Prends une photo ou une courte vidéo du problème (obligatoire : le technicien voit tout de suite de quoi il s’agit)
          </div>
          <div className="flex flex-col gap-3 w-full max-w-[320px]">
            <button
              onClick={() => photoRef.current?.click()}
              className="bg-gradient-to-r from-[#E85A9B] to-[#5DE5FF] text-white px-6 py-4 rounded-2xl text-base font-bold active:scale-95 transition-transform min-h-[64px]"
            >
              {'\u{1F4F7}'} Prendre une photo
            </button>
            <button
              onClick={() => videoRef.current?.click()}
              className="bg-[#131836] border border-[#5DE5FF]/40 text-[#5DE5FF] px-6 py-4 rounded-2xl text-base font-bold active:scale-95 transition-transform min-h-[64px]"
            >
              {'\u{1F3A5}'} Filmer une vidéo
            </button>
            <button
              onClick={() => galerieRef.current?.click()}
              className="border border-white/10 text-dim px-6 py-4 rounded-2xl text-base font-semibold active:scale-95 transition-transform min-h-[56px]"
            >
              {'\u{1F5BC}\u{FE0F}'} Depuis la galerie
            </button>
          </div>
          {error && <div className="text-[#FF4D6D] text-xs mt-4 text-center max-w-[300px]">{error}</div>}
        </div>
      ) : (
        <div className="w-full">
          <div className="relative rounded-2xl overflow-hidden mb-4 bg-black">
            {estVideo ? (
              <video src={preview} controls playsInline className="w-full max-h-[50vh]" />
            ) : (
              <img src={preview} alt="Aperçu" className="w-full max-h-[50vh] object-contain" />
            )}
          </div>

          {uploading && (
            <div className="mb-4">
              <div className="h-2 bg-white/10 rounded-full overflow-hidden">
                <div className="h-full bg-gradient-to-r from-[#E85A9B] to-[#5DE5FF] rounded-full transition-all duration-300" style={{ width: `${progress}%` }} />
              </div>
              <div className="text-[11px] text-dim text-center mt-1.5">{progress < 100 ? `Envoi en cours... ${progress}%` : 'Envoi terminé'}</div>
            </div>
          )}

          {error && (
            <div className="bg-[#FF4D6D]/10 border border-[#FF4D6D]/25 rounded-xl p-3 mb-4 text-center">
              <div className="text-[#FF4D6D] text-xs font-semibold mb-1">Erreur</div>
              <div className="text-dim text-[11px]">{error}</div>
              <button onClick={handleRetake} className="mt-2 text-[#5DE5FF] text-xs underline">Réessayer</button>
            </div>
          )}

          {!uploading && !error && (
            <button onClick={handleRetake} className="w-full bg-[#131836] border border-white/[0.08] rounded-xl py-3 text-dim text-sm min-h-[48px]">
              Refaire
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** Niveaux de ticket (règle de Ryad) */
const NIVEAUX_PROBLEME = [
  { code: 'bloquant', titre: 'BLOQUANT', detail: 'Activité à l’arrêt ou hors service : exploitation impossible' },
  { code: 'majeur', titre: 'MAJEUR', detail: 'Activité en service, en fonctionnement dégradé : le défaut perturbe l’exploitation' },
  { code: 'mineur', titre: 'MINEUR', detail: 'Activité pleinement fonctionnelle : défaut de réglage ou esthétique, sans impact technique' },
] as const;

/** Questions posées pour trouver le niveau ; « Oui » donne le niveau, « Non » passe à la question suivante */
const QUESTIONS_NIVEAU = [
  { question: 'L’activité est-elle à l’arrêt ou hors service ?', siOui: 'bloquant' },
  { question: 'L’activité fonctionne-t-elle en mode dégradé (panne partielle, fonctionnement perturbé) ?', siOui: 'majeur' },
  { question: 'S’agit-il uniquement d’un défaut de réglage ou esthétique, sans impact sur le fonctionnement ?', siOui: 'mineur' },
] as const;

function QuestionsNiveau({
  valeur,
  onChange,
  couleurs,
}: {
  valeur: string | null;
  onChange: (code: string) => void;
  couleurs: Record<string, string>;
}) {
  const [etape, setEtape] = useState(0);
  const [manuel, setManuel] = useState(false);
  const niveau = NIVEAUX_PROBLEME.find((n) => n.code === valeur);

  if (niveau && !manuel) {
    return (
      <div>
        <div className={cn('rounded-xl border px-3.5 py-3', couleurs[niveau.code])}>
          <div className="text-[12px] font-bold">{niveau.titre}</div>
          <div className="text-[12px] mt-0.5 text-white">{niveau.detail}</div>
        </div>
        <button
          type="button"
          onClick={() => { setEtape(0); setManuel(false); onChange(''); }}
          className="mt-2 text-[12px] text-nikito-cyan min-h-[40px]"
        >
          ↺ Refaire les questions
        </button>
      </div>
    );
  }

  if (manuel || etape >= QUESTIONS_NIVEAU.length) {
    return (
      <div className="flex flex-col gap-2">
        <div className="text-[12px] text-dim mb-1">Choisis le niveau qui correspond :</div>
        {NIVEAUX_PROBLEME.map((n) => (
          <button
            key={n.code}
            type="button"
            onClick={() => { setManuel(false); onChange(n.code); }}
            className="text-left rounded-xl border border-white/[0.08] text-dim px-3.5 py-3 min-h-[56px]"
          >
            <div className="text-[12px] font-bold">{n.titre}</div>
            <div className="text-[12px] mt-0.5">{n.detail}</div>
          </button>
        ))}
      </div>
    );
  }

  const q = QUESTIONS_NIVEAU[etape];
  return (
    <div>
      <div className="text-[11px] text-dim mb-1">Question {etape + 1} sur {QUESTIONS_NIVEAU.length}</div>
      <div className="text-[14px] text-white font-semibold mb-3">{q.question}</div>
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => onChange(q.siOui)}
          className="rounded-xl border border-white/[0.12] bg-white/[0.04] text-white text-[14px] font-semibold min-h-[48px]"
        >
          Oui
        </button>
        <button
          type="button"
          onClick={() => setEtape(etape + 1)}
          className="rounded-xl border border-white/[0.12] bg-white/[0.04] text-white text-[14px] font-semibold min-h-[48px]"
        >
          Non
        </button>
      </div>
      <button type="button" onClick={() => setManuel(true)} className="mt-2 text-[12px] text-dim underline min-h-[40px]">
        Je choisis moi-même
      </button>
      <div className="mt-1 text-[11px] text-[#FFB547]">Réponds aux questions avant d’envoyer</div>
    </div>
  );
}

// ─── Step 5: Recap ─────────────────────────────────────────────

function EtapeRecap({
  state,
  isStaff,
  modeExpert,
  parcId,
  onPrioriteChoisie,
  onTechnicienAssigne,
  onEcheance,
  onModifier,
  onEnvoyer,
  submitting,
  error,
}: {
  state: SignalementState;
  isStaff: boolean;
  modeExpert: boolean;
  parcId: string | null;
  onPrioriteChoisie: (code: string) => void;
  onTechnicienAssigne: (id: string | null) => void;
  onEcheance: (date: string | null) => void;
  onModifier: () => void;
  onEnvoyer: () => void;
  submitting: boolean;
  error: string | null;
}) {
  const [showExpert, setShowExpert] = useState(false);
  const [techniciens, setTechniciens] = useState<{ id: string; prenom: string; nom: string }[]>([]);

  useEffect(() => {
    if (!modeExpert || !parcId) return;
    supabase
      .from('utilisateurs')
      .select('id, prenom, nom, roles!inner(code), parcs_utilisateurs!inner(parc_id)')
      .eq('actif', true)
      .eq('statut_validation', 'valide')
      .eq('roles.code', 'technicien')
      .eq('parcs_utilisateurs.parc_id', parcId)
      .order('nom')
      .then(({ data }) => {
        if (data) setTechniciens(data.map((d: any) => ({ id: d.id, prenom: d.prenom, nom: d.nom })));
      });
  }, [modeExpert, parcId]);

  const prioriteColors: Record<string, string> = {
    bloquant: 'bg-[#FF4D6D]/20 text-[#FF4D6D] border-[#FF4D6D]/30',
    majeur: 'bg-[#FFB547]/20 text-[#FFB547] border-[#FFB547]/30',
    mineur: 'bg-[#D4F542]/20 text-[#D4F542] border-[#D4F542]/30',
  };

  return (
    <div className="p-4 pb-32">
      {state.photoPreview && (
        <div className="rounded-2xl overflow-hidden mb-4 bg-black">
          {state.mediaVideo ? (
            <video src={state.photoPreview} controls playsInline className="w-full max-h-[240px]" />
          ) : (
            <img src={state.photoPreview} alt="" className="w-full max-h-[200px] object-cover" />
          )}
        </div>
      )}
      {!state.photoUrl && (
        <div className="text-[12px] text-[#FF4D6D] bg-[#FF4D6D]/10 border border-[#FF4D6D]/25 rounded-xl p-3 mb-3 text-center">
          Photo ou vidéo obligatoire : appuie sur « Modifier » pour l’ajouter
        </div>
      )}

      <div className="bg-[#131836] rounded-xl p-4 mb-3 border border-white/[0.06]">
        <div className="text-[10px] text-dim uppercase tracking-wider mb-1.5">Equipement</div>
        <div className="flex items-center gap-2">
          <span className="text-lg">{state.categorie ? getCategorieIcon(state.categorie.nom) : '\u{1F4E6}'}</span>
          <div>
            <div className="text-sm font-semibold text-white">
              {state.equipement?.code ?? state.equipementManquantLabel ?? 'Non specifie'}
            </div>
            <div className="text-[11px] text-dim">
              {state.equipement?.libelle ?? state.categorie?.nom ?? ''} {state.equipement?.zone_nom ? `\u00B7 ${state.equipement.zone_nom}` : ''}
            </div>
          </div>
        </div>
      </div>

      <div className="bg-[#131836] rounded-xl p-4 mb-3 border border-white/[0.06]">
        <div className="text-[10px] text-dim uppercase tracking-wider mb-1.5">Symptome</div>
        <div className="flex items-center gap-2">
          <span className="text-lg">{state.symptome?.icone ?? '\u270F\uFE0F'}</span>
          <div>
            <div className="text-sm font-semibold text-white">{state.symptome?.libelle ?? 'Problème décrit'}</div>
            {state.symptomeLibre && <div className="text-[11px] text-dim">{state.symptomeLibre}</div>}
          </div>
        </div>
      </div>

      <div className="bg-[#131836] rounded-xl p-4 mb-3 border border-white/[0.06]">
        <div className="text-[10px] text-dim uppercase tracking-wider mb-2">Niveau du problème *</div>
        <QuestionsNiveau valeur={state.prioriteChoisie} onChange={onPrioriteChoisie} couleurs={prioriteColors} />
      </div>

      {isStaff && (
        <div className="bg-[#FFB547]/10 border border-[#FFB547]/25 rounded-xl p-3 mb-3 text-center">
          <div className="text-[#FFB547] text-[11px] font-semibold">
            Ce signalement sera soumis a l'approbation du manager de votre parc
          </div>
        </div>
      )}

      {/* Mode expert */}
      {modeExpert && (
        <div className="mb-3">
          {!showExpert ? (
            <button
              onClick={() => setShowExpert(true)}
              className="w-full bg-[#131836] border border-[#5DE5FF]/20 rounded-xl py-3 text-[#5DE5FF] text-[12px] font-semibold active:bg-[#5DE5FF]/5 min-h-[48px]"
            >
              Options expert
            </button>
          ) : (
            <div className="bg-[#131836] border border-[#5DE5FF]/20 rounded-xl p-4 space-y-4">
              <div className="text-[10px] text-[#5DE5FF] uppercase tracking-wider font-semibold mb-2">Mode expert</div>

              {techniciens.length > 0 && (
                <div>
                  <div className="text-[11px] text-dim mb-2">Assigner un technicien</div>
                  <select
                    value={state.technicienAssigneId ?? ''}
                    onChange={(e) => onTechnicienAssigne(e.target.value || null)}
                    className="w-full bg-[#0a0e27] border border-white/[0.08] rounded-lg p-2.5 text-text text-sm outline-none min-h-[40px]"
                  >
                    <option value="">Auto (par rotation)</option>
                    {techniciens.map((t) => (
                      <option key={t.id} value={t.id}>{t.prenom} {t.nom}</option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <div className="text-[11px] text-dim mb-2">Echeance cible</div>
                <input
                  type="datetime-local"
                  value={state.echeanceSouhaitee ?? ''}
                  onChange={(e) => onEcheance(e.target.value || null)}
                  className="w-full bg-[#0a0e27] border border-white/[0.08] rounded-lg p-2.5 text-text text-sm outline-none min-h-[40px]"
                />
              </div>
            </div>
          )}
        </div>
      )}

      {error && (
        <div className="bg-[#FF4D6D]/10 border border-[#FF4D6D]/25 rounded-xl p-3 mb-3 text-center">
          <div className="text-[#FF4D6D] text-xs">{error}</div>
        </div>
      )}

      <div className="sticky bottom-0 bg-[#0a0e27]/95 backdrop-blur-xl border-t border-white/[0.06] p-4 -mx-4 flex gap-3" style={{ paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 16px)' }}>
        <button onClick={onModifier} className="flex-1 bg-[#131836] border border-white/[0.08] rounded-xl py-3.5 text-dim text-sm min-h-[56px]">
          Modifier
        </button>
        <button
          onClick={onEnvoyer}
          disabled={submitting || !state.photoUrl || !state.prioriteChoisie}
          className={cn(
            'flex-[2] rounded-xl py-3.5 text-sm font-bold min-h-[56px]',
            submitting || !state.photoUrl ? 'bg-white/10 text-dim' : 'bg-gradient-to-r from-[#E85A9B] to-[#5DE5FF] text-white active:scale-[0.98]'
          )}
        >
          {submitting ? 'Envoi en cours...' : 'Envoyer le signalement'}
        </button>
      </div>
    </div>
  );
}

// ─── Step 2bis: Niveau 1 (dépannage de 1re ligne) ──────────────

interface FicheArcade {
  modele: string;
  but_du_jeu: string | null;
  utilisation: string | null;
  etapes_niveau1: { ordre: number; texte: string }[];
}

function EtapeNiveau1({
  ficheId,
  onResolu,
  onNonResolu,
  resolution,
}: {
  ficheId: string;
  onResolu: () => void;
  onNonResolu: () => void;
  /** Enregistrement de la résolution en cours */
  resolution: boolean;
}) {
  const [fiche, setFiche] = useState<FicheArcade | null>(null);
  const [loading, setLoading] = useState(true);
  const [coches, setCoches] = useState<Set<number>>(new Set());
  const [infosOuvertes, setInfosOuvertes] = useState(false);

  useEffect(() => {
    let actif = true;
    setLoading(true);
    supabase
      .from('arcade_fiches_techniques')
      .select('modele, but_du_jeu, utilisation, etapes_niveau1')
      .eq('id', ficheId)
      .maybeSingle()
      .then(({ data }) => {
        if (!actif) return;
        if (data) {
          const etapes = Array.isArray(data.etapes_niveau1)
            ? (data.etapes_niveau1 as { ordre: number; texte: string }[]).slice().sort((a, b) => a.ordre - b.ordre)
            : [];
          setFiche({ modele: data.modele, but_du_jeu: data.but_du_jeu, utilisation: data.utilisation, etapes_niveau1: etapes });
        }
        setLoading(false);
      });
    return () => { actif = false; };
  }, [ficheId]);

  const toggle = (ordre: number) => {
    setCoches((prev) => {
      const next = new Set(prev);
      if (next.has(ordre)) next.delete(ordre); else next.add(ordre);
      return next;
    });
  };

  if (loading) return <Loading />;

  if (!fiche) {
    // Fiche introuvable : on ne bloque pas le signalement
    return (
      <div className="p-4 pb-24">
        <div className="text-sm text-dim text-center py-8">Fiche de dépannage indisponible.</div>
        <button
          onClick={onNonResolu}
          className="w-full rounded-xl py-3.5 text-sm font-bold min-h-[56px] bg-gradient-to-r from-[#E85A9B] to-[#5DE5FF] text-white"
        >
          Continuer le signalement
        </button>
      </div>
    );
  }

  return (
    <div className="p-4 pb-28">
      <div className="bg-[#5DE5FF]/10 border border-[#5DE5FF]/25 rounded-xl p-3.5 mb-4">
        <div className="text-[13px] text-white font-semibold">
          {'\u{1F6E0}\u{FE0F}'} Avant de créer un ticket, essaie ces gestes simples
        </div>
        <div className="text-[12px] text-dim mt-1">
          La plupart des pannes d'arcade se règlent en 1 minute. Si ça repart, aucun ticket n'est créé.
        </div>
      </div>

      {(fiche.but_du_jeu || fiche.utilisation) && (
        <div className="mb-4">
          <button
            onClick={() => setInfosOuvertes((v) => !v)}
            className="w-full flex items-center justify-between bg-[#131836] border border-white/[0.08] rounded-xl px-3.5 py-3 text-left min-h-[48px]"
          >
            <span className="text-[12px] text-dim">À propos de « {fiche.modele} »</span>
            <span className="text-dim text-lg leading-none">{infosOuvertes ? '\u2212' : '+'}</span>
          </button>
          {infosOuvertes && (
            <div className="bg-[#0a0e27] border border-white/[0.06] border-t-0 rounded-b-xl px-3.5 py-3 -mt-1 space-y-2">
              {fiche.but_du_jeu && (
                <div>
                  <div className="text-[10px] text-dim uppercase tracking-wider mb-0.5">But du jeu</div>
                  <div className="text-[12px] text-text">{fiche.but_du_jeu}</div>
                </div>
              )}
              {fiche.utilisation && (
                <div>
                  <div className="text-[10px] text-dim uppercase tracking-wider mb-0.5">Utilisation</div>
                  <div className="text-[12px] text-text">{fiche.utilisation}</div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <div className="text-[10px] text-dim uppercase tracking-wider px-1 mb-2">Dépannage niveau 1</div>
      <div className="flex flex-col gap-2 mb-5">
        {fiche.etapes_niveau1.map((e) => (
          <button
            key={e.ordre}
            onClick={() => toggle(e.ordre)}
            className={cn(
              'flex items-start gap-3 text-left bg-[#131836] border rounded-xl p-3.5 transition-colors min-h-[56px]',
              coches.has(e.ordre) ? 'border-[#4DD09E]/50' : 'border-white/[0.08]'
            )}
          >
            <span
              className={cn(
                'mt-0.5 w-6 h-6 rounded-md flex items-center justify-center flex-shrink-0 text-[13px] font-bold',
                coches.has(e.ordre) ? 'bg-[#4DD09E]/20 text-[#4DD09E]' : 'bg-white/[0.06] text-dim'
              )}
            >
              {coches.has(e.ordre) ? '\u2713' : e.ordre}
            </span>
            <span className={cn('text-[13px] leading-snug', coches.has(e.ordre) ? 'text-dim line-through' : 'text-text')}>
              {e.texte}
            </span>
          </button>
        ))}
      </div>

      <div className="sticky bottom-0 bg-[#0a0e27]/95 backdrop-blur-xl border-t border-white/[0.06] p-4 -mx-4 flex flex-col gap-2.5" style={{ paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 16px)' }}>
        <button
          onClick={onResolu}
          disabled={resolution}
          className={cn(
            'w-full rounded-xl py-3.5 text-sm font-bold min-h-[56px]',
            resolution ? 'bg-white/10 text-dim' : 'bg-[#4DD09E]/20 text-[#4DD09E] border border-[#4DD09E]/40 active:scale-[0.98]'
          )}
        >
          {resolution ? 'Enregistrement...' : '\u2705 Problème résolu'}
        </button>
        <button
          onClick={onNonResolu}
          disabled={resolution}
          className="w-full rounded-xl py-3.5 text-sm font-semibold min-h-[56px] bg-[#131836] border border-white/[0.08] text-dim active:scale-[0.98]"
        >
          Essayé, non résolu → signaler
        </button>
      </div>
    </div>
  );
}

// ─── Step 6: Succes ────────────────────────────────────────────

function EtapeDoublon({
  tickets,
  connecte,
  onContinuer,
  onFermer,
}: {
  tickets: TicketEnCours[];
  /** Compte connecté : peut ajouter une remarque (note) au ticket existant */
  connecte: boolean;
  onContinuer: () => void;
  onFermer: () => void;
}) {
  const [noteSur, setNoteSur] = useState<string | null>(tickets.length === 1 ? tickets[0].id : null);
  const [texte, setTexte] = useState('');
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const [ajoutee, setAjoutee] = useState<string | null>(null);

  const ajouterNote = async () => {
    if (!noteSur || !texte.trim()) return;
    setEnvoi(true);
    setErreur(null);
    const { error } = await supabase.from('notes_partagees').insert({ objet_type: 'ticket', objet_id: noteSur, texte: texte.trim() });
    setEnvoi(false);
    if (error) setErreur(error.message);
    else setAjoutee(tickets.find((t) => t.id === noteSur)?.numero_bt ?? '');
  };

  if (ajoutee !== null) {
    return (
      <div className="flex flex-col items-center justify-center p-6 py-16 text-center gap-4">
        <div className="text-xl font-bold">Remarque ajoutée au ticket {ajoutee}</div>
        <div className="text-sm text-dim max-w-[320px]">Les personnes qui suivent ce ticket sont prévenues. Pas besoin d’en créer un nouveau.</div>
        <button onClick={onFermer} className="bg-nikito-cyan text-bg-app px-6 rounded-xl text-[14px] font-bold min-h-[48px]">
          Terminer
        </button>
      </div>
    );
  }

  return (
    <div className="p-4 flex flex-col gap-3">
      <div className="bg-amber/10 border border-amber/40 rounded-xl p-3.5">
        <div className="text-[15px] font-semibold text-amber">
          ⚠️ {tickets.length > 1 ? `${tickets.length} tickets sont déjà en cours` : 'Il y a déjà un ticket en cours'} pour cet équipement
        </div>
        <div className="text-[13px] text-dim mt-1">
          Vérifie que ce n’est pas la même panne avant d’en créer un nouveau.
        </div>
      </div>

      {tickets.map((t) => (
        <button
          key={t.id}
          onClick={() => connecte && setNoteSur(t.id)}
          className={cn(
            'text-left bg-bg-card rounded-xl border p-3.5 flex flex-col gap-1',
            noteSur === t.id && connecte ? 'border-nikito-cyan/60' : 'border-white/[0.08]'
          )}
        >
          <div className="flex items-center gap-2">
            <span className="font-mono text-nikito-cyan text-[13px]">{t.numero_bt}</span>
            <span className="text-[11px] px-2 py-0.5 rounded bg-white/[0.06] text-dim">{t.statut.replace('_', ' ')}</span>
          </div>
          {t.titre && <div className="text-[14px] font-semibold">{t.titre}</div>}
          {t.description && <div className="text-[13px] text-dim line-clamp-2">{t.description}</div>}
          <div className="text-[11px] text-faint">
            Signalé le {new Date(t.declare_le).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}
            {t.declare_par_nom ? ` par ${t.declare_par_nom}` : ''}
          </div>
        </button>
      ))}

      {connecte && (
        <div className="bg-bg-card rounded-xl border border-white/[0.08] p-3.5 flex flex-col gap-2">
          <div className="text-[13px] font-semibold">C’est la même panne ? Ajoute ta remarque au ticket existant</div>
          <textarea
            value={texte}
            onChange={(e) => setTexte(e.target.value)}
            rows={2}
            maxLength={4000}
            placeholder={noteSur ? 'Ex. Toujours en panne ce matin, la piste 3 aussi…' : 'Choisis d’abord le ticket ci-dessus'}
            disabled={!noteSur}
            className="w-full bg-bg-deep border border-white/[0.08] rounded-[10px] p-2.5 text-text text-[13px] outline-none focus:border-nikito-cyan resize-none disabled:opacity-50"
          />
          {erreur && <div className="text-[12px] text-red">{erreur}</div>}
          <button
            onClick={ajouterNote}
            disabled={!noteSur || !texte.trim() || envoi}
            className="bg-nikito-cyan text-bg-app rounded-xl text-[14px] font-bold min-h-[48px] disabled:opacity-40"
          >
            {envoi ? 'Envoi…' : 'Ajouter ma remarque'}
          </button>
        </div>
      )}

      <button onClick={onContinuer} className="border border-white/15 text-dim rounded-xl text-[14px] min-h-[48px]">
        C’est une autre panne : créer un nouveau ticket
      </button>
    </div>
  );
}

function EtapeSucces({
  numeroBt,
  prioriteCode,
  validationManager,
  regroupe,
  niveau1Resolu,
  onNouveau,
  onRetour,
}: {
  numeroBt: string | null;
  prioriteCode: string | null;
  validationManager: string | null;
  regroupe: boolean;
  /** Panne réglée au dépannage niveau 1 : aucun incident créé, simple journalisation */
  niveau1Resolu: boolean;
  onNouveau: () => void;
  onRetour: () => void;
}) {
  const [showCheck, setShowCheck] = useState(false);
  useEffect(() => { setTimeout(() => setShowCheck(true), 100); }, []);

  const isBloquant = prioriteCode === 'bloquant';
  const isMajeur = prioriteCode === 'majeur';
  const needsApproval = validationManager === 'en_attente';

  if (niveau1Resolu) {
    return (
      <div className="flex flex-col items-center justify-center p-6 py-16 text-center">
        <div
          className={cn(
            'w-24 h-24 rounded-full flex items-center justify-center mb-6 transition-all duration-500 bg-[#4DD09E]/20',
            showCheck ? 'scale-100 opacity-100' : 'scale-50 opacity-0'
          )}
        >
          <svg
            className={cn('w-12 h-12 transition-all duration-500', showCheck ? 'scale-100' : 'scale-0')}
            viewBox="0 0 24 24" fill="none" stroke="#4DD09E" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"
          >
            <path d="M20 6L9 17l-5-5" />
          </svg>
        </div>
        <div className="text-2xl font-bold text-white mb-2">Réglé sur place {'\u{1F389}'}</div>
        <div className="text-sm text-dim mb-6 max-w-[320px]">
          Bien joué : la panne a été réglée au niveau 1, aucun ticket n'est créé. Le geste est enregistré pour le suivi.
        </div>
        <div className="flex flex-col gap-3 w-full max-w-[320px]">
          <button onClick={onNouveau} className="bg-gradient-to-r from-[#E85A9B] to-[#5DE5FF] text-white py-4 rounded-2xl text-sm font-bold active:scale-95 min-h-[56px]">
            Nouveau signalement
          </button>
          <button onClick={onRetour} className="bg-[#131836] border border-white/[0.08] text-dim py-3.5 rounded-xl text-sm min-h-[48px]">
            Fermer
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center justify-center p-6 py-16 text-center">
      <div
        className={cn(
          'w-24 h-24 rounded-full flex items-center justify-center mb-6 transition-all duration-500',
          showCheck ? 'scale-100 opacity-100' : 'scale-50 opacity-0',
          needsApproval ? 'bg-[#FFB547]/20' : 'bg-[#4DD09E]/20'
        )}
      >
        <svg
          className={cn('w-12 h-12 transition-all duration-500', showCheck ? 'scale-100' : 'scale-0')}
          viewBox="0 0 24 24" fill="none"
          stroke={needsApproval ? '#FFB547' : '#4DD09E'}
          strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"
        >
          <path d="M20 6L9 17l-5-5" />
        </svg>
      </div>

      {numeroBt && (
        <div className="text-2xl font-bold text-white mb-2">Signalement #{numeroBt}</div>
      )}

      {regroupe && (
        <div className="text-sm text-nikito-cyan mb-3 max-w-[320px]">
          Un ticket était déjà ouvert sur cette machine : ton problème y a été ajouté (description et photos).
        </div>
      )}
      {validationManager === 'hors_ligne' ? (
        <div className="text-sm text-[#FFB547] mb-6 max-w-[320px]">
          Hors connexion : le signalement est enregistré sur l'appareil et sera envoyé automatiquement au retour du
          réseau.
        </div>
      ) : needsApproval ? (
        <div className="text-sm text-[#FFB547] mb-6 max-w-[300px]">
          Votre signalement a ete enregistre et est en attente de validation par le manager de votre parc.
        </div>
      ) : (
        <div className="text-sm text-dim mb-6 max-w-[300px]">
          {isBloquant || isMajeur
            ? 'Un technicien a ete notifie et va intervenir rapidement.'
            : 'Le ticket a été transmis aux techniciens.'}
        </div>
      )}

      <div className="flex flex-col gap-3 w-full max-w-[320px]">
        <button onClick={onNouveau} className="bg-gradient-to-r from-[#E85A9B] to-[#5DE5FF] text-white py-4 rounded-2xl text-sm font-bold active:scale-95 min-h-[56px]">
          Nouveau signalement
        </button>
        <button onClick={onRetour} className="bg-[#131836] border border-white/[0.08] text-dim py-3.5 rounded-xl text-sm min-h-[48px]">
          Fermer
        </button>
      </div>
    </div>
  );
}

// ─── Loading ───────────────────────────────────────────────────

function Loading() {
  return (
    <div className="flex items-center justify-center py-20">
      <div className="w-8 h-8 border-2 border-[#5DE5FF]/30 border-t-[#5DE5FF] rounded-full animate-spin" />
    </div>
  );
}
