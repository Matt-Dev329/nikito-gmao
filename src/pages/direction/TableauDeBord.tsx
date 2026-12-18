import { useMemo } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { voitTableauDeBord } from '@/lib/acces';
import { SignalerInlineButton } from '@/components/shared/SignalerInlineButton';
import { Pill } from '@/components/ui/Pill';
import { Card, CardHead } from '@/components/ui/Card';
import { CritTag } from '@/components/ui/CritTag';
import { formatDateCourt, formatDateLong, formatHeure } from '@/lib/utils';
import { useKpiPlaintes } from '@/hooks/queries/useKpi';
import { useIncidents } from '@/hooks/queries/useTickets';
import { useParcs } from '@/hooks/queries/useReferentiel';
import { useControlesOuvertureManquants } from '@/hooks/queries/useControlesManquants';
import type { Criticite } from '@/types/database';
import { useFiltreParc } from '@/hooks/useParcCourant';

function SkeletonBlock({ className }: { className?: string }) {
  return (
    <div className={`animate-pulse bg-white/[0.06] rounded-lg ${className ?? ''}`} />
  );
}

const statutToneClass = {
  amber: 'text-amber',
  pink: 'text-nikito-pink',
  dim: 'text-dim',
};

function getStatutInfo(incident: Record<string, unknown>): { texte: string; tone: 'amber' | 'pink' | 'dim' } {
  const statut = incident.statut as string;
  if (statut === 'assigne') {
    return { texte: 'Assigné', tone: 'dim' };
  }
  if (statut === 'en_cours') {
    return { texte: 'En cours', tone: 'dim' };
  }
  return { texte: 'Ouvert', tone: 'pink' };
}

function mapCriticite(priorite: Record<string, unknown> | null): Criticite {
  const code = (priorite?.code as string) ?? '';
  if (code === 'P1' || code === 'bloquant') return 'bloquant';
  if (code === 'P2' || code === 'majeur') return 'majeur';
  return 'mineur';
}

/** Tableau de bord : Ryad uniquement (même règle en base, acces_tableau_de_bord). */
export function TableauDeBord() {
  const { utilisateur } = useAuth();
  if (!voitTableauDeBord(utilisateur)) return <Navigate to="/gmao/operations" replace />;
  return <ContenuTableauDeBord />;
}

function ContenuTableauDeBord() {
  const navigate = useNavigate();
  const [parcActif, setParcActif] = useFiltreParc(null);

  const plaintesQ = useKpiPlaintes();
  const parcsQ = useParcs();
  const incidentsQ = useIncidents({ statuts: ['ouvert', 'assigne', 'en_pause', 'en_cours'] });
  const { data: controlesManquants } = useControlesOuvertureManquants();
  const parcs = (parcsQ.data ?? []) as Record<string, unknown>[];

  // Les tickets Arcade ne comptent pas dans le tableau de bord (indicateurs exclus aussi côté base)
  const tickets = useMemo(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const tous = ((incidentsQ.data ?? []) as any[]).filter(
      (i) => i.equipements?.categories_equipement?.activite?.trim().toLowerCase() !== 'arcade'
    );
    return parcActif ? tous.filter((i) => (i.equipements?.parc_id ?? i.parc_ticket) === parcActif) : tous;
  }, [incidentsQ.data, parcActif]);

  const ordre = ['bloquant', 'majeur', 'mineur'];
  const prioritaires = useMemo(
    () => [...tickets].sort((a, b) => ordre.indexOf(mapCriticite(a.niveaux_priorite)) - ordre.indexOf(mapCriticite(b.niveaux_priorite))).slice(0, 8),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tickets]
  );
  const bloquants = tickets.filter((i) => mapCriticite(i.niveaux_priorite) === 'bloquant').length;
  const plaintes = useMemo(() => {
    const rows = ((plaintesQ.data ?? []) as Record<string, unknown>[]).filter((r) => !parcActif || r.parc_id === parcActif);
    return rows.reduce((s, r) => s + Number(r.plaintes_7j ?? 0), 0);
  }, [plaintesQ.data, parcActif]);
  const controles = (controlesManquants ?? []).filter((c) => !parcActif || c.parc_id === parcActif);
  const now = new Date();

  return (
    <div className="p-4 md:p-6 md:px-7 max-w-[1100px] flex flex-col gap-4">
      <div className="flex items-end justify-between gap-3">
        <div>
          <div className="text-[11px] text-dim tracking-[1.5px] uppercase">
            {formatDateLong(now)} · {formatHeure(now)}
          </div>
          <h1 className="text-xl md:text-2xl font-semibold m-0 mt-1">Tableau de bord</h1>
        </div>
        <div className="hidden md:block">
          <SignalerInlineButton />
        </div>
      </div>

      <div className="flex gap-2 overflow-x-auto pb-1 -mx-4 px-4 md:mx-0 md:px-0 md:flex-wrap">
        <Pill active={parcActif === null} onClick={() => setParcActif(null)}>
          Tous
        </Pill>
        {parcs.map((p) => (
          <Pill key={p.id as string} active={parcActif === (p.id as string)} onClick={() => setParcActif(p.id as string)}>
            {p.code as string}
          </Pill>
        ))}
      </div>

      {controles.length > 0 && (
        <div className="bg-red/10 border border-red/30 rounded-lg px-4 py-3 text-[13px]">
          <span className="font-semibold text-red">Contrôle d’ouverture pas fait aujourd’hui : </span>
          {controles.map((c, i) => (
            <span key={c.parc_id}>
              {i > 0 && ', '}
              <a
                href={`https://wa.me/?text=${encodeURIComponent(`Le contrôle d'ouverture de ${c.parc_nom} (${c.parc_code}) n'a pas été fait ce matin. Merci de vérifier avec l'équipe sur place.`)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="underline"
              >
                {c.parc_code}
              </a>
            </span>
          ))}
        </div>
      )}

      <div className="grid grid-cols-3 gap-3">
        <Chiffre titre="Tickets ouverts" valeur={incidentsQ.isLoading ? '…' : String(tickets.length)} onClick={() => navigate('/gmao/operations')} />
        <Chiffre titre="Bloquants" valeur={incidentsQ.isLoading ? '…' : String(bloquants)} alerte={bloquants > 0} onClick={() => navigate('/gmao/operations')} />
        <Chiffre titre="Plaintes 7 j" valeur={plaintesQ.isLoading ? '…' : String(plaintes)} alerte={plaintes > 0} />
      </div>

      <Card>
        <CardHead
          titre="À traiter en priorité"
          meta={tickets.length > prioritaires.length ? `${prioritaires.length} sur ${tickets.length}` : undefined}
        />
        {incidentsQ.isLoading ? (
          <div className="flex flex-col gap-2">
            {Array.from({ length: 3 }).map((_, i) => (
              <SkeletonBlock key={i} className="h-12 w-full" />
            ))}
          </div>
        ) : prioritaires.length === 0 ? (
          <div className="text-dim text-sm py-6 text-center">Aucun ticket ouvert 👍</div>
        ) : (
          <div className="flex flex-col gap-1.5">
            {prioritaires.map((a) => {
              const equip = a.equipements as Record<string, unknown> | null;
              const parc = equip?.parcs as Record<string, unknown> | null;
              const criticite = mapCriticite(a.niveaux_priorite);
              const statut = getStatutInfo(a);
              return (
                <button
                  key={a.numero_bt as string}
                  onClick={() => navigate(`/gmao/operations/${a.numero_bt as string}`)}
                  className={`text-left flex items-center gap-3 px-3 py-2.5 bg-bg-deep rounded-lg border-l-[3px] min-h-[48px] hover:bg-white/[0.04] ${
                    criticite === 'bloquant' ? 'border-l-red' : criticite === 'majeur' ? 'border-l-amber' : 'border-l-nikito-cyan'
                  }`}
                >
                  <CritTag niveau={criticite} />
                  <div className="min-w-0 flex-1">
                    <div className="text-[13px] font-medium truncate">{(equip?.libelle as string) ?? (equip?.code as string) ?? 'Ticket'}</div>
                    <div className="text-[11px] text-dim truncate">
                      {(parc?.code as string) ?? ''} · {formatDateCourt(a.declare_le as string)} ·{' '}
                      <span className={statutToneClass[statut.tone]}>{statut.texte}</span>
                    </div>
                  </div>
                  <span className="text-nikito-cyan text-[13px]">›</span>
                </button>
              );
            })}
          </div>
        )}
      </Card>
    </div>
  );
}

function Chiffre({ titre, valeur, alerte = false, onClick }: { titre: string; valeur: string; alerte?: boolean; onClick?: () => void }) {
  return (
    <button
      onClick={onClick}
      disabled={!onClick}
      className="text-left bg-bg-card rounded-lg border border-white/[0.07] p-3 md:p-4 disabled:cursor-default"
    >
      <div className="text-[11px] md:text-[12px] text-dim">{titre}</div>
      <div className={`text-2xl md:text-3xl font-semibold mt-1 ${alerte ? 'text-red' : ''}`}>{valeur}</div>
    </button>
  );
}
