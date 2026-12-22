import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { cn } from '@/lib/utils';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/components/ui/ToastProvider';
import { Logo } from '@/components/ui/Logo';

/**
 * Page ouverte par le QR code collé dans les véhicules : prendre / rendre une voiture de la société.
 * Pas besoin de compte : le QR contient un code secret (?c=…) et la personne tape son nom.
 * Un compte ALBA connecté (ou staff PIN) est reconnu automatiquement.
 */

interface VoitureQr {
  id: string;
  immatriculation: string;
  libelle: string;
  kilometrage: number;
  emprunt_id: string | null;
  emprunte_par: string | null;
  pris_le: string | null;
  km_depart: number | null;
  retour_prevu_le: string | null;
  motif: string | null;
  a_moi: boolean;
  peut_rendre: boolean;
}
interface DonneesQr {
  moi: { id: string; nom: string } | null;
  vehicules: VoitureQr[];
}

const CLE_NOM = 'alba:vehicule_nom';
const champ =
  'w-full bg-bg-deep border border-white/[0.08] rounded-[10px] p-3 text-text text-[15px] outline-none focus:border-nikito-cyan min-h-[48px]';
const dateHeureFr = (d: string) =>
  new Date(d).toLocaleString('fr-FR', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const fmtKm = (n: number) => `${n.toLocaleString('fr-FR')} km`;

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
function lireNom(): string {
  try {
    return localStorage.getItem(CLE_NOM) ?? '';
  } catch {
    return '';
  }
}
function memoriserNom(nom: string) {
  try {
    localStorage.setItem(CLE_NOM, nom.trim());
  } catch {
    /* navigation privée : sans importance */
  }
}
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
  const [params] = useSearchParams();
  const jeton = params.get('c');
  const staff = utilisateur ? null : idStaff();
  const peutCharger = !!utilisateur || !!staff || !!jeton;
  const [nom, setNom] = useState(lireNom);
  const [ouvert, setOuvert] = useState<string | null>(null);

  const { data, isLoading, error } = useQuery({
    queryKey: ['vehicules-qr', utilisateur?.id ?? staff, jeton],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('vehicules_qr', { p_staff_id: staff, p_jeton: jeton });
      if (error) throw error;
      return data as DonneesQr;
    },
    enabled: !loading && peutCharger,
    retry: false,
  });

  const anonyme = !data?.moi;
  const contexte = { staff, jeton, nom: anonyme ? nom : null };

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
        {loading || (peutCharger && isLoading) ? (
          <div className="text-dim text-sm">Chargement…</div>
        ) : !peutCharger || error || !data ? (
          <div className="bg-bg-card rounded-xl border border-white/[0.06] p-5 text-center grid gap-2">
            <div className="text-[15px] font-semibold">Scanne le QR code collé dans le véhicule</div>
            <p className="text-[13px] text-dim">
              {(error as Error | null)?.message ?? 'Ce lien ne permet pas d’accéder aux véhicules.'}
            </p>
          </div>
        ) : (
          <>
            {anonyme ? (
              <label className="bg-bg-card rounded-xl border border-white/[0.06] p-4 grid gap-1 text-[13px] text-dim">
                Ton prénom et ton nom *
                <input
                  value={nom}
                  onChange={(e) => setNom(e.target.value)}
                  onBlur={() => memoriserNom(nom)}
                  maxLength={80}
                  autoComplete="name"
                  placeholder="ex. Marie Dupont"
                  className={champ}
                />
              </label>
            ) : (
              <div className="text-[13px] text-dim">
                Connecté : <b className="text-text">{data.moi!.nom}</b>
              </div>
            )}

            <div className="text-[15px] font-semibold">Choisis le véhicule</div>
            {data.vehicules.length === 0 ? (
              <div className="text-[13px] text-dim">Aucun véhicule enregistré.</div>
            ) : (
              <div className="grid gap-2">
                {data.vehicules.map((v) => (
                  <CarteVehicule
                    key={v.id}
                    v={v}
                    ouvert={ouvert === v.id}
                    onOuvrir={() => setOuvert(ouvert === v.id ? null : v.id)}
                    onFini={() => setOuvert(null)}
                    contexte={contexte}
                  />
                ))}
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}

interface Contexte {
  staff: string | null;
  jeton: string | null;
  /** Nom tapé (personne sans compte) ; null si compte connecté */
  nom: string | null;
}

function CarteVehicule({
  v,
  ouvert,
  onOuvrir,
  onFini,
  contexte,
}: {
  v: VoitureQr;
  ouvert: boolean;
  onOuvrir: () => void;
  onFini: () => void;
  contexte: Contexte;
}) {
  const pris = !!v.emprunt_id;
  const cliquable = !pris || v.peut_rendre;
  return (
    <div
      className={cn(
        'rounded-xl border transition-colors',
        ouvert ? 'border-nikito-cyan bg-nikito-cyan/[0.06]' : v.a_moi ? 'border-nikito-violet/50 bg-bg-card' : 'border-white/[0.08] bg-bg-card'
      )}
    >
      <button onClick={onOuvrir} disabled={!cliquable} className="w-full text-left p-3 min-h-[56px]">
        <div className="flex items-center gap-2">
          <span className="font-mono font-bold">{v.immatriculation}</span>
          <span className="text-[13px] text-dim">{v.libelle}</span>
          <span
            className={cn(
              'ml-auto text-[11px] px-2 py-0.5 rounded font-semibold',
              pris ? 'bg-nikito-violet/15 text-nikito-violet' : 'bg-green/15 text-green'
            )}
          >
            {pris ? (v.a_moi ? 'Chez toi' : 'Emprunté') : 'Disponible'}
          </span>
        </div>
        {pris && (
          <div className="text-[12px] text-dim mt-0.5">
            Par {v.emprunte_par}
            {v.pris_le && ` depuis ${dateHeureFr(v.pris_le)}`}
            {v.retour_prevu_le && ` · retour prévu ${dateHeureFr(v.retour_prevu_le)}`}
          </div>
        )}
        {cliquable && !ouvert && (
          <div className="text-[12px] text-nikito-cyan font-semibold mt-1">{pris ? 'Je rends ce véhicule →' : 'Je prends ce véhicule →'}</div>
        )}
      </button>
      {ouvert && (pris ? <FormRendre v={v} contexte={contexte} onFini={onFini} /> : <FormPrendre v={v} contexte={contexte} onFini={onFini} />)}
    </div>
  );
}

function verifierNom(contexte: Contexte) {
  if (contexte.nom !== null && contexte.nom.trim().length < 3) throw new Error('Indique ton prénom et ton nom en haut de la page');
  if (contexte.nom) memoriserNom(contexte.nom);
}

function FormPrendre({ v, contexte, onFini }: { v: VoitureQr; contexte: Contexte; onFini: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [kmDepart, setKmDepart] = useState(v.kilometrage > 0 ? String(v.kilometrage) : '');
  const [prise, setPrise] = useState(() => versLocal(new Date()));
  const [retour, setRetour] = useState('');
  const [motif, setMotif] = useState('');

  const prendre = useMutation({
    mutationFn: async () => {
      verifierNom(contexte);
      const k = entier(kmDepart);
      if (k == null) throw new Error('Indique le kilométrage affiché au compteur');
      if (k < v.kilometrage) throw new Error(`Le dernier relevé est de ${fmtKm(v.kilometrage)} : vérifie le compteur`);
      const { error } = await supabase.rpc('prendre_vehicule', {
        p_vehicule_id: v.id,
        p_km: k,
        p_pris_le: depuisLocal(prise),
        p_retour_prevu_le: depuisLocal(retour),
        p_motif: motif.trim() || null,
        p_staff_id: contexte.staff,
        p_jeton: contexte.jeton,
        p_nom: contexte.nom,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success('C’est noté, bonne route !');
      qc.invalidateQueries({ queryKey: ['vehicules-qr'] });
      onFini();
    },
    onError: (x) => toast.error((x as Error).message),
  });

  return (
    <div className="grid gap-3 border-t border-white/[0.06] p-3">
      <label className="grid gap-1 text-[13px] text-dim">
        Kilométrage au compteur *
        <input inputMode="numeric" value={kmDepart} onChange={(x) => setKmDepart(x.target.value)} placeholder="ex. 45 320" className={champ} />
      </label>
      <label className="grid gap-1 text-[13px] text-dim">
        Date et heure de prise *
        <input type="datetime-local" value={prise} onChange={(x) => setPrise(x.target.value)} className={champ} />
      </label>
      <label className="grid gap-1 text-[13px] text-dim">
        Retour prévu (laisse vide si tu ne sais pas)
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
  );
}

function FormRendre({ v, contexte, onFini }: { v: VoitureQr; contexte: Contexte; onFini: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [kmRetour, setKmRetour] = useState('');
  const [probleme, setProbleme] = useState('');
  const depart = v.km_depart ?? 0;

  const rendre = useMutation({
    mutationFn: async () => {
      verifierNom(contexte);
      const k = entier(kmRetour);
      if (k == null) throw new Error('Indique le kilométrage affiché au compteur');
      if (k < depart) throw new Error(`Le kilométrage ne peut pas être inférieur au départ (${fmtKm(depart)})`);
      const { error } = await supabase.rpc('rendre_vehicule', {
        p_emprunt_id: v.emprunt_id!,
        p_km: k,
        p_probleme: probleme.trim() || null,
        p_staff_id: contexte.staff,
        p_jeton: contexte.jeton,
        p_nom: contexte.nom,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success('Véhicule rendu, merci !');
      qc.invalidateQueries({ queryKey: ['vehicules-qr'] });
      onFini();
    },
    onError: (x) => toast.error((x as Error).message),
  });

  return (
    <div className="grid gap-3 border-t border-white/[0.06] p-3">
      {depart > 0 && <div className="text-[13px] text-dim">Kilométrage au départ : {fmtKm(depart)}</div>}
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

export default PageEmpruntVehicule;
