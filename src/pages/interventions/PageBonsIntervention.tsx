import { useEffect, useMemo, useState } from 'react';
import { CorrectionIA } from '@/components/ui/CorrectionIA';
import { Navigate, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { cn, estCheminVideo } from '@/lib/utils';
import { dateParis } from '@/lib/dates';
import { envoyerFichier } from '@/lib/envoiGrosFichier';
import { nomDepuisChemin } from '@/lib/telecharger';
import { useAuth } from '@/hooks/useAuth';
import { useDraftPersistence, useAutoSaveDraft } from '@/hooks/useDraftPersistence';
import { ChoixTestActivite } from '@/components/tickets/ChoixTestActivite';
import { useFormationFilter } from '@/hooks/useFormation';
import { useParcs } from '@/hooks/queries/useReferentiel';
import { useCatalogueCommandes } from '@/hooks/queries/useCommandes';
import { useSignedUrls } from '@/hooks/useSignedUrl';
import { useToast } from '@/components/ui/ToastProvider';
import { Pill } from '@/components/ui/Pill';
import { ZoneSignature } from '@/components/ui/ZoneSignature';
import { BoutonTelecharger } from '@/components/ui/BoutonTelecharger';
import { ROLES_BONS, ROLES_BONS_LECTURE, voitTableauDeBord } from '@/lib/acces';
import { SectionUrgences } from './InterventionsUrgence';
import { BUCKET_BONS, exportBonPDF, formatDuree, type BonIntervention } from './exportBonPDF';
import { useFiltreParc } from '@/hooks/useParcCourant';
import { FiltreParcPills } from '@/components/ui/FiltreParcPills';

// Bons hors ticket, avec en tête les tickets en cours / en attente de pièce
// (les interventions clôturées sur ticket restent dans « Rapports de réparation »)
type Element = { type: 'bon'; date: string; bon: BonIntervention } | { type: 'encours'; date: string; ticket: TicketEnCours };
/** Code du parc d'une ligne (bon signé ou ticket en cours) */
const parcDe = (e: Element) => (e.type === 'bon' ? e.bon.parc?.code : e.ticket.equipements?.parc?.code) ?? null;
type Source = 'tous' | 'encours' | 'bon';

/** Ticket pas encore clôturé : intervention en cours, en pause ou en attente de pièce. */
interface TicketEnCours {
  id: string;
  numero_bt: string;
  titre: string;
  statut: string;
  attente_piece: boolean;
  attente_piece_detail: string | null;
  attente_piece_depuis: string | null;
  pause_motif: string | null;
  declare_le: string;
  equipements: { code: string | null; libelle: string | null; parc: { code: string; nom: string } | null; categorie: { activite: string | null } | null } | null;
  assigne: { prenom: string | null; nom: string | null } | null;
  interventions: { debut: string | null; fin: string | null; diagnostic: string | null }[] | null;
}

function useTicketsEnCours() {
  const { estFormation } = useFormationFilter();
  return useQuery({
    queryKey: ['bons-intervention', 'en-cours', estFormation],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('incidents')
        .select(
          `id, numero_bt, titre, statut, attente_piece, attente_piece_detail, attente_piece_depuis, pause_motif, declare_le,
          equipements(code, libelle, parc:parcs(code, nom), categorie:categories_equipement(activite)),
          assigne:utilisateurs!incidents_assigne_a_id_fkey(prenom, nom),
          interventions(debut, fin, diagnostic)`
        )
        .eq('est_formation', estFormation)
        .not('statut', 'in', '(resolu,ferme,annule)')
        .or('statut.in.(en_cours,en_pause),attente_piece.eq.true');
      if (error) throw error;
      return (data ?? []) as unknown as TicketEnCours[];
    },
  });
}

const debutTicket = (t: TicketEnCours) =>
  (t.interventions ?? []).filter((iv) => !iv.fin && iv.debut).map((iv) => iv.debut as string).sort().pop() ?? t.declare_le;

const PERIODES = [
  { code: '30', label: '30 jours', jours: 30 },
  { code: '90', label: '3 mois', jours: 90 },
  { code: '365', label: '1 an', jours: 365 },
  { code: 'tout', label: 'Tout', jours: 3650 },
];

const champ =
  'w-full bg-bg-deep border border-white/[0.08] rounded-[10px] p-3 text-text text-[13px] outline-none focus:border-nikito-cyan min-h-[44px]';

const TAILLE_MAX_MEDIA = 50 * 1024 * 1024;
const AUTRE = '__autre__';

function useBons(jours: number) {
  const { estFormation } = useFormationFilter();
  return useQuery({
    queryKey: ['bons-intervention', jours, estFormation],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('bons_intervention')
        .select('*, parc:parcs(code, nom)')
        .eq('actif', true)
        .eq('est_formation', estFormation)
        .gte('date_intervention', dateParis(Date.now() - jours * 86_400_000))
        .order('date_intervention', { ascending: false });
      if (error) throw error;
      return (data ?? []) as BonIntervention[];
    },
  });
}

/** Bons d'intervention : réparations réalisées hors ticket, remplies et signées sur place. */
export function PageBonsIntervention() {
  const { utilisateur } = useAuth();
  if (utilisateur && !ROLES_BONS_LECTURE.includes(utilisateur.role_code)) return <Navigate to="/" replace />;
  return <ContenuBons />;
}

function ContenuBons() {
  const [nouveau, setNouveau] = useState(false);
  // Bon commencé puis page quittée : on rouvre le formulaire avec la saisie conservée
  const { utilisateur } = useAuth();
  // Directeurs de parc et managers : consultation seule (pas de création)
  const peutCreer = !!utilisateur && ROLES_BONS.includes(utilisateur.role_code);
  const { hasDraft } = useDraftPersistence(utilisateur && peutCreer ? cleBrouillonBon(utilisateur.id) : null);
  useEffect(() => {
    if (hasDraft) setNouveau(true);
  }, [hasDraft]);
  const [periode, setPeriode] = useState('90');
  const [activite, setActivite] = useState<string | null>(null);
  const [recherche, setRecherche] = useState('');
  const [source, setSource] = useState<Source>('tous');
  const jours = PERIODES.find((p) => p.code === periode)?.jours ?? 90;
  const bonsQ = useBons(jours);
  const enCoursQ = useTicketsEnCours();
  const isLoading = bonsQ.isLoading || enCoursQ.isLoading;
  const isError = bonsQ.isError || enCoursQ.isError;
  const error = bonsQ.error ?? enCoursQ.error;

  // Parc : part du parc choisi en haut à gauche, modifiable ici (« Tous les parcs »)
  const [codeParc, setCodeParc] = useFiltreParc(null, 'code');
  const tousElements = useMemo<Element[]>(
    () =>
      [
        // Tickets pas encore clôturés en tête, quelle que soit la période
        ...(enCoursQ.data ?? [])
          .map((ticket) => ({ type: 'encours' as const, date: debutTicket(ticket), ticket }))
          .sort((a, b) => b.date.localeCompare(a.date)),
        ...(bonsQ.data ?? []).map((bon) => ({ type: 'bon' as const, date: bon.date_intervention, bon })),
      ],
    [bonsQ.data, enCoursQ.data]
  );
  const parcs = useMemo(() => {
    const m = new Map<string, number>();
    tousElements.forEach((e) => {
      const p = parcDe(e);
      if (p) m.set(p, (m.get(p) ?? 0) + 1);
    });
    return [...m.entries()].sort((x, y) => x[0].localeCompare(y[0]));
  }, [tousElements]);
  const elements = useMemo(() => tousElements.filter((e) => !codeParc || parcDe(e) === codeParc), [tousElements, codeParc]);
  const activiteDe = (e: Element) =>
    (e.type === 'bon' ? e.bon.activite : e.ticket.equipements?.categorie?.activite) || 'Autres';
  const texteDe = (e: Element) =>
    (e.type === 'bon'
      ? [e.bon.numero, e.bon.activite, e.bon.equipement, e.bon.probleme, e.bon.travaux, e.bon.technicien_nom, e.bon.responsable_nom, e.bon.parc?.code, e.bon.parc?.nom]
      : [
            e.ticket.numero_bt,
            e.ticket.titre,
            e.ticket.equipements?.code,
            e.ticket.equipements?.libelle,
            e.ticket.equipements?.categorie?.activite,
            e.ticket.equipements?.parc?.code,
            e.ticket.equipements?.parc?.nom,
            e.ticket.attente_piece_detail,
            e.ticket.assigne?.prenom,
            e.ticket.assigne?.nom,
          ]
    )
      .filter(Boolean)
      .join(' ')
      .toLowerCase();

  const deLaSource = useMemo(() => elements.filter((e) => source === 'tous' || e.type === source), [elements, source]);
  const activites = useMemo(() => {
    const m = new Map<string, number>();
    deLaSource.forEach((e) => m.set(activiteDe(e), (m.get(activiteDe(e)) ?? 0) + 1));
    return [...m.entries()].sort((a, b) => (a[0] === 'Autres' ? 1 : b[0] === 'Autres' ? -1 : a[0].localeCompare(b[0], 'fr')));
  }, [deLaSource]);
  const activiteActive = activite && activites.some(([a]) => a === activite) ? activite : null;

  const filtres = useMemo(() => {
    const q = recherche.trim().toLowerCase();
    return deLaSource.filter((e) => (!activiteActive || activiteDe(e) === activiteActive) && (!q || texteDe(e).includes(q)));
  }, [deLaSource, activiteActive, recherche]);
  const nb = (t: Element['type']) => elements.filter((e) => e.type === t).length;

  return (
    <div className="p-4 md:p-6 md:px-7">
      <div className="flex flex-col gap-3 sm:flex-row sm:justify-between sm:items-start mb-4">
        <div>
          <h1 className="text-xl md:text-[22px] font-semibold m-0">Bons d'intervention</h1>
          <p className="text-[13px] text-dim mt-1">
            Réparations hors ticket signées sur place, et tickets en cours ou en attente de pièce
          </p>
        </div>
        {!nouveau && peutCreer && (
          <button
            onClick={() => setNouveau(true)}
            className="bg-gradient-cta text-text px-5 py-2.5 rounded-[10px] text-[13px] font-bold min-h-[44px]"
          >
            + Nouveau bon
          </button>
        )}
      </div>

      {nouveau && peutCreer && <FormulaireBon onFini={() => setNouveau(false)} />}

      {/* Interventions d'urgence : Ryad uniquement (verrou aussi en base) */}
      {voitTableauDeBord(utilisateur) && <SectionUrgences />}

      <div className="flex flex-col gap-3 mb-4">
        <div className="flex gap-1.5 overflow-x-auto pb-1">
          {PERIODES.map((p) => (
            <Pill key={p.code} active={periode === p.code} onClick={() => setPeriode(p.code)}>
              {p.label}
            </Pill>
          ))}
        </div>
        <div className="flex gap-1.5 overflow-x-auto pb-1">
          {(
            [
              ['tous', 'Tous', elements.length],
              ['encours', 'En cours / attente de pièce', nb('encours')],
              ['bon', 'Bons signés', nb('bon')],
            ] as [Source, string, number][]
          ).map(([s, l, n]) => (
            <Pill key={s} active={source === s} onClick={() => setSource(s)}>
              {l} <span className="opacity-60">· {n}</span>
            </Pill>
          ))}
        </div>
        <FiltreParcPills parcs={parcs} actif={codeParc} total={tousElements.length} onChange={setCodeParc} />
        <input
          type="text"
          value={recherche}
          onChange={(e) => setRecherche(e.target.value)}
          placeholder="Rechercher (numéro, équipement, travaux, technicien…)"
          className="bg-bg-deep border border-white/[0.08] rounded-xl px-4 py-2.5 text-[13px] text-text placeholder:text-faint outline-none focus:border-nikito-cyan/50 min-h-[44px]"
        />
        {activites.length > 0 && (
          <div className="flex gap-1.5 overflow-x-auto pb-1">
            <Pill variant="cyan" active={!activiteActive} onClick={() => setActivite(null)}>
              Toutes <span className="opacity-60">· {deLaSource.length}</span>
            </Pill>
            {activites.map(([a, n]) => (
              <Pill key={a} variant="cyan" active={activiteActive === a} onClick={() => setActivite(a)}>
                {a} <span className="opacity-60">· {n}</span>
              </Pill>
            ))}
          </div>
        )}
      </div>

      {isLoading ? (
        <div className="space-y-2.5">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="bg-bg-card rounded-xl h-20 animate-pulse" />
          ))}
        </div>
      ) : isError ? (
        <div className="text-red text-[13px] bg-red/10 rounded-lg p-3">Erreur : {(error as Error).message}</div>
      ) : filtres.length === 0 ? (
        <div className="text-center py-16 text-dim text-sm">
          Aucune intervention sur cette période{codeParc ? ` pour ${codeParc}` : ''}.
          {codeParc && (
            <button onClick={() => setCodeParc(null)} className="block mx-auto mt-3 text-nikito-cyan text-[13px] underline">
              Voir tous les parcs
            </button>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-2.5">
          {filtres.map((e) =>
            e.type === 'bon' ? (
              <CarteBon key={`b:${e.bon.id}`} bon={e.bon} />
            ) : (
              <CarteEnCours key={`c:${e.ticket.id}`} ticket={e.ticket} />
            )
          )}
        </div>
      )}
    </div>
  );
}

function CarteEnCours({ ticket: t }: { ticket: TicketEnCours }) {
  const navigate = useNavigate();
  const ivOuverte = (t.interventions ?? []).filter((iv) => !iv.fin).sort((a, b) => (b.debut ?? '').localeCompare(a.debut ?? ''))[0];
  const etat = t.attente_piece
    ? { label: 'En attente de pièce', classe: 'bg-amber/15 text-amber' }
    : t.statut === 'en_pause'
      ? { label: 'En pause', classe: 'bg-white/[0.06] text-dim' }
      : { label: 'En cours', classe: 'bg-nikito-cyan/15 text-nikito-cyan' };
  const equipement = [t.equipements?.code, t.equipements?.libelle].filter(Boolean).join(' · ');
  const depuis = t.attente_piece ? t.attente_piece_depuis : ivOuverte?.debut;
  const technicien = [t.assigne?.prenom, t.assigne?.nom].filter(Boolean).join(' ');
  return (
    <button
      onClick={() => navigate(`/gmao/operations/${t.numero_bt}`)}
      className="w-full text-left bg-bg-card rounded-xl border border-amber/20 p-3.5 px-4 flex gap-3 items-start"
    >
      <div className="flex-1 min-w-0">
        <div className="text-[14px] font-semibold truncate">
          {t.numero_bt} · {t.titre}
        </div>
        <div className="text-[12px] text-dim mt-0.5">
          {[t.equipements?.parc?.code, equipement, technicien ? `par ${technicien}` : null].filter(Boolean).join(' · ')}
        </div>
        {t.attente_piece && t.attente_piece_detail && <div className="text-[12px] text-amber mt-1">Pièce : {t.attente_piece_detail}</div>}
        {!t.attente_piece && t.statut === 'en_pause' && t.pause_motif && <div className="text-[12px] text-dim mt-1">{t.pause_motif}</div>}
        {ivOuverte?.diagnostic && <div className="text-[12px] text-faint mt-1 line-clamp-2">{ivOuverte.diagnostic}</div>}
      </div>
      <div className="flex flex-col items-end gap-1 flex-shrink-0">
        <span className={cn('text-[10px] px-2 py-0.5 rounded', etat.classe)}>{etat.label}</span>
        {depuis && <span className="text-[11px] text-dim">depuis le {new Date(depuis).toLocaleDateString('fr-FR')}</span>}
      </div>
    </button>
  );
}

function CarteBon({ bon: b }: { bon: BonIntervention }) {
  const toast = useToast();
  const qc = useQueryClient();
  const { utilisateur } = useAuth();
  const [ouvert, setOuvert] = useState(false);
  const [pdf, setPdf] = useState(false);
  const [envoi, setEnvoi] = useState(false);
  // Envoi au parc : chef d'équipe, direction, admin IT, ou l'auteur du bon
  const peutEnvoyer =
    !!b.parc_id &&
    (['chef_maintenance', 'direction', 'admin_it'].includes(utilisateur?.role_code ?? '') || (b as { cree_par_id?: string | null }).cree_par_id === utilisateur?.id);
  const envoyer = async () => {
    if (!window.confirm(`Envoyer le bon ${b.numero ?? ''} par mail au parc ${b.parc?.nom ?? ''} (directeurs, managers, chef d’équipe, direction) ?`)) return;
    setEnvoi(true);
    try {
      const fichier = await exportBonPDF(b, { telecharger: false });
      if (await envoyerBonAuParc(b, fichier, toast)) qc.invalidateQueries({ queryKey: ['bons-intervention'] });
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setEnvoi(false);
    }
  };
  const { data: urls } = useSignedUrls(ouvert ? b.medias : [], BUCKET_BONS);

  const telechargerPdf = async () => {
    setPdf(true);
    try {
      await exportBonPDF(b);
    } catch (e) {
      toast.error(`PDF impossible : ${(e as Error).message}`);
    } finally {
      setPdf(false);
    }
  };

  return (
    <div className="bg-bg-card rounded-xl border border-white/[0.06]">
      <button onClick={() => setOuvert((o) => !o)} className="w-full text-left p-3.5 px-4 flex gap-3 items-start">
        <div className="flex-1 min-w-0">
          <div className="text-[14px] font-semibold truncate">
            {b.est_urgence && <span className="text-[11px] font-bold px-1.5 py-0.5 rounded-md bg-red/15 text-red mr-1.5 align-middle">🚨 Urgence</span>}
            {[b.activite, b.equipement].filter(Boolean).join(' · ') || 'Réparation'}
          </div>
          <div className="text-[12px] text-dim mt-0.5">
            <span className="font-mono">{b.numero}</span>
            {b.parc?.code ? ` · ${b.parc.code}` : ''} ·{' '}
            {new Date(b.date_intervention).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: '2-digit' })} ·{' '}
            {b.technicien_nom}
          </div>
        </div>
        <div className="flex flex-col items-end gap-1 flex-shrink-0">
          {b.medias.length > 0 && <span className="text-[11px] text-dim">📎 {b.medias.length}</span>}
          <span className="text-dim text-[12px]">{ouvert ? '▲' : '▼'}</span>
        </div>
      </button>

      {ouvert && (
        <div className="px-4 pb-4 border-t border-white/[0.06] pt-3 grid gap-3 text-[13px]">
          {b.probleme && (
            <div>
              <div className="text-[11px] text-dim uppercase tracking-wider mb-1">Problème constaté</div>
              <div className="whitespace-pre-line">{b.probleme}</div>
            </div>
          )}
          <div>
            <div className="text-[11px] text-dim uppercase tracking-wider mb-1">Travaux réalisés</div>
            <div className="whitespace-pre-line">{b.travaux}</div>
          </div>
          {b.pieces && (
            <div>
              <div className="text-[11px] text-dim uppercase tracking-wider mb-1">Pièces utilisées</div>
              <div className="whitespace-pre-line">{b.pieces}</div>
            </div>
          )}
          {b.est_urgence && (
            <div className="text-[12px] text-red">
              Panne : {b.heure_panne ? new Date(b.heure_panne).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : '—'} · début :{' '}
              {new Date(b.date_intervention).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })} · fin :{' '}
              {b.fin_intervention ? new Date(b.fin_intervention).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : '—'}
            </div>
          )}
          <div className="text-[12px] text-dim">
            Durée : {formatDuree(b.duree_minutes)} · Technicien : {b.technicien_nom} · Responsable : {b.responsable_nom}
            {b.test_activite != null && ` · Test de l’activité : ${b.test_activite ? 'oui' : 'non'}`}
          </div>
          {b.medias.length > 0 && (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {b.medias.map((m) => {
                const url = urls?.[m];
                return (
                  <div key={m} className="relative">
                    {!url ? (
                      <div className="w-full aspect-[4/3] rounded-lg bg-bg-deep animate-pulse" />
                    ) : estCheminVideo(m) ? (
                      <video src={url} controls playsInline preload="metadata" className="w-full aspect-[4/3] rounded-lg bg-black" />
                    ) : (
                      <a href={url} target="_blank" rel="noreferrer">
                        <img src={url} alt="" loading="lazy" className="w-full aspect-[4/3] object-cover rounded-lg bg-bg-deep" />
                      </a>
                    )}
                    <BoutonTelecharger url={url} nom={nomDepuisChemin(m, b.numero ?? 'bon')} compact className="absolute top-1.5 right-1.5" />
                  </div>
                );
              })}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={telechargerPdf}
              disabled={pdf}
              className="bg-nikito-cyan/15 text-nikito-cyan border border-nikito-cyan/40 px-4 rounded-[10px] text-[13px] font-semibold min-h-[44px]"
            >
              {pdf ? 'PDF…' : '⬇ Télécharger le bon (PDF)'}
            </button>
            {peutEnvoyer && (
              <button
                onClick={envoyer}
                disabled={envoi}
                className="bg-gradient-cta text-text px-4 rounded-[10px] text-[13px] font-bold min-h-[44px] disabled:opacity-50"
              >
                {envoi ? 'Envoi…' : b.envoye_le ? '✉️ Renvoyer au parc' : '✉️ Envoyer au parc'}
              </button>
            )}
            {b.envoye_le && (
              <span className="text-[12px] text-dim">
                Envoyé le {new Date(b.envoye_le).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

const cleBrouillonBon = (utilisateurId: string) => `bon-intervention:${utilisateurId}`;

type BrouillonBon = {
  parcId: string;
  activite: string;
  activiteLibre: boolean;
  equipement: string;
  date: string;
  duree: string;
  probleme: string;
  travaux: string;
  pieces: string;
  technicien: string;
  responsable: string;
  testActivite?: boolean | null;
  urgence?: boolean;
  heurePanne?: string;
  fin?: string;
};

/** Mail du bon au parc (directeurs, managers, chef d'équipe, direction) avec le PDF ; true si envoyé */
async function envoyerBonAuParc(bon: BonIntervention, pdf: Blob, toast: ReturnType<typeof useToast>): Promise<boolean> {
  const base64 = await new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.onerror = () => reject(r.error);
    r.readAsDataURL(pdf);
  });
  const { data, error } = await supabase.functions.invoke('envoyer-bon-intervention', {
    body: {
      bon_id: bon.id,
      pdf_base64: base64,
      ...(bon.est_urgence
        ? { urgence: { heure_appel: bon.heure_panne ?? null, debut_intervention: bon.date_intervention, fin_intervention: bon.fin_intervention ?? null } }
        : {}),
    },
  });
  if (error || data?.success === false) {
    toast.error(`Bon ${bon.numero ?? ''} : mail au parc non envoyé — ${data?.error ?? error?.message ?? ''}`);
    return false;
  }
  toast.success(`Bon ${bon.numero ?? ''} envoyé au parc (${data?.envoye ?? 0} destinataire${(data?.envoye ?? 0) > 1 ? 's' : ''})`);
  return true;
}

function maintenantLocal(): string {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
}

function FormulaireBon({ onFini }: { onFini: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { utilisateur } = useAuth();
  const { estFormation } = useFormationFilter();
  const { data: parcs } = useParcs();
  const { data: catalogue } = useCatalogueCommandes();
  // Saisie conservée si on quitte la page sans le vouloir (photos et signatures à refaire)
  const brouillon = useDraftPersistence<BrouillonBon>(utilisateur ? cleBrouillonBon(utilisateur.id) : null);
  const [repris] = useState(() => brouillon.restore());

  const [parcId, setParcId] = useState(repris?.parcId ?? (utilisateur?.parc_ids?.length === 1 ? utilisateur.parc_ids[0] : ''));
  const [activite, setActivite] = useState(repris?.activite ?? '');
  const [activiteLibre, setActiviteLibre] = useState(repris?.activiteLibre ?? false);
  const { data: activitesEquipements } = useQuery({
    queryKey: ['activites-equipements'],
    queryFn: async () => {
      const { data } = await supabase.from('categories_equipement').select('activite').not('activite', 'is', null);
      return (data ?? []).map((c: { activite: string | null }) => c.activite ?? '').filter(Boolean);
    },
    staleTime: 10 * 60_000,
  });
  // Activités du catalogue + celles des équipements, sans doublon
  const listeActivites = useMemo(
    () =>
      [...new Set([...(catalogue?.activites ?? []).map((a) => a.nom), ...(activitesEquipements ?? [])].map((a) => a.trim()).filter(Boolean))].sort(
        (a, b) => a.localeCompare(b, 'fr')
      ),
    [catalogue, activitesEquipements]
  );
  const [equipement, setEquipement] = useState(repris?.equipement ?? '');
  const [date, setDate] = useState(repris?.date ?? maintenantLocal);
  const [duree, setDuree] = useState(repris?.duree ?? '');
  // Bon d'urgence (Ryad uniquement) : heure de la panne et fin d'intervention, durée calculée
  const peutUrgence = voitTableauDeBord(utilisateur);
  const [urgence, setUrgence] = useState(peutUrgence && !!repris?.urgence);
  const [heurePanne, setHeurePanne] = useState(repris?.heurePanne ?? '');
  const [fin, setFin] = useState(repris?.fin ?? '');
  const [probleme, setProbleme] = useState(repris?.probleme ?? '');
  const [travaux, setTravaux] = useState(repris?.travaux ?? '');
  const [pieces, setPieces] = useState(repris?.pieces ?? '');
  const [medias, setMedias] = useState<File[]>([]);
  const [technicien, setTechnicien] = useState(repris?.technicien ?? (utilisateur ? `${utilisateur.prenom} ${utilisateur.nom}`.trim() : ''));
  const [signatureTech, setSignatureTech] = useState<Blob | null>(null);
  const [responsable, setResponsable] = useState(repris?.responsable ?? '');
  const [testActivite, setTestActivite] = useState<boolean | null>(repris?.testActivite ?? null);
  const [signatureResp, setSignatureResp] = useState<Blob | null>(null);
  const [progression, setProgression] = useState<string | null>(null);

  const valeursBrouillon = useMemo<BrouillonBon>(
    () => ({ parcId, activite, activiteLibre, equipement, date, duree, probleme, travaux, pieces, technicien, responsable, testActivite, urgence, heurePanne, fin }),
    [parcId, activite, activiteLibre, equipement, date, duree, probleme, travaux, pieces, technicien, responsable, testActivite, urgence, heurePanne, fin]
  );
  const commence = [activite, equipement, duree, probleme, travaux, pieces, responsable].some((v) => v.trim() !== '');
  useAutoSaveDraft(brouillon.save, valeursBrouillon, commence);

  const annuler = () => {
    if (commence && !window.confirm('Abandonner ce bon ? La saisie sera effacée.')) return;
    brouillon.clear();
    onFini();
  };

  const apercus = useMemo(() => medias.map((f) => URL.createObjectURL(f)), [medias]);
  useEffect(() => () => apercus.forEach((u) => URL.revokeObjectURL(u)), [apercus]);

  const ajouterMedias = (liste: FileList | null) => {
    const fichiers = [...(liste ?? [])];
    const tropLourds = fichiers.filter((f) => f.size > TAILLE_MAX_MEDIA);
    if (tropLourds.length) toast.error(`${tropLourds.length} fichier(s) de plus de 50 Mo ignoré(s)`);
    setMedias((m) => [...m, ...fichiers.filter((f) => f.size <= TAILLE_MAX_MEDIA)]);
  };

  const enregistrer = useMutation({
    mutationFn: async () => {
      if (!travaux.trim()) throw new Error('Décris les travaux réalisés');
      if (urgence) {
        if (!parcId) throw new Error('Choisis le parc : le bon d’urgence est envoyé au parc');
        if (!fin) throw new Error('Indique la fin de l’intervention');
        if (new Date(fin) < new Date(date)) throw new Error('La fin doit être après le début de l’intervention');
      }
      if (testActivite === null) throw new Error('Indique si le test de l’activité a été fait (oui ou non)');
      if (!technicien.trim() || !signatureTech) throw new Error('Nom et signature du technicien obligatoires');
      if (!responsable.trim() || !signatureResp) throw new Error('Nom et signature du responsable obligatoires');

      const dossier = `${new Date().getFullYear()}/${crypto.randomUUID()}`;
      const nomPropre = (n: string) => n.normalize('NFD').replace(/[^\w.-]+/g, '_').slice(-60);
      const chemins: string[] = [];
      for (let i = 0; i < medias.length; i++) {
        const f = medias[i];
        let nom = nomPropre(f.name || (f.type.startsWith('video/') ? 'video' : 'photo.jpg'));
        // Extension vidéo garantie (lecture et affichage en vidéo ensuite)
        if (f.type.startsWith('video/') && !estCheminVideo(nom)) nom += f.type.includes('quicktime') ? '.mov' : f.type.includes('webm') ? '.webm' : '.mp4';
        const chemin = `${dossier}/${i + 1}_${nom}`;
        await envoyerFichier(BUCKET_BONS, chemin, f, (p) => setProgression(`Envoi ${i + 1}/${medias.length} · ${p} %`));
        chemins.push(chemin);
      }
      setProgression('Signatures…');
      const sigTech = `${dossier}/signature_technicien.png`;
      const sigResp = `${dossier}/signature_responsable.png`;
      for (const [chemin, blob] of [
        [sigTech, signatureTech],
        [sigResp, signatureResp],
      ] as const) {
        const { error } = await supabase.storage.from(BUCKET_BONS).upload(chemin, blob, { contentType: 'image/png' });
        if (error) throw error;
      }

      setProgression('Enregistrement…');
      const { data, error } = await supabase
        .from('bons_intervention')
        .insert({
          parc_id: parcId || null,
          activite: activite.trim() || null,
          equipement: equipement.trim() || null,
          date_intervention: new Date(date).toISOString(),
          duree_minutes:
            urgence && fin
              ? Math.max(0, Math.round((new Date(fin).getTime() - new Date(date).getTime()) / 60000))
              : duree
                ? Math.max(0, Math.round(Number(duree)))
                : null,
          est_urgence: urgence,
          heure_panne: urgence && heurePanne ? new Date(heurePanne).toISOString() : null,
          fin_intervention: urgence && fin ? new Date(fin).toISOString() : null,
          probleme: probleme.trim() || null,
          travaux: travaux.trim(),
          test_activite: testActivite,
          pieces: pieces.trim() || null,
          medias: chemins,
          technicien_nom: technicien.trim(),
          signature_technicien: sigTech,
          responsable_nom: responsable.trim(),
          signature_responsable: sigResp,
          est_formation: estFormation,
          cree_par_id: utilisateur?.id ?? null,
        })
        .select('*, parc:parcs(code, nom)')
        .single();
      if (error) throw error;
      return data as BonIntervention;
    },
    onSuccess: async (bon) => {
      brouillon.clear();
      toast.success(`Bon ${bon.numero ?? ''} enregistré`);
      qc.invalidateQueries({ queryKey: ['bons-intervention'] });
      onFini();
      try {
        const pdf = await exportBonPDF(bon);
        // Bon normal ou d'urgence : envoyé automatiquement au parc avec le PDF dès la validation
        // (pas en mode formation, ni sans parc)
        if (bon.parc_id && !estFormation) {
          if (await envoyerBonAuParc(bon, pdf, toast)) qc.invalidateQueries({ queryKey: ['bons-intervention'] });
        }
      } catch {
        // le PDF reste téléchargeable depuis la liste
      }
    },
    onError: (e) => toast.error((e as Error).message),
    onSettled: () => setProgression(null),
  });

  return (
    <div className="bg-bg-card rounded-xl border border-nikito-cyan/30 p-4 mb-5 grid gap-3 max-w-[720px]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-[15px] font-semibold">{urgence ? '🚨 Bon d’intervention d’urgence' : 'Nouveau bon d\'intervention'}</div>
        {peutUrgence && (
          <label
            className={cn(
              'flex items-center gap-2 rounded-[10px] border px-3 min-h-[40px] text-[13px] cursor-pointer',
              urgence ? 'border-red/50 bg-red/15 text-red font-semibold' : 'border-white/[0.08] text-dim'
            )}
          >
            <input type="checkbox" checked={urgence} onChange={(e) => setUrgence(e.target.checked)} className="accent-red w-4 h-4" />
            🚨 Intervention d’urgence
          </label>
        )}
      </div>
      {urgence && (
        <div className="text-[12px] text-dim -mt-1">
          Même bon qu’un bon normal, marqué urgence, avec l’heure de la panne et la fin d’intervention (durée calculée).
        </div>
      )}
      {repris && (
        <div className="text-[12px] text-amber bg-amber/10 rounded-lg p-2.5">
          Bon repris là où tu l’avais laissé. Les photos et les signatures sont à refaire.
        </div>
      )}

      <div className="grid sm:grid-cols-2 gap-2.5">
        <select value={parcId} onChange={(e) => setParcId(e.target.value)} className={champ}>
          <option value="">Parc…</option>
          {((parcs ?? []) as Array<{ id: string; code: string; nom: string }>).map((p) => (
            <option key={p.id} value={p.id}>
              {p.code} · {p.nom}
            </option>
          ))}
        </select>
        {/* Liste déroulante (les suggestions libres ne s'affichent pas sur toutes les tablettes) */}
        {activiteLibre ? (
          <div className="flex gap-2">
            <input value={activite} onChange={(e) => setActivite(e.target.value)} placeholder="Activité" autoFocus className={champ} />
            <button type="button" onClick={() => (setActiviteLibre(false), setActivite(''))} className="text-dim text-[12px] px-2 min-h-[44px]">
              Liste
            </button>
          </div>
        ) : (
          <select
            value={activite}
            onChange={(e) => (e.target.value === AUTRE ? (setActiviteLibre(true), setActivite('')) : setActivite(e.target.value))}
            className={champ}
          >
            <option value="">Activité…</option>
            {listeActivites.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
            <option value={AUTRE}>Autre (saisir)…</option>
          </select>
        )}
        <input value={equipement} onChange={(e) => setEquipement(e.target.value)} placeholder="Équipement / pièce concernée" className={champ} />
        {urgence ? (
          <div className="grid sm:grid-cols-3 gap-2.5 sm:col-span-2">
            <label className="grid gap-1">
              <span className="text-[11px] text-red">Heure de la panne / de l’appel</span>
              <input type="datetime-local" value={heurePanne} onChange={(e) => setHeurePanne(e.target.value)} className={champ} />
            </label>
            <label className="grid gap-1">
              <span className="text-[11px] text-red">Début d’intervention</span>
              <input type="datetime-local" value={date} onChange={(e) => setDate(e.target.value)} className={champ} />
            </label>
            <label className="grid gap-1">
              <span className="text-[11px] text-red flex justify-between">
                Fin d’intervention
                <button type="button" onClick={() => setFin(maintenantLocal())} className="text-nikito-cyan font-semibold">
                  maintenant
                </button>
              </span>
              <input type="datetime-local" value={fin} onChange={(e) => setFin(e.target.value)} className={champ} />
            </label>
          </div>
        ) : (
          <div className="grid grid-cols-[1fr_110px] gap-2.5">
            <input type="datetime-local" value={date} onChange={(e) => setDate(e.target.value)} className={champ} aria-label="Date de l'intervention" />
            <input
              type="number"
              inputMode="numeric"
              min={0}
              value={duree}
              onChange={(e) => setDuree(e.target.value)}
              placeholder="Durée (min)"
              className={champ}
            />
          </div>
        )}
      </div>

      <div>
        <textarea value={probleme} onChange={(e) => setProbleme(e.target.value)} rows={2} placeholder="Problème constaté" className={cn(champ, 'resize-none')} />
        <CorrectionIA valeur={probleme} onChange={setProbleme} />
      </div>
      <div>
        <textarea
          value={travaux}
          onChange={(e) => setTravaux(e.target.value)}
          rows={4}
          placeholder="Travaux réalisés (obligatoire)"
          className={cn(champ, 'resize-none')}
        />
        <CorrectionIA valeur={travaux} onChange={setTravaux} />
      </div>
      <textarea value={pieces} onChange={(e) => setPieces(e.target.value)} rows={2} placeholder="Pièces utilisées (facultatif)" className={cn(champ, 'resize-none')} />

      {/* Photos et vidéos (facultatif) */}
      <div className="grid gap-2">
        <div className="text-[12px] text-dim">Photos / vidéos (facultatif)</div>
        <div className="flex flex-wrap gap-2">
          <label className="bg-bg-deep border border-nikito-cyan/40 text-nikito-cyan px-4 rounded-[10px] text-[13px] font-semibold min-h-[44px] flex items-center cursor-pointer">
            📷 Photo
            <input type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => (ajouterMedias(e.target.files), (e.target.value = ''))} />
          </label>
          <label className="bg-bg-deep border border-nikito-cyan/40 text-nikito-cyan px-4 rounded-[10px] text-[13px] font-semibold min-h-[44px] flex items-center cursor-pointer">
            🎥 Vidéo
            <input type="file" accept="video/*" capture="environment" className="hidden" onChange={(e) => (ajouterMedias(e.target.files), (e.target.value = ''))} />
          </label>
          <label className="bg-bg-deep border border-white/[0.08] text-dim px-4 rounded-[10px] text-[13px] min-h-[44px] flex items-center cursor-pointer">
            🖼️ Galerie
            <input type="file" accept="image/*,video/*" multiple className="hidden" onChange={(e) => (ajouterMedias(e.target.files), (e.target.value = ''))} />
          </label>
        </div>
        {medias.length > 0 && (
          <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
            {medias.map((f, i) => (
              <div key={apercus[i]} className="relative">
                {f.type.startsWith('video/') ? (
                  <video src={apercus[i]} muted playsInline className="w-full aspect-square object-cover rounded-lg bg-black" />
                ) : (
                  <img src={apercus[i]} alt="" className="w-full aspect-square object-cover rounded-lg bg-bg-deep" />
                )}
                <button
                  type="button"
                  onClick={() => setMedias((m) => m.filter((_, j) => j !== i))}
                  className="absolute top-1 right-1 w-7 h-7 rounded-full bg-black/60 text-white text-[14px]"
                  aria-label="Retirer"
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <ChoixTestActivite valeur={testActivite} onChange={setTestActivite} />

      {/* Signatures */}
      <div className="grid sm:grid-cols-2 gap-4">
        <div className="grid gap-2">
          <input value={technicien} onChange={(e) => setTechnicien(e.target.value)} placeholder="Nom du technicien" className={champ} />
          <ZoneSignature libelle="Signature du technicien" onChange={setSignatureTech} />
        </div>
        <div className="grid gap-2">
          <input value={responsable} onChange={(e) => setResponsable(e.target.value)} placeholder="Nom du responsable" className={champ} />
          <ZoneSignature libelle="Signature du responsable" onChange={setSignatureResp} />
        </div>
      </div>

      {progression && <div className="text-[12px] text-dim">{progression} — garde la page ouverte</div>}
      <div className="flex gap-2 justify-end">
        <button onClick={annuler} disabled={enregistrer.isPending} className="text-dim text-[13px] px-3 min-h-[44px]">
          Annuler
        </button>
        <button
          onClick={() => enregistrer.mutate()}
          disabled={enregistrer.isPending}
          className={cn('bg-gradient-cta text-text px-5 rounded-[10px] text-[13px] font-bold min-h-[44px]', enregistrer.isPending && 'opacity-40')}
        >
          {enregistrer.isPending ? 'Enregistrement…' : estFormation ? 'Enregistrer et signer' : 'Valider et envoyer au parc'}
        </button>
      </div>
    </div>
  );
}
