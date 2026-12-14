import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { supabase } from '@/lib/supabase';
import { colors } from '@/lib/tokens';
import { cn } from '@/lib/utils';

/** Courbes et compte rendu IA de l'onglet Stats (Ryad uniquement, contrôlé en base) */

interface Semaine {
  semaine: string;
  ouverts: number;
  clotures: number;
  bloquants: number;
  en_cours_fin: number;
  delai_moyen_h: number | null;
  controles_faits: number;
  controles_manques: number;
  blesses: number;
  connexions: number;
}
interface Rapport {
  semaines: Semaine[];
  en_cours: { total: number; bloquants: number; majeurs: number; mineurs: number; plus_de_7_jours: number };
  par_parc: { parc: string; ouverts: number; clotures: number; en_cours: number; delai_moyen_h: number | null; controles_faits: number; controles_manques: number; blesses: number }[];
  par_activite: { activite: string; ouverts: number; bloquants: number }[];
  par_niveau: { niveau: string; ouverts: number; delai_moyen_h: number | null }[];
  machines_recurrentes: { code: string; libelle: string; parc: string; activite: string; tickets: number }[];
  blesses: { total: number; hopital: number; niveau_3: number };
}
interface CompteRendu {
  titre: string;
  resume: string;
  points_cles: string[];
  alertes: string[];
  recommandations: string[];
}

const axe = { stroke: colors.faint, fontSize: 11 };
const infobulle = {
  contentStyle: { background: colors.bgCard, border: `1px solid ${colors.faint}`, borderRadius: 10, fontSize: 12 },
  labelStyle: { color: colors.dim },
};
const semaineCourte = (iso: string) =>
  new Date(`${iso}T12:00:00`).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' });
const heures = (h: number | null | undefined) =>
  h === null || h === undefined ? '—' : h < 48 ? `${Math.round(h)} h` : `${Math.round(h / 24)} j`;
const NIVEAUX: Record<string, string> = { bloquant: 'Bloquant', majeur: 'Majeur', mineur: 'Mineur' };

function Carte({ titre, children, className }: { titre: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn('bg-bg-card rounded-xl border border-white/[0.06] p-3.5', className)}>
      <div className="text-[12px] text-dim uppercase tracking-wider mb-2">{titre}</div>
      {children}
    </div>
  );
}

export function RapportStats({ jours, parc }: { jours: number; parc: string }) {
  const [ouvert, setOuvert] = useState(true);
  const { data, isLoading, error } = useQuery({
    queryKey: ['stats-rapport', jours, parc],
    refetchInterval: 10_000, // Stats à jour : actualisées toutes les 10 secondes
    queryFn: async () => {
      const { data, error } = await supabase.rpc('stats_rapport', {
        p_depuis: new Date(Date.now() - Math.max(jours, 56) * 86_400_000).toISOString(),
        p_parc: parc === 'tous' ? null : parc,
      });
      if (error) throw error;
      return data as Rapport;
    },
  });

  const [cr, setCr] = useState<CompteRendu | null>(null);
  const [crEnCours, setCrEnCours] = useState(false);
  const [crErreur, setCrErreur] = useState<string | null>(null);
  const faireCompteRendu = async () => {
    setCrEnCours(true);
    setCrErreur(null);
    try {
      const { data: r, error: e } = await supabase.functions.invoke('rapport-stats', { body: { mode: 'direct', jours, parc } });
      if (e) throw e;
      if (!r?.success) throw new Error(r?.error ?? 'Rapport impossible');
      setCr(r.compte_rendu as CompteRendu);
    } catch (e) {
      setCrErreur((e as Error).message);
    } finally {
      setCrEnCours(false);
    }
  };

  const semaines = (data?.semaines ?? []).map((s) => ({ ...s, label: semaineCourte(s.semaine) }));

  return (
    <div className="flex flex-col gap-3">
      <button onClick={() => setOuvert(!ouvert)} className="flex items-center gap-2 text-left">
        <span className="text-[15px] font-semibold">📈 Courbes et compte rendu</span>
        <span className="text-[12px] text-dim">{ouvert ? '▲ réduire' : '▼ afficher'}</span>
      </button>
      {ouvert && (
        <>
          {/* Compte rendu IA, en direct */}
          <div className="bg-bg-card rounded-xl border border-nikito-cyan/25 p-3.5 print:border-0">
            <div className="flex flex-wrap items-center gap-2">
              <div className="text-[13px] font-semibold flex-1">✨ Compte rendu</div>
              <button
                onClick={faireCompteRendu}
                disabled={crEnCours}
                className="bg-gradient-cta text-text px-4 rounded-[10px] text-[12px] font-bold min-h-[40px] disabled:opacity-60"
              >
                {crEnCours ? 'Analyse en cours…' : cr ? 'Refaire le compte rendu' : 'Faire le compte rendu'}
              </button>
              {cr && (
                <button onClick={() => window.print()} className="border border-white/[0.12] text-dim px-3 rounded-[10px] text-[12px] min-h-[40px]">
                  Imprimer / PDF
                </button>
              )}
            </div>
            {crErreur && <div className="text-red text-[12px] mt-2">{crErreur}</div>}
            {!cr && !crEnCours && !crErreur && (
              <div className="text-[12px] text-dim mt-2">
                Analyse des chiffres de la période et du parc choisis, écrite par l’IA (environ 30 secondes).
              </div>
            )}
            {cr && (
              <div className="mt-3 flex flex-col gap-3">
                <div>
                  <div className="text-[16px] font-semibold">{cr.titre}</div>
                  <p className="text-[13px] text-dim mt-1 leading-relaxed">{cr.resume}</p>
                </div>
                {[
                  { titre: 'Points clés', items: cr.points_cles, couleur: 'text-nikito-cyan' },
                  { titre: 'Alertes', items: cr.alertes, couleur: 'text-red' },
                  { titre: 'Recommandations', items: cr.recommandations, couleur: 'text-green' },
                ]
                  .filter((b) => b.items.length > 0)
                  .map((b) => (
                    <div key={b.titre}>
                      <div className={cn('text-[11px] uppercase tracking-wider font-bold mb-1', b.couleur)}>{b.titre}</div>
                      <ul className="list-disc pl-5 text-[13px] flex flex-col gap-1">
                        {b.items.map((t, i) => (
                          <li key={i}>{t}</li>
                        ))}
                      </ul>
                    </div>
                  ))}
              </div>
            )}
          </div>

          {error ? (
            <div className="text-red text-[13px]">Courbes indisponibles : {(error as Error).message}</div>
          ) : isLoading || !data ? (
            <div className="text-dim text-[13px] py-6 text-center">Chargement des courbes…</div>
          ) : (
            <>
              <div className="grid grid-cols-2 md:grid-cols-5 gap-2.5">
                {[
                  ['En cours', String(data.en_cours.total), ''],
                  ['Bloquants en cours', String(data.en_cours.bloquants), 'text-red'],
                  ['Majeurs en cours', String(data.en_cours.majeurs), 'text-amber'],
                  ['Ouverts depuis + de 7 j', String(data.en_cours.plus_de_7_jours), 'text-amber'],
                  ['Blessés', `${data.blesses.total}${data.blesses.niveau_3 ? ` (${data.blesses.niveau_3} niv. 3)` : ''}`, 'text-red'],
                ].map(([l, v, c]) => (
                  <div key={l} className="bg-bg-card rounded-xl p-3 border border-white/[0.06]">
                    <div className="text-[11px] text-dim uppercase tracking-wider">{l}</div>
                    <div className={cn('text-[20px] font-semibold mt-0.5', c)}>{v}</div>
                  </div>
                ))}
              </div>

              <div className="grid md:grid-cols-2 gap-3">
                <Carte titre="Tickets par semaine">
                  <ResponsiveContainer width="100%" height={220}>
                    <ComposedChart data={semaines}>
                      <CartesianGrid stroke={colors.bgDeep} vertical={false} />
                      <XAxis dataKey="label" {...axe} />
                      <YAxis {...axe} allowDecimals={false} width={32} />
                      <Tooltip {...infobulle} />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                      <Bar dataKey="ouverts" name="Ouverts" fill={colors.pink} radius={[3, 3, 0, 0]} />
                      <Bar dataKey="clotures" name="Clôturés" fill={colors.cyan} radius={[3, 3, 0, 0]} />
                      <Line dataKey="en_cours_fin" name="En cours (fin de semaine)" stroke={colors.amber} strokeWidth={2} dot={false} />
                    </ComposedChart>
                  </ResponsiveContainer>
                </Carte>

                <Carte titre="Délai moyen de résolution (heures)">
                  <ResponsiveContainer width="100%" height={220}>
                    <LineChart data={semaines}>
                      <CartesianGrid stroke={colors.bgDeep} vertical={false} />
                      <XAxis dataKey="label" {...axe} />
                      <YAxis {...axe} width={36} />
                      <Tooltip {...infobulle} formatter={(v: number) => heures(v)} />
                      <Line dataKey="delai_moyen_h" name="Délai moyen" stroke={colors.violet} strokeWidth={2} connectNulls />
                    </LineChart>
                  </ResponsiveContainer>
                </Carte>

                <Carte titre="Contrôles faits / manqués par semaine">
                  <ResponsiveContainer width="100%" height={220}>
                    <BarChart data={semaines}>
                      <CartesianGrid stroke={colors.bgDeep} vertical={false} />
                      <XAxis dataKey="label" {...axe} />
                      <YAxis {...axe} allowDecimals={false} width={32} />
                      <Tooltip {...infobulle} />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                      <Bar dataKey="controles_faits" name="Faits" fill={colors.green} radius={[3, 3, 0, 0]} />
                      <Bar dataKey="controles_manques" name="Manqués" fill={colors.red} radius={[3, 3, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </Carte>

                <Carte titre="Bloquants, blessés et connexions par semaine">
                  <ResponsiveContainer width="100%" height={220}>
                    <LineChart data={semaines}>
                      <CartesianGrid stroke={colors.bgDeep} vertical={false} />
                      <XAxis dataKey="label" {...axe} />
                      <YAxis yAxisId="g" {...axe} allowDecimals={false} width={32} />
                      <YAxis yAxisId="d" orientation="right" {...axe} allowDecimals={false} width={36} />
                      <Tooltip {...infobulle} />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                      <Line yAxisId="g" dataKey="bloquants" name="Tickets bloquants" stroke={colors.red} strokeWidth={2} />
                      <Line yAxisId="g" dataKey="blesses" name="Blessés" stroke={colors.amber} strokeWidth={2} />
                      <Line yAxisId="d" dataKey="connexions" name="Connexions" stroke={colors.cyan} strokeWidth={2} strokeDasharray="4 3" />
                    </LineChart>
                  </ResponsiveContainer>
                </Carte>

                <Carte titre="Tickets par activité">
                  <ResponsiveContainer width="100%" height={Math.max(180, data.par_activite.length * 26)}>
                    <BarChart data={data.par_activite} layout="vertical" margin={{ left: 10 }}>
                      <CartesianGrid stroke={colors.bgDeep} horizontal={false} />
                      <XAxis type="number" {...axe} allowDecimals={false} />
                      <YAxis type="category" dataKey="activite" {...axe} width={110} />
                      <Tooltip {...infobulle} />
                      <Bar dataKey="ouverts" name="Tickets" fill={colors.violet} radius={[0, 3, 3, 0]} />
                      <Bar dataKey="bloquants" name="dont bloquants" fill={colors.red} radius={[0, 3, 3, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </Carte>

                <div className="flex flex-col gap-3">
                  <Carte titre="Par parc">
                    <table className="w-full text-[12px]">
                      <thead>
                        <tr className="text-dim text-[10px] uppercase tracking-wider">
                          <th className="text-left font-normal py-1">Parc</th>
                          <th className="text-right font-normal">Ouverts</th>
                          <th className="text-right font-normal">Clôturés</th>
                          <th className="text-right font-normal">En cours</th>
                          <th className="text-right font-normal">Délai</th>
                          <th className="text-right font-normal">Ctrl manqués</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.par_parc.map((p) => (
                          <tr key={p.parc} className="border-t border-white/[0.05]">
                            <td className="py-1.5 font-semibold">{p.parc}</td>
                            <td className="text-right">{p.ouverts}</td>
                            <td className="text-right">{p.clotures}</td>
                            <td className="text-right">{p.en_cours}</td>
                            <td className="text-right">{heures(p.delai_moyen_h)}</td>
                            <td className={cn('text-right', p.controles_manques > 0 && 'text-red')}>{p.controles_manques}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </Carte>
                  <Carte titre="Par niveau">
                    <div className="flex gap-2">
                      {data.par_niveau.map((n) => (
                        <div key={n.niveau} className="flex-1 bg-bg-deep rounded-lg p-2">
                          <div className="text-[11px] text-dim">{NIVEAUX[n.niveau] ?? n.niveau}</div>
                          <div className="text-[16px] font-semibold">{n.ouverts}</div>
                          <div className="text-[11px] text-dim">délai {heures(n.delai_moyen_h)}</div>
                        </div>
                      ))}
                    </div>
                  </Carte>
                </div>

                <Carte titre="Machines qui reviennent le plus" className="md:col-span-2">
                  {data.machines_recurrentes.length === 0 ? (
                    <div className="text-[12px] text-dim">Aucune machine avec plusieurs tickets sur la période.</div>
                  ) : (
                    <div className="grid md:grid-cols-2 gap-x-6">
                      {data.machines_recurrentes.map((m) => (
                        <div key={m.code} className="flex items-center gap-3 py-1.5 border-b border-white/[0.04]">
                          <span className="text-[13px] font-bold text-amber w-8 text-right">{m.tickets}×</span>
                          <div className="min-w-0">
                            <div className="text-[13px] truncate">{m.code} · {m.libelle}</div>
                            <div className="text-[11px] text-dim">{m.parc} · {m.activite}</div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </Carte>
              </div>
              <p className="text-[11px] text-dim">
                Courbes sur {Math.max(jours, 56) === jours ? `${jours} jours` : '8 semaines minimum'} (semaine en cours comprise), parcs en production uniquement.
              </p>
            </>
          )}
        </>
      )}
    </div>
  );
}
