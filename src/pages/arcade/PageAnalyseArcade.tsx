import { useMemo, useState, type ReactNode } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/hooks/useAuth';
import { voitAnalyseArcade, voitAnalyseKarting, voitAnalyseMaintenance } from '@/lib/acces';
import { CarteFiche, type FicheReparation } from '@/pages/catalogue/PageCatalogueReparation';
import { cn } from '@/lib/utils';
import {
  TYPES_PANNE,
  actionUtile,
  calculerStats,
  formatDelai,
  formatFrequence,
  nomMachine,
  typePanne,
  type StatMachine,
  type TicketArcadeResolu,
} from '@/lib/arcadeAnalyse';

/**
 * Analyses des pannes à partir des tickets résolus : statistiques (machines qui
 * tombent le plus en panne, fréquence…) et process de réparation (ce qui a marché
 * sur le terrain + fiches de réparation écrites par l'IA, mises à jour au fil des
 * nouveaux tickets).
 * - Arcade : Ryad, comptes Stats, direction, techniciens arcade, consultation arcade.
 * - Maintenance Nikito (hors arcade et karting) : Ryad, comptes Stats, direction, techniciens Nikito.
 * - Karting : Ryad, comptes Stats, direction, technicien karting.
 * Tout est regroupé sur une seule page (/gmao/analyses) avec un onglet par domaine :
 * chacun ne voit que les onglets auxquels il a droit.
 */
interface ConfigAnalyse {
  titre: string;
  sousTitre: string;
  rpc: 'arcade_tickets_resolus' | 'maintenance_tickets_resolus' | 'karting_tickets_resolus';
  /** Regroupement des pannes : type de panne (arcade) ou activité (maintenance) */
  groupe: (t: TicketArcadeResolu) => string;
  libelleGroupe: (cle: string) => { label: string; icone: string };
  titreGroupes: string;
  titreSolutions: string;
  etapes: { titre: string; detail: string }[] | null;
  fiches: 'arcade' | 'maintenance' | 'karting';
}

type Domaine = 'maintenance' | 'arcade' | 'karting';

const DOMAINES: { cle: Domaine; label: string; voit: typeof voitAnalyseArcade }[] = [
  { cle: 'maintenance', label: '🔧 Maintenance', voit: voitAnalyseMaintenance },
  { cle: 'arcade', label: '🕹️ Arcade', voit: voitAnalyseArcade },
  { cle: 'karting', label: '🏎️ Karting', voit: voitAnalyseKarting },
];

/** Page unique « Analyse des pannes » : un onglet par domaine autorisé */
export function PageAnalyses() {
  const { utilisateur } = useAuth();
  const [params, setParams] = useSearchParams();
  const domaines = DOMAINES.filter((d) => !utilisateur || d.voit(utilisateur));
  if (domaines.length === 0) return <Navigate to="/gmao/operations" replace />;
  const demande = params.get('type');
  const actif = domaines.find((d) => d.cle === demande) ?? domaines[0];
  const config = actif.cle === 'arcade' ? CONFIG_ARCADE : actif.cle === 'karting' ? CONFIG_KARTING : CONFIG_MAINTENANCE;
  return (
    <div>
      {domaines.length > 1 && (
        <div className="flex gap-2 px-4 md:px-6 pt-4 md:pt-6 -mb-2 overflow-x-auto">
          {domaines.map((d) => (
            <button
              key={d.cle}
              onClick={() => setParams({ type: d.cle }, { replace: true })}
              className={cn(
                'shrink-0 min-h-[40px] px-4 rounded-full text-[14px] border',
                d.cle === actif.cle ? 'bg-nikito-cyan/15 border-nikito-cyan text-nikito-cyan' : 'border-white/[0.08] text-dim'
              )}
            >
              {d.label}
            </button>
          ))}
        </div>
      )}
      <ContenuAnalyse key={actif.cle} config={config} />
    </div>
  );
}

/** Contenu de l'analyse arcade (réutilisé dans la page « Arcade consultation ») */
export function ContenuAnalyseArcade() {
  return <ContenuAnalyse config={CONFIG_ARCADE} />;
}

type Onglet = 'stats' | 'process';

const dateCourte = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: '2-digit' }) : '—';
const nomMois = (m: string) => new Date(`${m}-01T12:00:00`).toLocaleDateString('fr-FR', { month: 'short', year: '2-digit' });

function ContenuAnalyse({ config }: { config: ConfigAnalyse }) {
  const [onglet, setOnglet] = useState<Onglet>('stats');
  const [parc, setParc] = useState('tous');
  const [machineId, setMachineId] = useState<string | null>(null);

  const { data, isLoading, error } = useQuery({
    queryKey: ['tickets-resolus-analyse', config.rpc],
    queryFn: async () => {
      const { data, error } = await supabase.rpc(config.rpc);
      if (error) throw error;
      return (data ?? []) as TicketArcadeResolu[];
    },
    refetchInterval: 5 * 60_000,
  });

  const parcs = useMemo(() => [...new Set((data ?? []).map((t) => t.parc_code))].sort(), [data]);
  const tickets = useMemo(() => (data ?? []).filter((t) => parc === 'tous' || t.parc_code === parc), [data, parc]);
  const stats = useMemo(() => calculerStats(tickets, config.groupe), [tickets, config]);

  const ouvrirMachine = (id: string) => {
    setMachineId(id);
    setOnglet('process');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div className="p-4 md:p-6 md:px-7 flex flex-col gap-4 max-w-[1100px]">
      <div>
        <h1 className="text-xl md:text-[22px] font-semibold m-0">{config.titre}</h1>
        <p className="text-[13px] text-dim mt-1">{config.sousTitre}</p>
      </div>

      <div className="flex flex-wrap gap-2">
        {(
          [
            { code: 'stats', label: '📊 Statistiques' },
            { code: 'process', label: '🛠️ Process de réparation' },
          ] as const
        ).map((o) => (
          <button
            key={o.code}
            onClick={() => setOnglet(o.code)}
            className={cn(
              'px-4 min-h-[40px] rounded-full text-[13px] border',
              onglet === o.code ? 'bg-nikito-cyan/15 border-nikito-cyan text-nikito-cyan font-semibold' : 'bg-bg-deep border-white/[0.08] text-dim'
            )}
          >
            {o.label}
          </button>
        ))}
        {parcs.length > 1 && (
          <div className="flex gap-1.5 md:ml-auto">
            {['tous', ...parcs].map((p) => (
              <button
                key={p}
                onClick={() => setParc(p)}
                className={cn(
                  'px-3 min-h-[40px] rounded-full text-[12px] border',
                  parc === p ? 'bg-white/10 border-white/30 text-text font-semibold' : 'bg-bg-deep border-white/[0.08] text-dim'
                )}
              >
                {p === 'tous' ? 'Tous les parcs' : p}
              </button>
            ))}
          </div>
        )}
      </div>

      {isLoading && <div className="text-dim text-sm">Chargement…</div>}
      {error && <div className="text-red text-sm">Impossible de charger les tickets : {(error as Error).message}</div>}

      {data && onglet === 'stats' && <OngletStats config={config} stats={stats} onMachine={ouvrirMachine} />}
      {data && onglet === 'process' && (
        <OngletProcess config={config} tickets={tickets} machines={stats.machines} machineId={machineId} setMachineId={setMachineId} />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Statistiques                                                        */
/* ------------------------------------------------------------------ */

function Carte({ titre, valeur, detail }: { titre: string; valeur: string; detail?: string }) {
  return (
    <div className="bg-bg-card rounded-xl p-4 border border-white/[0.06]">
      <div className="text-[11px] uppercase tracking-wide text-dim">{titre}</div>
      <div className="text-2xl font-semibold mt-1">{valeur}</div>
      {detail && <div className="text-[12px] text-dim mt-0.5">{detail}</div>}
    </div>
  );
}

function Barre({ label, n, max, sous, onClick }: { label: string; n: number; max: number; sous?: ReactNode; onClick?: () => void }) {
  const contenu = (
    <>
      <div className="flex items-baseline justify-between gap-3 text-[13px]">
        <span className="truncate">{label}</span>
        <span className="font-semibold shrink-0">{n}</span>
      </div>
      <div className="h-2 rounded-full bg-white/[0.06] mt-1 overflow-hidden">
        <div className="h-full rounded-full bg-nikito-cyan" style={{ width: `${max ? Math.max(4, (n / max) * 100) : 0}%` }} />
      </div>
      {sous && <div className="mt-1">{sous}</div>}
    </>
  );
  return onClick ? (
    <button onClick={onClick} className="w-full text-left rounded-lg p-2 -mx-2 hover:bg-white/[0.04]">
      {contenu}
    </button>
  ) : (
    <div className="py-1">{contenu}</div>
  );
}

function Bloc({ titre, children }: { titre: string; children: ReactNode }) {
  return (
    <section className="bg-bg-card rounded-xl p-4 border border-white/[0.06]">
      <h2 className="text-[15px] font-semibold m-0 mb-3">{titre}</h2>
      {children}
    </section>
  );
}

function OngletStats({
  config,
  stats,
  onMachine,
}: {
  config: ConfigAnalyse;
  stats: ReturnType<typeof calculerStats>;
  onMachine: (id: string) => void;
}) {
  const [tout, setTout] = useState(false);
  if (stats.total === 0) return <div className="text-dim text-sm">Aucun ticket résolu pour l’instant.</div>;
  const top = tout ? stats.machines : stats.machines.slice(0, 10);
  const maxMachine = stats.machines[0]?.pannes ?? 0;
  const maxType = stats.parType[0]?.n ?? 0;
  const maxParc = stats.parParc[0]?.n ?? 0;
  const maxMois = Math.max(0, ...stats.parMois.map((m) => m.n));
  const recidivistes = stats.machines.filter((m) => m.pannes >= 3).length;

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3">
        <Carte titre="Tickets résolus" valeur={String(stats.total)} detail={`${stats.machinesTouchees} machines concernées`} />
        <Carte
          titre={config.fiches === 'arcade' ? 'Une panne arcade' : 'Une panne'}
          valeur={formatFrequence(stats.frequenceGlobaleJ)}
          detail="toutes machines confondues"
        />
        <Carte titre="Machines à 3 pannes ou +" valeur={String(recidivistes)} detail="à surveiller en priorité" />
        <Carte titre="Délai médian de résolution" valeur={formatDelai(stats.delaiMedianH)} detail="du signalement à la clôture" />
        <Carte
          titre="Réparé du premier coup"
          valeur={stats.tauxPremierCoup === null ? '—' : `${Math.round(stats.tauxPremierCoup * 100)} %`}
          detail={`${Math.round(stats.minutesIntervention / 60)} h d’intervention au total`}
        />
      </div>

      <Bloc titre="🏆 Machines qui tombent le plus en panne">
        <div className="flex flex-col gap-1">
          {top.map((m) => (
            <Barre
              key={m.equipement_id}
              label={`${m.nom} · ${m.parc}`}
              n={m.pannes}
              max={maxMachine}
              onClick={() => onMachine(m.equipement_id)}
              sous={
                <div className="flex flex-wrap gap-1.5 text-[11px] text-dim">
                  {Object.entries(m.types)
                    .sort((a, b) => b[1] - a[1])
                    .map(([t, n]) => (
                      <span key={t} className="bg-white/[0.05] rounded-full px-2 py-0.5">
                        {config.libelleGroupe(t).icone} {config.libelleGroupe(t).label}
                        {n > 1 ? ` ×${n}` : ''}
                      </span>
                    ))}
                  {m.intervalleMoyenJ !== null && <span className="px-1 py-0.5 text-amber">⏱️ en panne {formatFrequence(m.intervalleMoyenJ)}</span>}
                  <span className="px-1 py-0.5">dernière : {dateCourte(m.derniere)}</span>
                </div>
              }
            />
          ))}
        </div>
        {stats.machines.length > 10 && (
          <button onClick={() => setTout((v) => !v)} className="mt-2 text-[13px] text-nikito-cyan">
            {tout ? 'Voir le top 10' : `Voir les ${stats.machines.length} machines`}
          </button>
        )}
        <p className="text-[12px] text-dim mt-2 mb-0">Clique sur une machine pour voir son historique de réparations.</p>
      </Bloc>

      <BlocFrequence machines={stats.machines} onMachine={onMachine} />

      <div className="grid md:grid-cols-2 gap-4">
        <Bloc titre={config.titreGroupes}>
          {stats.parType.map((t) => (
            <Barre key={t.type} label={`${config.libelleGroupe(t.type).icone} ${config.libelleGroupe(t.type).label}`} n={t.n} max={maxType} />
          ))}
        </Bloc>
        <div className="flex flex-col gap-4">
          <Bloc titre="Par parc">
            {stats.parParc.map((p) => (
              <Barre key={p.parc} label={p.parc} n={p.n} max={maxParc} />
            ))}
          </Bloc>
          <Bloc titre="Par mois (date de résolution)">
            <div className="flex items-end gap-2 h-[120px]">
              {stats.parMois.map((m) => (
                <div key={m.mois} className="flex-1 flex flex-col items-center justify-end h-full min-w-0">
                  <span className="text-[11px] font-semibold">{m.n}</span>
                  <div className="w-full rounded-t bg-nikito-cyan/70" style={{ height: `${maxMois ? (m.n / maxMois) * 80 : 0}%` }} />
                  <span className="text-[10px] text-dim mt-1 truncate w-full text-center">{nomMois(m.mois)}</span>
                </div>
              ))}
            </div>
          </Bloc>
        </div>
      </div>
    </div>
  );
}

/** Tous les combien de temps chaque machine tombe en panne (machines à 2 pannes ou plus) */
function BlocFrequence({ machines, onMachine }: { machines: StatMachine[]; onMachine: (id: string) => void }) {
  const [tout, setTout] = useState(false);
  const liste = machines
    .filter((m) => m.intervalleMoyenJ !== null)
    .sort((a, b) => (a.intervalleMoyenJ ?? 0) - (b.intervalleMoyenJ ?? 0));
  if (liste.length === 0) return null;
  const visibles = tout ? liste : liste.slice(0, 10);
  const prochaine = (m: StatMachine) =>
    m.derniere && m.intervalleMoyenJ !== null ? new Date(new Date(m.derniere).getTime() + m.intervalleMoyenJ * 86_400_000).toISOString() : null;
  return (
    <Bloc titre="⏱️ Tous les combien de temps les machines tombent en panne">
      <div className="overflow-x-auto -mx-1">
        <table className="w-full text-[13px] border-collapse">
          <thead>
            <tr className="text-left text-[11px] uppercase tracking-wide text-dim">
              <th className="font-normal px-1 py-1.5">Machine</th>
              <th className="font-normal px-1 py-1.5">Fréquence</th>
              <th className="font-normal px-1 py-1.5 text-right">Pannes</th>
              <th className="font-normal px-1 py-1.5 hidden md:table-cell">Dernière</th>
              <th className="font-normal px-1 py-1.5 hidden md:table-cell">Prochaine probable</th>
            </tr>
          </thead>
          <tbody>
            {visibles.map((m) => {
              const p = prochaine(m);
              const depassee = p !== null && p < new Date().toISOString();
              return (
                <tr key={m.equipement_id} onClick={() => onMachine(m.equipement_id)} className="border-t border-white/[0.06] cursor-pointer hover:bg-white/[0.04]">
                  <td className="px-1 py-2">
                    {m.nom} <span className="text-dim">· {m.parc}</span>
                  </td>
                  <td className="px-1 py-2 font-semibold text-amber whitespace-nowrap">{formatFrequence(m.intervalleMoyenJ)}</td>
                  <td className="px-1 py-2 text-right">{m.pannes}</td>
                  <td className="px-1 py-2 hidden md:table-cell text-dim">{dateCourte(m.derniere)}</td>
                  <td className={cn('px-1 py-2 hidden md:table-cell', depassee ? 'text-red' : 'text-dim')}>
                    {depassee ? 'à surveiller (déjà dépassée)' : `vers le ${dateCourte(p)}`}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {liste.length > 10 && (
        <button onClick={() => setTout((v) => !v)} className="mt-2 text-[13px] text-nikito-cyan">
          {tout ? 'Voir les 10 premières' : `Voir les ${liste.length} machines`}
        </button>
      )}
      <p className="text-[12px] text-dim mt-2 mb-0">
        Moyenne entre deux pannes, à partir des dates de signalement (machines tombées en panne au moins 2 fois ; deux signalements à moins de
        24 h comptent pour une seule panne). « Prochaine probable » = dernière panne + fréquence moyenne.
      </p>
    </Bloc>
  );
}

/* ------------------------------------------------------------------ */
/* Process de réparation                                               */
/* ------------------------------------------------------------------ */

/** Ordre de vérification tiré des réparations arcade déjà faites */
const ETAPES: { titre: string; detail: string }[] = [
  {
    titre: 'Sécuriser',
    detail: 'Prévenir l’accueil et mettre un panneau « hors service » si la machine est cassée, dangereuse ou donne des lots en illimité.',
  },
  {
    titre: 'Alimentation',
    detail: 'Vérifier que la machine est branchée et que l’écran (TV) est allumé. Éteindre et rallumer la machine : ça règle souvent les écrans noirs et les codes erreur.',
  },
  {
    titre: 'Lecteur de carte SACOA',
    detail: 'Vérifier que le SACOA est branché et connecté, et que son câble n’est pas arraché. Si une machine fait jouer les autres gratuitement : tester chaque borne l’une après l’autre avec une carte.',
  },
  {
    titre: 'Consommables',
    detail: 'Balles, palets, ballons, pistolets : bon nombre et bon modèle. Trop de balles ou de mauvaises balles bloquent la machine (le ventilateur ne pousse plus). Voir avec Emeric avant d’en remettre.',
  },
  {
    titre: 'Blocages',
    detail: 'Ouvrir la machine (clé sur site) et retirer ce qui coince : papiers de bonbons, cartes, objets. Puis tester plusieurs fois.',
  },
  {
    titre: 'Mécanique et capteurs',
    detail: 'Contrôler les capteurs détachés ou déréglés, les connecteurs, les vis desserrées, les serrures, le plexi et les tubes. Refixer et resserrer.',
  },
  {
    titre: 'Pièce à changer',
    detail: 'Si une pièce est HS (moteur, casque, câble, pièce mécanique) : passer le ticket en « attente pièce » dans ALBA et faire la commande.',
  },
  {
    titre: 'Tester et clôturer',
    detail: 'Tester plusieurs parties avant de clôturer. Noter le diagnostic et ce qui a été fait dans le bon : c’est ce qui alimente cette analyse.',
  },
];

function OngletProcess({
  config,
  tickets,
  machines,
  machineId,
  setMachineId,
}: {
  config: ConfigAnalyse;
  tickets: TicketArcadeResolu[];
  machines: StatMachine[];
  machineId: string | null;
  setMachineId: (id: string | null) => void;
}) {
  const [typeOuvert, setTypeOuvert] = useState<string | null>(null);
  const machine = machines.find((m) => m.equipement_id === machineId) ?? null;

  const solutions = useMemo(() => {
    const m = new Map<string, TicketArcadeResolu[]>();
    for (const t of tickets) {
      if (!actionUtile(t.actions)) continue;
      const type = config.groupe(t);
      m.set(type, [...(m.get(type) ?? []), t]);
    }
    return [...m.entries()].sort((a, b) => b[1].length - a[1].length);
  }, [tickets, config]);

  return (
    <div className="flex flex-col gap-4">
      {config.etapes && (
      <Bloc titre="🛠️ Ordre de vérification d’une machine en panne">
        <ol className="m-0 p-0 list-none flex flex-col gap-2.5">
          {config.etapes.map((e, i) => (
            <li key={e.titre} className="flex gap-3">
              <span className="shrink-0 w-7 h-7 rounded-full bg-nikito-cyan/15 text-nikito-cyan text-[13px] font-semibold flex items-center justify-center">
                {i + 1}
              </span>
              <div className="text-[13px]">
                <div className="font-semibold">{e.titre}</div>
                <div className="text-dim">{e.detail}</div>
              </div>
            </li>
          ))}
        </ol>
      </Bloc>
      )}

      <FichesIA config={config} />

      <Bloc titre="📋 Fiche d’une machine">
        <select
          value={machineId ?? ''}
          onChange={(e) => setMachineId(e.target.value || null)}
          className="w-full md:w-auto min-h-[42px] rounded-[10px] bg-bg-deep border border-white/[0.08] px-3 text-[14px]"
        >
          <option value="">Choisir une machine…</option>
          {machines.map((m) => (
            <option key={m.equipement_id} value={m.equipement_id}>
              {m.nom} · {m.parc} ({m.pannes} panne{m.pannes > 1 ? 's' : ''})
            </option>
          ))}
        </select>
        {machine && (
          <div className="mt-3 flex flex-col gap-2">
            <div className="text-[13px] text-dim">
              {machine.code ?? ''} · {machine.pannes} panne{machine.pannes > 1 ? 's' : ''} résolue{machine.pannes > 1 ? 's' : ''} · délai moyen{' '}
              {formatDelai(machine.delaiMoyenH)}
              {machine.intervalleMoyenJ !== null && <> · tombe en panne {formatFrequence(machine.intervalleMoyenJ)}</>}
            </div>
            {machine.tickets.map((t) => (
              <LigneReparation key={t.id} t={t} />
            ))}
          </div>
        )}
      </Bloc>

      <Bloc titre={config.titreSolutions}>
        <div className="flex flex-col gap-2">
          {solutions.map(([type, liste]) => (
            <div key={type} className="rounded-lg border border-white/[0.06]">
              <button
                onClick={() => setTypeOuvert(typeOuvert === type ? null : type)}
                className="w-full flex items-center justify-between gap-3 px-3 min-h-[44px] text-left text-[14px]"
              >
                <span>
                  {config.libelleGroupe(type).icone} {config.libelleGroupe(type).label}
                </span>
                <span className="text-dim text-[12px] shrink-0">
                  {liste.length} réparation{liste.length > 1 ? 's' : ''} {typeOuvert === type ? '▲' : '▼'}
                </span>
              </button>
              {typeOuvert === type && (
                <div className="px-3 pb-3 flex flex-col gap-2">
                  {liste.map((t) => (
                    <LigneReparation key={t.id} t={t} avecMachine />
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      </Bloc>
    </div>
  );
}

/**
 * Fiches de réparation écrites par l'IA à partir des tickets clôturés. Elles se
 * mettent à jour toutes seules quand de nouveaux tickets sont résolus
 * (arcade : chaque nuit ; maintenance : chaque semaine).
 */
function FichesIA({ config }: { config: ConfigAnalyse }) {
  const [ouverte, setOuverte] = useState<string | null>(null);
  const [toutes, setToutes] = useState(false);
  const { data: fiches = [], isLoading } = useQuery({
    queryKey: ['fiches-ia-analyse', config.fiches],
    queryFn: async () => {
      const rpc = config.fiches === 'arcade' ? 'fiches_arcade_liste' : config.fiches === 'karting' ? 'fiches_karting_liste' : 'fiches_reparation_liste';
      const { data, error } = await supabase.rpc(rpc);
      if (error) throw error;
      const liste = (data ?? []) as FicheReparation[];
      return config.fiches !== 'maintenance'
        ? liste
        : liste
            .filter((f) => f.statut !== 'refuse' && !['arcade', 'karting'].includes((f.activite ?? '').toLowerCase()))
            .sort((a, b) => b.nb_cas - a.nb_cas);
    },
  });
  if (isLoading || fiches.length === 0) return null;
  const visibles = toutes ? fiches : fiches.slice(0, 8);
  const maj = fiches.reduce<string | null>((max, f) => (f.maj_le && (!max || f.maj_le > max) ? f.maj_le : max), null);
  return (
    <Bloc titre="🤖 Fiches de réparation (écrites par l’IA à partir des tickets)">
      <p className="text-[12px] text-dim mt-0 mb-3">
        {fiches.length} fiche{fiches.length > 1 ? 's' : ''}, mises à jour automatiquement {config.fiches === 'arcade' ? 'chaque nuit' : 'chaque semaine'} avec
        les nouveaux tickets résolus{maj ? ` (dernière mise à jour le ${dateCourte(maj)})` : ''}. Plus les diagnostics et les réparations sont bien notés
        dans les bons, plus les fiches sont précises.
      </p>
      <div className="flex flex-col gap-2">
        {visibles.map((f) => (
          <CarteFiche key={f.id} fiche={f} ouverte={ouverte === f.id} onBasculer={() => setOuverte(ouverte === f.id ? null : f.id)} />
        ))}
      </div>
      {fiches.length > 8 && (
        <button onClick={() => setToutes((v) => !v)} className="mt-2 text-[13px] text-nikito-cyan">
          {toutes ? 'Voir moins' : `Voir les ${fiches.length} fiches`}
        </button>
      )}
    </Bloc>
  );
}

function LigneReparation({ t, avecMachine = false }: { t: TicketArcadeResolu; avecMachine?: boolean }) {
  const titre = (t.titre ?? '').split(' — ').slice(1).join(' — ') || t.titre || t.symptome || 'Panne';
  return (
    <div className="rounded-lg bg-bg-deep p-3 text-[13px]">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="font-semibold">
          {avecMachine ? `${nomMachine(t)} · ${t.parc_code} — ` : ''}
          {titre}
        </span>
        <span className="text-[11px] text-dim">
          {dateCourte(t.resolu_le)} · {t.numero_bt}
        </span>
      </div>
      {t.diagnostics && (
        <div className="mt-1">
          <span className="text-dim">Diagnostic : </span>
          {t.diagnostics}
        </div>
      )}
      {t.actions && (
        <div className="mt-0.5">
          <span className="text-dim">Réparation : </span>
          {t.actions}
        </div>
      )}
      {t.intervenants && <div className="text-[11px] text-dim mt-1">Par {t.intervenants}</div>}
    </div>
  );
}

const CONFIG_ARCADE: ConfigAnalyse = {
  titre: 'Analyse arcade',
  sousTitre: 'Tous les tickets arcade résolus : les machines qui tombent le plus en panne, et comment on les répare.',
  rpc: 'arcade_tickets_resolus',
  groupe: typePanne,
  libelleGroupe: (cle) => TYPES_PANNE[cle as keyof typeof TYPES_PANNE] ?? { label: cle, icone: '❔' },
  titreGroupes: 'Types de pannes',
  titreSolutions: '✅ Ce qui a marché, par type de panne',
  etapes: ETAPES,
  fiches: 'arcade',
};

const CONFIG_MAINTENANCE: ConfigAnalyse = {
  titre: 'Analyse maintenance',
  sousTitre:
    'Tous les tickets de maintenance Nikito résolus (hors arcade et karting) : les équipements qui tombent le plus en panne, et comment on les répare.',
  rpc: 'maintenance_tickets_resolus',
  groupe: (t) => t.activite || 'Autre',
  libelleGroupe: (cle) => ({ label: cle, icone: '🔧' }),
  titreGroupes: 'Par activité',
  titreSolutions: '✅ Ce qui a marché, par activité',
  etapes: null,
  fiches: 'maintenance',
};

const CONFIG_KARTING: ConfigAnalyse = {
  titre: 'Analyse karting',
  sousTitre: 'Tous les tickets karting résolus : les karts et équipements qui tombent le plus en panne, et comment on les répare.',
  rpc: 'karting_tickets_resolus',
  groupe: (t) => t.categorie || 'Autre',
  libelleGroupe: (cle) => ({ label: cle, icone: '🏎️' }),
  titreGroupes: 'Par type d’équipement',
  titreSolutions: '✅ Ce qui a marché, par type d’équipement',
  etapes: null,
  fiches: 'karting',
};
