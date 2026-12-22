import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { cn } from '@/lib/utils';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/components/ui/ToastProvider';
import { Logo } from '@/components/ui/Logo';

/** Page ouverte par le QR code collé dans les véhicules : prendre / rendre une voiture de la société */

interface VoitureQr {
  id: string;
  immatriculation: string;
  libelle: string;
  kilometrage: number;
  emprunte_par: string | null;
  retour_prevu_le: string | null;
}
interface EmpruntQr {
  id: string;
  vehicule_id: string;
  immatriculation: string;
  libelle: string;
  pris_le: string;
  km_depart: number;
  retour_prevu_le: string | null;
  motif: string | null;
}
interface DonneesQr {
  moi: { id: string; nom: string };
  en_cours: EmpruntQr[];
  vehicules: VoitureQr[];
}

const champ =
  'w-full bg-bg-deep border border-white/[0.08] rounded-[10px] p-3 text-text text-[15px] outline-none focus:border-nikito-cyan min-h-[48px]';
const dateHeureFr = (d: string) =>
  new Date(d).toLocaleString('fr-FR', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

/** Valeur d'un <input type="datetime-local"> pour une date donnée (heure locale) */
function versLocal(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
const depuisLocal = (s: string) => (s ? new Date(s).toISOString() : null);
const entier = (s: string) => {
  const n = Number(s.replace(/\s/g, ''));
  return s.trim() && Number.isInteger(n) && n >= 0 ? n : null;
};

function idStaff(): string | null {
  try {
    const s = JSON.parse(sessionStorage.getItem('staff_session') ?? 'null');
    return s?.utilisateur?.utilisateur_id ?? s?.utilisateur?.id ?? null;
  } catch {
    return null;
  }
}

export function PageEmpruntVehicule() {
  const { utilisateur, loading } = useAuth();
  const navigate = useNavigate();
  const staff = utilisateur ? null : idStaff();
  const connecte = !!utilisateur || !!staff;

  const { data, isLoading, error } = useQuery({
    queryKey: ['vehicules-qr', utilisateur?.id ?? staff],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('vehicules_qr', { p_staff_id: staff });
      if (error) throw error;
      return data as DonneesQr;
    },
    enabled: connecte,
  });

  return (
    <div className="min-h-screen bg-transparent text-text">
      <header className="px-5 py-4 bg-bg-sidebar flex items-center gap-3 border-b border-white/[0.06]">
        <Logo size="md" withText={false} />
        <div className="flex-1">
          <div className="text-[11px] text-dim tracking-[1.4px] uppercase">Véhicules Nikito</div>
          <div className="text-base font-semibold text-gradient-logo">Prendre ou rendre un véhicule</div>
        </div>
      </header>

      <main className="max-w-[560px] mx-auto p-4 grid gap-4">
        {loading ? (
          <div className="text-dim text-sm">Chargement…</div>
        ) : !connecte ? (
          <div className="bg-bg-card rounded-xl border border-white/[0.06] p-5 grid gap-3 text-center">
            <div className="text-[15px] font-semibold">Connecte-toi à ALBA</div>
            <p className="text-[13px] text-dim">Pour savoir qui prend le véhicule, il faut être connecté.</p>
            <button
              onClick={() => navigate('/', { state: { from: '/vehicule' } })}
              className="bg-gradient-cta text-text rounded-[10px] text-[15px] font-bold min-h-[48px]"
            >
              Se connecter avec mon compte
            </button>
            <button
              onClick={() => navigate('/staff/login', { state: { from: '/vehicule' } })}
              className="bg-white/[0.06] text-text rounded-[10px] text-[15px] font-semibold min-h-[48px]"
            >
              Se connecter avec mon code PIN
            </button>
          </div>
        ) : isLoading ? (
          <div className="text-dim text-sm">Chargement…</div>
        ) : error || !data ? (
          <div className="bg-red/10 border border-red/30 rounded-xl p-4 text-[13px] text-red">
            {(error as Error | null)?.message ?? 'Impossible de charger les véhicules.'}
          </div>
        ) : (
          <>
            <div className="text-[13px] text-dim">
              Connecté : <b className="text-text">{data.moi.nom}</b>
            </div>
            {data.en_cours.map((e) => (
              <Rendre key={e.id} emprunt={e} staff={staff} />
            ))}
            <Prendre vehicules={data.vehicules} staff={staff} dejaUn={data.en_cours.length > 0} />
          </>
        )}
      </main>
    </div>
  );
}

function Rendre({ emprunt: e, staff }: { emprunt: EmpruntQr; staff: string | null }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [kmRetour, setKmRetour] = useState('');
  const [probleme, setProbleme] = useState('');
  const rendre = useMutation({
    mutationFn: async () => {
      const k = entier(kmRetour);
      if (k == null) throw new Error('Indique le kilométrage affiché au compteur');
      if (k < e.km_depart) throw new Error(`Le kilométrage ne peut pas être inférieur au départ (${e.km_depart.toLocaleString('fr-FR')} km)`);
      const { error } = await supabase.rpc('rendre_vehicule', {
        p_emprunt_id: e.id,
        p_km: k,
        p_probleme: probleme.trim() || null,
        p_staff_id: staff,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success('Véhicule rendu, merci !');
      qc.invalidateQueries({ queryKey: ['vehicules-qr'] });
    },
    onError: (x) => toast.error((x as Error).message),
  });
  return (
    <div className="bg-bg-card rounded-xl border border-nikito-violet/40 p-4 grid gap-3">
      <div>
        <div className="text-[12px] text-nikito-violet font-semibold uppercase tracking-wide">Tu as ce véhicule</div>
        <div className="text-[16px] font-bold">
          <span className="font-mono">{e.immatriculation}</span> {e.libelle && <span className="text-dim font-normal">· {e.libelle}</span>}
        </div>
        <div className="text-[13px] text-dim">
          Pris {dateHeureFr(e.pris_le)} à {e.km_depart.toLocaleString('fr-FR')} km
          {e.retour_prevu_le && ` · retour prévu ${dateHeureFr(e.retour_prevu_le)}`}
        </div>
      </div>
      <label className="grid gap-1 text-[13px] text-dim">
        Kilométrage au retour *
        <input inputMode="numeric" value={kmRetour} onChange={(x) => setKmRetour(x.target.value)} placeholder="ex. 45 320" className={champ} />
      </label>
      <label className="grid gap-1 text-[13px] text-dim">
        Un souci ? (rayure, voyant allumé, plein à faire…)
        <textarea value={probleme} onChange={(x) => setProbleme(x.target.value)} rows={2} maxLength={1000} className={cn(champ, 'resize-y')} />
      </label>
      <button
        onClick={() => rendre.mutate()}
        disabled={rendre.isPending}
        className={cn('bg-gradient-cta text-text rounded-[10px] text-[15px] font-bold min-h-[48px]', rendre.isPending && 'opacity-40')}
      >
        Rendre le véhicule
      </button>
    </div>
  );
}

function Prendre({ vehicules, staff, dejaUn }: { vehicules: VoitureQr[]; staff: string | null; dejaUn: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [choix, setChoix] = useState<string | null>(null);
  const [kmDepart, setKmDepart] = useState('');
  const [prise, setPrise] = useState(() => versLocal(new Date()));
  const [retour, setRetour] = useState('');
  const [motif, setMotif] = useState('');
  const vehicule = vehicules.find((v) => v.id === choix) ?? null;

  const prendre = useMutation({
    mutationFn: async () => {
      if (!vehicule) throw new Error('Choisis un véhicule');
      const k = entier(kmDepart);
      if (k == null) throw new Error('Indique le kilométrage affiché au compteur');
      if (k < vehicule.kilometrage) throw new Error(`Le dernier relevé est de ${vehicule.kilometrage.toLocaleString('fr-FR')} km : vérifie le compteur`);
      const { error } = await supabase.rpc('prendre_vehicule', {
        p_vehicule_id: vehicule.id,
        p_km: k,
        p_pris_le: depuisLocal(prise),
        p_retour_prevu_le: depuisLocal(retour),
        p_motif: motif.trim() || null,
        p_staff_id: staff,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success('C’est noté, bonne route !');
      setChoix(null);
      setKmDepart('');
      setRetour('');
      setMotif('');
      qc.invalidateQueries({ queryKey: ['vehicules-qr'] });
    },
    onError: (x) => toast.error((x as Error).message),
  });

  return (
    <div className="bg-bg-card rounded-xl border border-white/[0.06] p-4 grid gap-3">
      <div className="text-[15px] font-semibold">{dejaUn ? 'Prendre un autre véhicule' : 'Quel véhicule prends-tu ?'}</div>
      {vehicules.length === 0 ? (
        <div className="text-[13px] text-dim">Aucun véhicule enregistré.</div>
      ) : (
        <div className="grid gap-2">
          {vehicules.map((v) => {
            const pris = !!v.emprunte_par;
            return (
              <button
                key={v.id}
                disabled={pris}
                onClick={() => {
                  setChoix(v.id);
                  setKmDepart(String(v.kilometrage));
                }}
                className={cn(
                  'text-left rounded-xl border p-3 min-h-[56px] transition-colors',
                  choix === v.id ? 'border-nikito-cyan bg-nikito-cyan/10' : 'border-white/[0.08] bg-bg-deep',
                  pris && 'opacity-50'
                )}
              >
                <div className="flex items-center gap-2">
                  <span className="font-mono font-bold">{v.immatriculation}</span>
                  <span className="text-[13px] text-dim">{v.libelle}</span>
                  <span className={cn('ml-auto text-[11px] px-2 py-0.5 rounded font-semibold', pris ? 'bg-white/[0.06] text-dim' : 'bg-green/15 text-green')}>
                    {pris ? 'Déjà pris' : 'Disponible'}
                  </span>
                </div>
                {pris && (
                  <div className="text-[12px] text-dim mt-0.5">
                    Par {v.emprunte_par}
                    {v.retour_prevu_le && ` · retour prévu ${dateHeureFr(v.retour_prevu_le)}`}
                  </div>
                )}
              </button>
            );
          })}
        </div>
      )}

      {vehicule && (
        <div className="grid gap-3 border-t border-white/[0.06] pt-3">
          <label className="grid gap-1 text-[13px] text-dim">
            Kilométrage actuel (compteur) *
            <input inputMode="numeric" value={kmDepart} onChange={(x) => setKmDepart(x.target.value)} className={champ} />
          </label>
          <label className="grid gap-1 text-[13px] text-dim">
            Date et heure de prise *
            <input type="datetime-local" value={prise} onChange={(x) => setPrise(x.target.value)} className={champ} />
          </label>
          <label className="grid gap-1 text-[13px] text-dim">
            Retour prévu
            <input type="datetime-local" value={retour} onChange={(x) => setRetour(x.target.value)} className={champ} />
          </label>
          <label className="grid gap-1 text-[13px] text-dim">
            Pour quoi faire ? (facultatif)
            <input value={motif} onChange={(x) => setMotif(x.target.value)} maxLength={300} placeholder="ex. Achat pièces chez le fournisseur" className={champ} />
          </label>
          <button
            onClick={() => prendre.mutate()}
            disabled={prendre.isPending}
            className={cn('bg-gradient-cta text-text rounded-[10px] text-[15px] font-bold min-h-[48px]', prendre.isPending && 'opacity-40')}
          >
            Je prends le véhicule
          </button>
        </div>
      )}
    </div>
  );
}

export default PageEmpruntVehicule;
