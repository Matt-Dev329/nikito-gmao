import { useMemo, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { cn } from '@/lib/utils';
import { useAuth } from '@/hooks/useAuth';
import { useParcCourant } from '@/hooks/useParcCourant';
import { useParcs } from '@/hooks/queries/useReferentiel';
import { useCatalogueCommandes } from '@/hooks/queries/useCommandes';
import { useSignedUrls } from '@/hooks/useSignedUrl';
import { useToast } from '@/components/ui/ToastProvider';
import { Pill } from '@/components/ui/Pill';
import type { AlbaBucket } from '@/lib/uploadPhotoControle';
import { envoyerDocument, recollerDocument } from '@/lib/envoiGrosFichier';
import { enregistrerBlob, nomDepuisChemin, telechargerUrl } from '@/lib/telecharger';
import { ROLES_DIRECTION_PARC, ROLES_PILOTAGE, aAcces } from '@/lib/acces';
import { DOMAINES_PRESTATAIRES } from '@/lib/domainesPrestataires';
import { AnalyseContrat, type AnalyseContratDonnees } from './AnalyseContrat';

export type TypeDocument = 'plan' | 'manuel' | 'prestataire' | 'contrat' | 'attestation';

/** Rapports et contrats prestataires : société, dates, rangement par parc puis domaine */
const estPrestataire = (type: TypeDocument) => type === 'prestataire' || type === 'contrat';
/** Rôles qui voient (et alimentent) les rapports et contrats prestataires */
const rolesPrestataire = (type: TypeDocument) => (type === 'contrat' ? ROLES_DIRECTION_PARC : ROLES_PILOTAGE);

export const ROLES_DOCUMENTATION = ['direction', 'chef_maintenance', 'directeur_parc', 'manager_parc', 'technicien', 'admin_it'];
const ROLES_EDITION = ['direction', 'chef_maintenance', 'directeur_parc', 'admin_it'];


const BUCKET: AlbaBucket = 'alba-techniques';
const PLAN_GENERAL = 'Plan général du parc';
const TAILLE_MAX = 500 * 1024 * 1024;


interface DocumentTechnique {
  id: string;
  type: TypeDocument;
  parc_id: string | null;
  activite: string | null;
  titre: string;
  description: string | null;
  chemin: string;
  mime: string | null;
  taille: number | null;
  /** Nombre de parties si le fichier a été découpé (gros fichiers) */
  parties: number | null;
  /** Rapports prestataires : société, date d'intervention, prochaine visite */
  prestataire?: string | null;
  date_document?: string | null;
  prochaine_echeance?: string | null;
  cree_le: string;
  parc: { code: string; nom: string } | null;
  /** Contrats : analyse automatique (à quoi sert le contrat, durée, préavis…) */
  analyse_contrat?: AnalyseContratDonnees | AnalyseContratDonnees[] | null;
}

const analyseContratDe = (d: DocumentTechnique) =>
  (Array.isArray(d.analyse_contrat) ? d.analyse_contrat[0] : d.analyse_contrat) ?? null;

const TEXTES: Record<TypeDocument, { titre: string; sousTitre: string; vide: string; ajouter: string }> = {
  plan: {
    titre: 'Plans',
    sousTitre: 'Plans des parcs, des trampolines et des activités, rangés par parc',
    vide: 'Aucun plan pour l’instant.',
    ajouter: '+ Ajouter un plan',
  },
  manuel: {
    titre: 'Manuels',
    sousTitre: 'Manuels techniques de nos activités, rangés par activité',
    vide: 'Aucun manuel pour l’instant.',
    ajouter: '+ Ajouter un manuel',
  },
  prestataire: {
    titre: 'Rapports prestataires',
    sousTitre: 'Comptes rendus des prestataires extérieurs (extincteurs, électricité…), rangés par domaine',
    vide: 'Aucun rapport de prestataire pour l’instant.',
    ajouter: '+ Ajouter un rapport',
  },
  contrat: {
    titre: 'Contrats prestataires',
    sousTitre: 'Contrats signés avec nos prestataires, rangés par parc puis par domaine — réservé aux directeurs de parc',
    vide: 'Aucun contrat pour l’instant.',
    ajouter: '+ Ajouter un contrat',
  },
  attestation: {
    titre: 'Attestations & documents importants',
    sousTitre: 'Attestations de conformité, certificats, assurances et documents officiels, rangés par parc',
    vide: 'Aucun document important pour l’instant.',
    ajouter: '+ Ajouter un document',
  },
};

const COLONNES = 'id, type, parc_id, activite, titre, description, chemin, mime, taille, parties, cree_le, parc:parcs(code, nom)';

const champ =
  'w-full bg-bg-deep border border-white/[0.08] rounded-[10px] p-3 text-text text-[13px] outline-none focus:border-nikito-cyan min-h-[44px]';

function useDocuments(type: TypeDocument) {
  return useQuery({
    queryKey: ['documents-techniques', type],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('documents_techniques')
        .select(
          type === 'contrat'
            ? `${COLONNES}, prestataire, date_document, prochaine_echeance, analyse_contrat:analyses_contrats(*)`
            : estPrestataire(type)
              ? `${COLONNES}, prestataire, date_document, prochaine_echeance`
              : COLONNES
        )
        .eq('type', type)
        .eq('actif', true)
        .order(estPrestataire(type) ? 'date_document' : 'titre', { ascending: !estPrestataire(type) });
      if (error) throw error;
      return (data ?? []) as unknown as DocumentTechnique[];
    },
    // Contrats : rafraîchit tant qu'une analyse tourne
    refetchInterval: (q) =>
      type === 'contrat' && (q.state.data ?? []).some((d) => ['en_attente', 'en_cours'].includes(analyseContratDe(d)?.statut ?? ''))
        ? 5000
        : false,
  });
}

const TOUS_PARCS = 'Tous les parcs';
const A_CLASSER = /^À classer/;
// Parcs dans l'ordre des codes, « Tous les parcs » en dernier
const trierGroupes = (a: string, b: string) => (a === TOUS_PARCS ? 1 : b === TOUS_PARCS ? -1 : a.localeCompare(b, 'fr'));
// Domaines par ordre alphabétique, « À classer » en dernier
const trierDomaines = (a: string, b: string) => (A_CLASSER.test(a) ? 1 : A_CLASSER.test(b) ? -1 : a.localeCompare(b, 'fr'));

function parDomaine<T>(docs: T[], domaineDe: (d: T) => string): [string, T[]][] {
  const m = new Map<string, T[]>();
  docs.forEach((d) => m.set(domaineDe(d), [...(m.get(domaineDe(d)) ?? []), d]));
  return [...m.entries()].sort((a, b) => trierDomaines(a[0], b[0]));
}

/** Plans (par parc) ou manuels (par activité) : consultation et ajout de documents PDF / images. */
export function PageDocumentsTechniques({ type }: { type: TypeDocument }) {
  const { utilisateur } = useAuth();
  const roles = estPrestataire(type) ? rolesPrestataire(type) : ROLES_DOCUMENTATION;
  if (utilisateur && !aAcces(utilisateur, roles)) return <Navigate to="/" replace />;
  return <ContenuDocuments key={type} type={type} />;
}

function ContenuDocuments({ type }: { type: TypeDocument }) {
  const { utilisateur } = useAuth();
  const peutEditer = aAcces(utilisateur, estPrestataire(type) ? rolesPrestataire(type) : ROLES_EDITION);
  const t = TEXTES[type];
  const { data: tousDocuments, isLoading, isError, error } = useDocuments(type);
  const parcCourant = useParcCourant((s) => s.parc);
  // Plans : seulement ceux du parc sélectionné (ou des parcs de l'utilisateur), plus les plans communs
  const documents = useMemo(() => {
    if (type !== 'plan' || !tousDocuments) return tousDocuments;
    const vueGlobale = ['direction', 'chef_maintenance', 'admin_it'].includes(utilisateur?.role_code ?? '');
    return tousDocuments.filter(
      (d) =>
        !d.parc_id ||
        (parcCourant ? d.parc_id === parcCourant.id : vueGlobale || (utilisateur?.parc_ids ?? []).includes(d.parc_id))
    );
  }, [tousDocuments, type, parcCourant, utilisateur]);
  const [filtre, setFiltre] = useState<string | null>(null);
  const [filtreDomaine, setFiltreDomaine] = useState<string | null>(null);
  const [recherche, setRecherche] = useState('');
  const [ajout, setAjout] = useState(false);

  // Plans, rapports et contrats prestataires rangés par parc (puis domaine), manuels par activité
  const domaineDe = (d: DocumentTechnique) => d.activite?.trim() || (type === 'contrat' ? 'À classer' : 'À classer (analyse en cours)');
  const groupeDe = (d: DocumentTechnique) =>
    type === 'plan' || type === 'attestation' || estPrestataire(type)
      ? d.parc
        ? `${d.parc.code} · ${d.parc.nom}`
        : TOUS_PARCS
      : d.activite || 'Autres';

  const categoriesExistantes = useMemo(
    () => [...new Set((documents ?? []).map((d) => (d.activite ?? '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'fr')),
    [documents]
  );

  const groupesDispo = useMemo(() => {
    const m = new Map<string, number>();
    (documents ?? []).forEach((d) => m.set(groupeDe(d), (m.get(groupeDe(d)) ?? 0) + 1));
    return [...m.entries()].sort((a, b) => trierGroupes(a[0], b[0]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [documents, type]);
  const filtreActif = filtre && groupesDispo.some(([g]) => g === filtre) ? filtre : null;

  // Rapports et contrats prestataires : second filtre par domaine (dans le parc choisi)
  const domainesDispo = useMemo(() => {
    if (!estPrestataire(type)) return [];
    const m = new Map<string, number>();
    (documents ?? [])
      .filter((d) => !filtreActif || groupeDe(d) === filtreActif)
      .forEach((d) => m.set(domaineDe(d), (m.get(domaineDe(d)) ?? 0) + 1));
    return [...m.entries()].sort((a, b) => trierDomaines(a[0], b[0]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [documents, type, filtreActif]);
  const domaineActif = filtreDomaine && domainesDispo.some(([g]) => g === filtreDomaine) ? filtreDomaine : null;

  const groupes = useMemo(() => {
    const q = recherche.trim().toLowerCase();
    const m = new Map<string, DocumentTechnique[]>();
    (documents ?? [])
      .filter((d) => !filtreActif || groupeDe(d) === filtreActif)
      .filter((d) => !domaineActif || domaineDe(d) === domaineActif)
      .filter((d) => !q || [d.titre, d.description, d.activite, d.parc?.nom, d.prestataire].filter(Boolean).join(' ').toLowerCase().includes(q))
      .forEach((d) => m.set(groupeDe(d), [...(m.get(groupeDe(d)) ?? []), d]));
    return [...m.entries()].sort((a, b) => trierGroupes(a[0], b[0]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [documents, filtreActif, domaineActif, recherche, type]);

  return (
    <div className="p-4 md:p-6 md:px-7">
      <div className="flex flex-col gap-3 sm:flex-row sm:justify-between sm:items-start mb-4">
        <div>
          <h1 className="text-xl md:text-[22px] font-semibold m-0">{t.titre}</h1>
          <p className="text-[13px] text-dim mt-1">{t.sousTitre}</p>
        </div>
        {peutEditer && !ajout && (
          <button
            onClick={() => setAjout(true)}
            className="bg-gradient-cta text-text px-5 py-2.5 rounded-[10px] text-[13px] font-bold min-h-[44px]"
          >
            {t.ajouter}
          </button>
        )}
      </div>

      {ajout && <FormulaireAjout type={type} onFini={() => setAjout(false)} />}

      <div className="flex flex-col gap-3 mb-4">
        <input
          type="text"
          value={recherche}
          onChange={(e) => setRecherche(e.target.value)}
          placeholder="Rechercher…"
          className="bg-bg-deep border border-white/[0.08] rounded-xl px-4 py-2.5 text-[13px] text-text placeholder:text-faint outline-none focus:border-nikito-cyan/50 min-h-[44px]"
        />
        {groupesDispo.length > 0 && (
          <div className="flex gap-1.5 overflow-x-auto pb-1">
            <Pill variant="cyan" active={!filtreActif} onClick={() => setFiltre(null)}>
              {estPrestataire(type) ? 'Tous les parcs' : 'Tous'} <span className="opacity-60">· {(documents ?? []).length}</span>
            </Pill>
            {groupesDispo.map(([g, n]) => (
              <Pill key={g} variant="cyan" active={filtreActif === g} onClick={() => setFiltre(g)}>
                {g} <span className="opacity-60">· {n}</span>
              </Pill>
            ))}
          </div>
        )}
        {domainesDispo.length > 1 && (
          <div className="flex gap-1.5 overflow-x-auto pb-1">
            <Pill active={!domaineActif} onClick={() => setFiltreDomaine(null)}>
              Tous domaines
            </Pill>
            {domainesDispo.map(([g, n]) => (
              <Pill key={g} active={domaineActif === g} onClick={() => setFiltreDomaine(g)}>
                {g} <span className="opacity-60">· {n}</span>
              </Pill>
            ))}
          </div>
        )}
      </div>

      {isLoading ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="bg-bg-card rounded-xl h-28 animate-pulse" />
          ))}
        </div>
      ) : isError ? (
        <div className="text-red text-[13px] bg-red/10 rounded-lg p-3">Erreur : {(error as Error).message}</div>
      ) : groupes.length === 0 ? (
        <div className="text-center py-16 text-dim text-sm">{t.vide}</div>
      ) : (
        <div className="flex flex-col gap-6">
          {groupes.map(([g, docs]) => (
            <section key={g}>
              <h2 className="text-[13px] text-dim uppercase tracking-wider mb-2">
                {g} <span className="text-faint">· {docs.length}</span>
              </h2>
              {estPrestataire(type) ? (
                <div className="flex flex-col gap-4 pl-3 border-l border-white/[0.06]">
                  {parDomaine(docs, domaineDe).map(([dom, ds]) => (
                    <div key={dom}>
                      <h3 className="text-[12px] text-nikito-cyan font-semibold mb-2">
                        {dom} <span className="text-faint font-normal">· {ds.length}</span>
                      </h3>
                      <GrilleDocuments documents={ds} peutEditer={peutEditer} type={type} categories={categoriesExistantes} />
                    </div>
                  ))}
                </div>
              ) : (
                <GrilleDocuments documents={docs} peutEditer={peutEditer} type={type} categories={categoriesExistantes} />
              )}
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

function GrilleDocuments({
  documents,
  peutEditer,
  type,
  categories,
}: {
  documents: DocumentTechnique[];
  peutEditer: boolean;
  type: TypeDocument;
  categories: string[];
}) {
  const { data: urls } = useSignedUrls(
    documents.filter((d) => !d.parties).map((d) => d.chemin),
    BUCKET
  );
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {documents.map((d) => (
        <CarteDocument key={d.id} doc={d} url={urls?.[d.chemin]} peutEditer={peutEditer} type={type} categories={categories} />
      ))}
    </div>
  );
}

function CarteDocument({
  doc,
  url,
  peutEditer,
  type,
  categories,
}: {
  doc: DocumentTechnique;
  url?: string;
  peutEditer: boolean;
  type: TypeDocument;
  categories: string[];
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const [confirmer, setConfirmer] = useState(false);
  const [chargement, setChargement] = useState<number | null>(null);
  const estImage = (doc.mime ?? '').startsWith('image/');

  // Gros fichier découpé en parties : on les télécharge et on les recolle
  const ouvrirDecoupe = async (e: React.MouseEvent) => {
    if (!doc.parties) return;
    e.preventDefault();
    if (chargement !== null) return;
    // Fenêtre ouverte tout de suite (sinon bloquée après l'attente)
    const fenetre = window.open('', '_blank');
    setChargement(0);
    try {
      const blob = await recollerDocument(BUCKET, doc.chemin, doc.parties, doc.mime, setChargement);
      const lien = URL.createObjectURL(blob);
      if (fenetre) {
        fenetre.location.href = lien;
      } else {
        const a = document.createElement('a');
        a.href = lien;
        a.download = doc.titre;
        a.click();
      }
      setTimeout(() => URL.revokeObjectURL(lien), 10 * 60 * 1000);
    } catch (err) {
      fenetre?.close();
      toast.error((err as Error).message);
    } finally {
      setChargement(null);
    }
  };
  const lienOuvrir = doc.parties ? '#' : url;

  const [telechargement, setTelechargement] = useState(false);
  const telecharger = async () => {
    // Nom lisible : titre du document + extension d'origine
    const extension = (doc.chemin.match(/\.[a-z0-9]+$/i)?.[0] ?? '').toLowerCase();
    const nom = `${doc.titre.normalize('NFD').replace(/[^\w.-]+/g, '_')}${extension}` || nomDepuisChemin(doc.chemin);
    setTelechargement(true);
    try {
      if (doc.parties) {
        enregistrerBlob(await recollerDocument(BUCKET, doc.chemin, doc.parties, doc.mime), nom);
      } else if (url) {
        await telechargerUrl(url, nom);
      }
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setTelechargement(false);
    }
  };

  // Rapports prestataires / contrats : corriger le parc, la catégorie (proposée
  // par l'analyse), le prestataire, le titre et les dates
  const { data: parcs } = useParcs();
  const [edition, setEdition] = useState(false);
  const [modif, setModif] = useState({
    titre: doc.titre,
    parc_id: doc.parc_id ?? '',
    activite: doc.activite ?? '',
    prestataire: doc.prestataire ?? '',
    date_document: doc.date_document ?? '',
    prochaine_echeance: doc.prochaine_echeance ?? '',
  });
  const [enregistrement, setEnregistrement] = useState(false);
  const ouvrirEdition = () => {
    setModif({
      titre: doc.titre,
      parc_id: doc.parc_id ?? '',
      activite: doc.activite ?? '',
      prestataire: doc.prestataire ?? '',
      date_document: doc.date_document ?? '',
      prochaine_echeance: doc.prochaine_echeance ?? '',
    });
    setEdition(true);
  };
  const enregistrerModif = async () => {
    if (!modif.titre.trim()) {
      toast.error('Le titre ne peut pas être vide');
      return;
    }
    setEnregistrement(true);
    const { error } = await supabase
      .from('documents_techniques')
      .update({
        titre: modif.titre.trim(),
        parc_id: modif.parc_id || null,
        activite: modif.activite.trim() || null,
        prestataire: modif.prestataire.trim() || null,
        date_document: modif.date_document || null,
        prochaine_echeance: modif.prochaine_echeance || null,
      })
      .eq('id', doc.id);
    setEnregistrement(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    const parc = ((parcs ?? []) as Array<{ id: string; code: string }>).find((p) => p.id === modif.parc_id);
    setEdition(false);
    toast.success(
      modif.parc_id !== (doc.parc_id ?? '')
        ? `« ${modif.titre.trim()} » réattribué à ${parc?.code ?? 'tous les parcs'}`
        : 'Modifications enregistrées'
    );
    qc.invalidateQueries({ queryKey: ['documents-techniques', type] });
    qc.invalidateQueries({ queryKey: ['analyses-prestataires'] });
  };

  const retirer = async () => {
    const { error } = await supabase.from('documents_techniques').update({ actif: false }).eq('id', doc.id);
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.info(`« ${doc.titre} » retiré`);
    qc.invalidateQueries({ queryKey: ['documents-techniques', type] });
  };

  return (
    <div className="bg-bg-card rounded-xl border border-white/[0.06] overflow-hidden flex flex-col">
      <a href={lienOuvrir} onClick={ouvrirDecoupe} target="_blank" rel="noreferrer" className={cn('block', !lienOuvrir && 'pointer-events-none')}>
        {estImage && url && !doc.parties ? (
          <img src={url} alt="" loading="lazy" className="w-full h-36 object-cover bg-bg-deep" />
        ) : (
          <div className="w-full h-36 bg-bg-deep flex flex-col items-center justify-center gap-1 text-dim">
            <span className="text-4xl">{estImage ? '🖼️' : '📄'}</span>
            <span className="text-[11px] uppercase tracking-wider">{estImage ? 'Image' : 'PDF'}</span>
          </div>
        )}
      </a>
      <div className="p-3.5 flex-1 flex flex-col">
        <div className="text-[14px] font-semibold leading-tight">{doc.titre}</div>
        <div className="text-[11px] text-dim mt-0.5">
          {(estPrestataire(type)
            ? [
                doc.prestataire,
                doc.parc?.code,
                doc.date_document
                  ? `${type === 'contrat' ? 'depuis le' : 'le'} ${new Date(doc.date_document).toLocaleDateString('fr-FR')}`
                  : null,
              ]
            : [
                type === 'plan' ? doc.activite : doc.parc?.code,
                new Date(doc.cree_le).toLocaleDateString('fr-FR'),
                doc.taille ? `${(doc.taille / 1024 / 1024).toFixed(1)} Mo` : null,
              ]
          )
            .filter(Boolean)
            .join(' · ')}
        </div>
        {estPrestataire(type) && doc.prochaine_echeance && <BadgeEcheance date={doc.prochaine_echeance} contrat={type === 'contrat'} />}
        {estPrestataire(type) && peutEditer && (
          edition ? (
            <div className="mt-2 grid gap-1.5 rounded-lg border border-nikito-cyan/30 p-2">
              <label className="grid gap-0.5">
                <span className="text-[10px] text-dim uppercase tracking-wider">Parc</span>
                <select
                  value={modif.parc_id}
                  onChange={(e) => setModif((m) => ({ ...m, parc_id: e.target.value }))}
                  autoFocus
                  className="w-full min-w-0 bg-bg-deep border border-white/[0.08] rounded-lg px-2 py-1.5 text-[12px] text-text outline-none focus:border-nikito-cyan"
                >
                  <option value="">Tous les parcs</option>
                  {((parcs ?? []) as Array<{ id: string; code: string; nom: string }>).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.code} · {p.nom}
                    </option>
                  ))}
                </select>
              </label>
              <label className="grid gap-0.5">
                <span className="text-[10px] text-dim uppercase tracking-wider">{type === 'contrat' ? 'Domaine' : 'Catégorie'}</span>
                <input
                  value={modif.activite}
                  onChange={(e) => setModif((m) => ({ ...m, activite: e.target.value }))}
                  list={`categories-${doc.id}`}
                  className="w-full min-w-0 bg-bg-deep border border-white/[0.08] rounded-lg px-2 py-1.5 text-[12px] text-text outline-none focus:border-nikito-cyan"
                />
                <datalist id={`categories-${doc.id}`}>
                  {categories.map((c) => (
                    <option key={c} value={c} />
                  ))}
                </datalist>
              </label>
              <label className="grid gap-0.5">
                <span className="text-[10px] text-dim uppercase tracking-wider">Prestataire</span>
                <input
                  value={modif.prestataire}
                  onChange={(e) => setModif((m) => ({ ...m, prestataire: e.target.value }))}
                  className="w-full min-w-0 bg-bg-deep border border-white/[0.08] rounded-lg px-2 py-1.5 text-[12px] text-text outline-none focus:border-nikito-cyan"
                />
              </label>
              <label className="grid gap-0.5">
                <span className="text-[10px] text-dim uppercase tracking-wider">Titre</span>
                <input
                  value={modif.titre}
                  onChange={(e) => setModif((m) => ({ ...m, titre: e.target.value }))}
                  className="w-full min-w-0 bg-bg-deep border border-white/[0.08] rounded-lg px-2 py-1.5 text-[12px] text-text outline-none focus:border-nikito-cyan"
                />
              </label>
              <div className="grid grid-cols-2 gap-1.5">
                <label className="grid gap-0.5">
                  <span className="text-[10px] text-dim uppercase tracking-wider">{type === 'contrat' ? 'Début' : 'Intervention'}</span>
                  <input
                    type="date"
                    value={modif.date_document}
                    onChange={(e) => setModif((m) => ({ ...m, date_document: e.target.value }))}
                    className="w-full min-w-0 bg-bg-deep border border-white/[0.08] rounded-lg px-2 py-1.5 text-[12px] text-text outline-none focus:border-nikito-cyan"
                  />
                </label>
                <label className="grid gap-0.5">
                  <span className="text-[10px] text-dim uppercase tracking-wider">{type === 'contrat' ? 'Fin' : 'Prochaine visite'}</span>
                  <input
                    type="date"
                    value={modif.prochaine_echeance}
                    onChange={(e) => setModif((m) => ({ ...m, prochaine_echeance: e.target.value }))}
                    className="w-full min-w-0 bg-bg-deep border border-white/[0.08] rounded-lg px-2 py-1.5 text-[12px] text-text outline-none focus:border-nikito-cyan"
                  />
                </label>
              </div>
              <div className="flex justify-end gap-2 pt-0.5">
                <button onClick={() => setEdition(false)} className="text-dim text-[12px] px-2 min-h-[36px]">
                  Annuler
                </button>
                <button
                  onClick={enregistrerModif}
                  disabled={enregistrement}
                  className={cn('bg-nikito-cyan text-bg-app px-3 rounded-lg text-[12px] font-bold min-h-[36px]', enregistrement && 'opacity-50')}
                >
                  {enregistrement ? '…' : 'Enregistrer'}
                </button>
              </div>
            </div>
          ) : (
            <button onClick={ouvrirEdition} className="mt-1.5 self-start text-[11px] text-nikito-cyan underline-offset-2 hover:underline">
              ✏️ Modifier (parc, catégorie…)
            </button>
          )
        )}
        {doc.description && <div className="text-[12px] text-faint mt-1 line-clamp-2">{doc.description}</div>}
        {type === 'contrat' && <AnalyseContrat documentId={doc.id} analyse={analyseContratDe(doc)} />}
        <div className="mt-auto pt-3 flex items-center justify-between gap-2">
          <a
            href={lienOuvrir}
            onClick={ouvrirDecoupe}
            target="_blank"
            rel="noreferrer"
            className={cn(
              'bg-nikito-cyan/12 border border-nikito-cyan/45 text-nikito-cyan px-3 py-1.5 rounded-lg text-[12px] font-semibold min-h-[36px] flex items-center',
              (!lienOuvrir || chargement !== null) && 'opacity-40 pointer-events-none'
            )}
          >
            {chargement !== null ? `Chargement ${chargement} %` : 'Ouvrir'}
          </a>
          <button
            onClick={telecharger}
            disabled={telechargement || (!doc.parties && !url)}
            className={cn(
              'bg-bg-deep border border-white/[0.08] text-nikito-cyan px-3 py-1.5 rounded-lg text-[12px] font-semibold min-h-[36px]',
              (telechargement || (!doc.parties && !url)) && 'opacity-40'
            )}
          >
            {telechargement ? '…' : '⬇ Télécharger'}
          </button>
          {peutEditer &&
            (confirmer ? (
              <button onClick={retirer} className="text-red text-[12px] font-semibold min-h-[36px]">
                Confirmer le retrait
              </button>
            ) : (
              <button onClick={() => setConfirmer(true)} className="text-dim text-[12px] min-h-[36px]">
                Retirer
              </button>
            ))}
        </div>
      </div>
    </div>
  );
}

function FormulaireAjout({ type, onFini }: { type: TypeDocument; onFini: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { utilisateur } = useAuth();
  const { data: parcs } = useParcs();
  const { data: catalogue } = useCatalogueCommandes();
  const [titre, setTitre] = useState('');
  const [parcId, setParcId] = useState(estPrestataire(type) && utilisateur?.parc_ids?.length === 1 ? utilisateur.parc_ids[0] : '');
  const [activite, setActivite] = useState(type === 'plan' ? PLAN_GENERAL : '');
  const [prestataire, setPrestataire] = useState('');
  const [dateDocument, setDateDocument] = useState(() => new Date().toISOString().slice(0, 10));
  const [echeance, setEcheance] = useState('');
  const [description, setDescription] = useState('');
  const [fichiers, setFichiers] = useState<File[]>([]);
  const [progression, setProgression] = useState<number | null>(null);
  // Envoi de plusieurs rapports : fichier en cours (1-based) / total
  const [enCours, setEnCours] = useState<{ n: number; total: number } | null>(null);
  // Rapports prestataires : plusieurs fichiers d'un coup
  const multiple = type === 'prestataire' || type === 'attestation';
  const fichier = fichiers[0] ?? null;

  const suggestions = useMemo(() => {
    const noms = (catalogue?.activites ?? []).map((a) => a.nom);
    if (estPrestataire(type) || type === 'attestation') return DOMAINES_PRESTATAIRES;
    return type === 'plan' ? [PLAN_GENERAL, ...noms] : noms;
  }, [catalogue, type]);

  /** Envoie un fichier et crée le document ; renvoie l'id créé */
  const envoyerUn = async (f: File, plusieurs: boolean): Promise<string | undefined> => {
    // Rapports prestataires : domaine et prestataire facultatifs, l'analyse
    // automatique range le rapport dans une catégorie (existante ou créée)
    const nomFichier = f.name.replace(/\.[^.]+$/, '');
    const titreFinal = plusieurs
      ? titre.trim()
        ? `${titre.trim()} — ${nomFichier}`
        : nomFichier
      : titre.trim() ||
        (estPrestataire(type)
          ? [type === 'contrat' ? 'Contrat' : '', activite.trim(), prestataire.trim()].filter(Boolean).join(' — ') || nomFichier
          : type === 'attestation'
            ? nomFichier
            : '');
    if (!titreFinal) throw new Error('Donne un titre au document');
    if (type === 'manuel' && !activite.trim()) throw new Error('Indique l’activité du manuel');
    if (f.size > TAILLE_MAX) throw new Error(`${f.name} : fichier trop lourd (500 Mo maximum)`);
    const parc = (parcs as Array<{ id: string; code: string }> | undefined)?.find((p) => p.id === parcId);
    const nomPropre = f.name.normalize('NFD').replace(/[^\w.-]+/g, '_').slice(-80);
    const chemin = `${type}/${parc?.code ?? 'commun'}/${Date.now()}_${nomPropre}`;
    setProgression(0);
    const parties = await envoyerDocument(BUCKET, chemin, f, setProgression);
    const { data: cree, error } = await supabase.from('documents_techniques').insert({
      type,
      parc_id: parcId || null,
      activite: activite.trim() || null,
      titre: titreFinal,
      description: description.trim() || null,
      ...(estPrestataire(type)
        ? { prestataire: prestataire.trim(), date_document: dateDocument || null, prochaine_echeance: echeance || null }
        : {}),
      chemin,
      mime: f.type || null,
      taille: f.size,
      parties,
      cree_par_id: utilisateur?.id ?? null,
    }).select('id').single();
    if (error) throw error;
    return cree?.id as string | undefined;
  };

  /** Analyses automatiques lancées l'une après l'autre (sans bloquer l'écran) */
  const analyser = (ids: string[]) => {
    if (!ids.length) return;
    const fonction = type === 'prestataire' ? 'analyser-rapport-prestataire' : type === 'contrat' ? 'analyser-contrat' : null;
    if (!fonction) return;
    void (async () => {
      for (const id of ids) {
        await supabase.functions.invoke(fonction, { body: { document_id: id } }).catch(() => undefined);
        // Une fois l'analyse finie, le rapport est rangé dans sa catégorie
        qc.invalidateQueries({ queryKey: ['documents-techniques', type] });
        if (type === 'prestataire') qc.invalidateQueries({ queryKey: ['analyses-prestataires'] });
      }
    })();
  };

  const envoyer = useMutation({
    mutationFn: async () => {
      if (!fichiers.length) throw new Error(multiple ? 'Choisis un ou plusieurs fichiers (PDF ou image)' : 'Choisis un fichier (PDF ou image)');
      const plusieurs = fichiers.length > 1;
      const ids: string[] = [];
      const echecs: string[] = [];
      const restants: File[] = [];
      for (let k = 0; k < fichiers.length; k++) {
        setEnCours(plusieurs ? { n: k + 1, total: fichiers.length } : null);
        try {
          const id = await envoyerUn(fichiers[k], plusieurs);
          if (id) ids.push(id);
        } catch (e) {
          if (!plusieurs) throw e;
          echecs.push(`${fichiers[k].name} (${(e as Error).message})`);
          restants.push(fichiers[k]);
        }
      }
      // Rapport prestataire : analyse automatique (points conformes / non conformes, renouvellement)
      // Contrat : analyse automatique (à quoi il sert, durée, préavis, prix…)
      analyser(ids);
      // Seuls les fichiers non envoyés restent sélectionnés (pas de doublon au nouvel essai)
      if (restants.length) setFichiers(restants);
      return { ok: ids.length, echecs };
    },
    onSuccess: ({ ok, echecs }) => {
      if (echecs.length) toast.error(`Non envoyé${echecs.length > 1 ? 's' : ''} : ${echecs.join(' · ')} — clique à nouveau sur Enregistrer pour réessayer`);
      if (ok) {
        toast.success(
          type === 'prestataire'
            ? ok > 1
              ? `${ok} rapports ajoutés — analyses en cours (onglet « Analyses prestataires »)`
              : 'Rapport ajouté — analyse en cours (onglet « Analyses prestataires »)'
            : type === 'contrat'
              ? 'Contrat ajouté — analyse en cours'
              : 'Document ajouté'
        );
      }
      qc.invalidateQueries({ queryKey: ['documents-techniques', type] });
      if (!echecs.length) onFini();
    },
    onError: (e) => toast.error((e as Error).message),
    onSettled: () => {
      setProgression(null);
      setEnCours(null);
    },
  });

  return (
    <div className="bg-bg-card rounded-xl border border-nikito-cyan/30 p-4 mb-4 grid gap-2.5 max-w-[640px]">
      <div className="text-[14px] font-semibold">
        {type === 'plan'
          ? 'Nouveau plan'
          : type === 'manuel'
            ? 'Nouveau manuel'
            : type === 'contrat'
              ? 'Nouveau contrat'
              : type === 'attestation'
                ? 'Nouveau document important'
                : 'Nouveau rapport de prestataire'}
      </div>
      {estPrestataire(type) && (
        <div className="grid sm:grid-cols-2 gap-2.5">
          <input
            value={prestataire}
            onChange={(e) => setPrestataire(e.target.value)}
            placeholder={type === 'contrat' ? 'Prestataire (ex. Bataille & Renard)' : 'Prestataire (facultatif, lu sur le rapport)'}
            className={champ}
          />
          <label className="grid gap-1">
            <span className="text-[11px] text-dim">{type === 'contrat' ? 'Début du contrat' : 'Date d’intervention'}</span>
            <input type="date" value={dateDocument} onChange={(e) => setDateDocument(e.target.value)} className={champ} />
          </label>
        </div>
      )}
      <input
        value={titre}
        onChange={(e) => setTitre(e.target.value)}
        placeholder={
          type === 'prestataire'
            ? 'Titre (facultatif, ex. Vérification annuelle)'
            : type === 'contrat'
              ? 'Titre (facultatif, ex. Contrat de maintenance annuel)'
              : type === 'attestation'
                ? 'Titre (facultatif, ex. Attestation de conformité NF EN 1176)'
                : 'Titre (ex. Plan trampoline zone A)'
        }
        className={champ}
      />
      <div className="grid sm:grid-cols-2 gap-2.5">
        <select value={parcId} onChange={(e) => setParcId(e.target.value)} className={champ}>
          <option value="">{type === 'manuel' ? 'Tous les parcs (manuel commun)' : 'Tous les parcs'}</option>
          {((parcs ?? []) as Array<{ id: string; code: string; nom: string }>).map((p) => (
            <option key={p.id} value={p.id}>
              {p.code} · {p.nom}
            </option>
          ))}
        </select>
        <input
          value={activite}
          onChange={(e) => setActivite(e.target.value)}
          list={`activites-${type}`}
          placeholder={
            type === 'plan'
              ? 'Type de plan (ex. Trampoline)'
              : type === 'prestataire'
                ? 'Catégorie (automatique si vide)'
                : type === 'contrat' || type === 'attestation'
                  ? 'Domaine (ex. Extincteurs)'
                  : 'Activité (ex. Bowling)'
          }
          className={champ}
        />
        <datalist id={`activites-${type}`}>
          {suggestions.map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
      </div>
      {estPrestataire(type) && (
        <label className="grid gap-1 max-w-[280px]">
          <span className="text-[11px] text-dim">{type === 'contrat' ? 'Fin / renouvellement du contrat (facultatif)' : 'Prochaine visite (facultatif)'}</span>
          <input type="date" value={echeance} onChange={(e) => setEcheance(e.target.value)} className={champ} />
        </label>
      )}
      <textarea
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        rows={2}
        placeholder="Description (facultatif)"
        className={cn(champ, 'resize-none')}
      />
      <input
        type="file"
        accept={type === 'manuel' ? 'application/pdf,image/*,video/mp4' : 'application/pdf,image/*'}
        multiple={multiple}
        onChange={(e) => setFichiers(Array.from(e.target.files ?? []))}
        className="text-[13px] text-dim file:mr-3 file:rounded-lg file:border-0 file:bg-nikito-cyan/15 file:text-nikito-cyan file:px-3 file:py-2"
      />
      <div className="text-[11px] text-faint">
        {multiple ? 'Un ou plusieurs PDF / images (sélection multiple), jusqu’à 500 Mo chacun' : type === 'manuel' ? 'PDF, image ou vidéo MP4, jusqu’à 500 Mo' : 'PDF ou image, jusqu’à 500 Mo'}
        {fichiers.length === 1 && fichier ? ` · ${(fichier.size / 1024 / 1024).toFixed(1)} Mo sélectionnés` : ''}
        {fichiers.length > 1 ? ` · ${fichiers.length} fichiers sélectionnés (titre = nom du fichier)` : ''}
      </div>
      {progression !== null && (
        <div>
          <div className="h-2 rounded-full bg-bg-deep overflow-hidden">
            <div className="h-full bg-nikito-cyan transition-all" style={{ width: `${progression}%` }} />
          </div>
          <div className="text-[11px] text-dim mt-1">
            Envoi en cours{enCours ? ` · fichier ${enCours.n}/${enCours.total}` : ''}… {progression} % — garde la page ouverte
          </div>
        </div>
      )}
      <div className="flex gap-2 justify-end">
        <button onClick={onFini} className="text-dim text-[13px] px-3 min-h-[44px]">
          Annuler
        </button>
        <button
          onClick={() => envoyer.mutate()}
          disabled={envoyer.isPending}
          className={cn('bg-gradient-cta text-text px-5 rounded-[10px] text-[13px] font-bold min-h-[44px]', envoyer.isPending && 'opacity-40')}
        >
          {envoyer.isPending
            ? enCours
              ? `Envoi ${enCours.n}/${enCours.total}`
              : progression !== null
                ? `Envoi ${progression} %`
                : 'Envoi…'
            : fichiers.length > 1
              ? `Enregistrer les ${fichiers.length} rapports`
              : 'Enregistrer'}
        </button>
      </div>
    </div>
  );
}

export function PagePlans() {
  return <PageDocumentsTechniques type="plan" />;
}

export function PageManuels() {
  return <PageDocumentsTechniques type="manuel" />;
}

export function PageRapportsPrestataires() {
  return <PageDocumentsTechniques type="prestataire" />;
}

export function PageContrats() {
  return <PageDocumentsTechniques type="contrat" />;
}

export function PageAttestations() {
  return <PageDocumentsTechniques type="attestation" />;
}

/** Prochaine visite du prestataire (ou fin du contrat) : rouge si dépassée, orange sous 30 jours. */
function BadgeEcheance({ date, contrat = false }: { date: string; contrat?: boolean }) {
  const jours = Math.ceil((new Date(date).getTime() - Date.now()) / 86_400_000);
  const libelle = new Date(date).toLocaleDateString('fr-FR');
  return (
    <div
      className={cn(
        'mt-1.5 self-start text-[11px] px-2 py-0.5 rounded',
        jours < 0 ? 'bg-red/15 text-red' : jours <= 30 ? 'bg-amber/15 text-amber' : 'bg-green/15 text-green'
      )}
    >
      {contrat
        ? jours < 0
          ? `Contrat échu (${libelle})`
          : `Fin du contrat : ${libelle}`
        : jours < 0
          ? `Visite dépassée (${libelle})`
          : `Prochaine visite : ${libelle}`}
    </div>
  );
}
