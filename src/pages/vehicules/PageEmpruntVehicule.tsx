import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { cn } from '@/lib/utils';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/components/ui/ToastProvider';
import { Logo } from '@/components/ui/Logo';

/**
 * Page ouverte par le QR code collé dans les véhicules : un formulaire simple pour prendre
 * ou rendre une voiture (nom, prénom, motif, dates, kilométrage, photos avant / après).
 * Pas besoin de compte : le QR contient un code secret (?c=…). Un compte connecté est reconnu.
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
  a_moi: boolean;
  peut_rendre: boolean;
}
interface DonneesQr {
  moi: { id: string; nom: string } | null;
  vehicules: VoitureQr[];
}
type Sens = 'prendre' | 'rendre';

const CLE_IDENTITE = 'alba:vehicule_identite';
const MAX_PHOTOS = 6;
const champ =
  'w-full bg-bg-deep border border-white/[0.08] rounded-[10px] p-3 text-text text-[15px] outline-none focus:border-nikito-cyan min-h-[48px]';
const etiquette = 'grid gap-1 text-[13px] text-dim';
const dateHeureFr = (d: string) =>
  new Date(d).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const fmtKm = (n: number) => `${n.toLocaleString('fr-FR')} km`;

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
function lireIdentite(): { prenom: string; nom: string } {
  try {
    const v = JSON.parse(localStorage.getItem(CLE_IDENTITE) ?? 'null');
    return { prenom: v?.prenom ?? '', nom: v?.nom ?? '' };
  } catch {
    return { prenom: '', nom: '' };
  }
}
function memoriserIdentite(prenom: string, nom: string) {
  try {
    localStorage.setItem(CLE_IDENTITE, JSON.stringify({ prenom: prenom.trim(), nom: nom.trim() }));
  } catch {
    /* navigation privée : sans importance */
  }
}

/** Réduit une photo (1600 px max, JPEG) avant l'envoi */
function compresser(fichier: File): Promise<Blob> {
  return new Promise((resolve) => {
    const img = new Image();
    const url = URL.createObjectURL(fichier);
    img.onload = () => {
      URL.revokeObjectURL(url);
      const ratio = Math.min(1, 1600 / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * ratio);
      canvas.height = Math.round(img.height * ratio);
      const ctx = canvas.getContext('2d');
      if (!ctx) return resolve(fichier);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      canvas.toBlob((b) => resolve(b ?? fichier), 'image/jpeg', 0.8);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(fichier);
    };
    img.src = url;
  });
}

async function envoyerPhotos(empruntId: string, moment: 'avant' | 'apres', photos: File[], jeton: string | null) {
  const form = new FormData();
  form.append('emprunt_id', empruntId);
  form.append('moment', moment);
  if (jeton) form.append('jeton', jeton);
  for (const [i, p] of photos.entries()) form.append('photos', await compresser(p), `photo_${i}.jpg`);
  const { error } = await supabase.functions.invoke('photo-vehicule', { body: form });
  if (error) throw new Error('Le formulaire est enregistré, mais les photos n’ont pas pu être envoyées');
}

export function PageEmpruntVehicule() {
  const { utilisateur, loading } = useAuth();
  const [params] = useSearchParams();
  const jeton = params.get('c');
  const staff = utilisateur ? null : idStaff();
  const peutCharger = !!utilisateur || !!staff || !!jeton;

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

  const [sens, setSens] = useState<Sens>('prendre');
  // Si la personne connectée a déjà une voiture, on ouvre directement « Je rends »
  useEffect(() => {
    if (data?.vehicules.some((v) => v.a_moi)) setSens('rendre');
  }, [data]);

  return (
    <div className="min-h-screen bg-transparent text-text">
      <header className="px-5 py-4 bg-bg-sidebar flex items-center gap-3 border-b border-white/[0.06]">
        <Logo size="md" withText={false} />
        <div className="flex-1">
          <div className="text-[11px] text-dim tracking-[1.4px] uppercase">Véhicules Nikito</div>
          <div className="text-base font-semibold text-gradient-logo">Emprunt d’un véhicule</div>
        </div>
      </header>

      <main className="max-w-[560px] mx-auto p-4 grid gap-4">
        {loading || (peutCharger && isLoading) ? (
          <div className="text-dim text-sm">Chargement…</div>
        ) : !peutCharger || error || !data ? (
          <div className="bg-bg-card rounded-xl border border-white/[0.06] p-5 text-center grid gap-2">
            <div className="text-[15px] font-semibold">Scanne le QR code collé dans le véhicule</div>
            <p className="text-[13px] text-dim">{(error as Error | null)?.message ?? 'Ce lien ne permet pas d’accéder aux véhicules.'}</p>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-1 bg-bg-card rounded-xl p-1 border border-white/[0.06]">
              {(
                [
                  ['prendre', 'Je prends une voiture'],
                  ['rendre', 'Je rends une voiture'],
                ] as const
              ).map(([cle, texte]) => (
                <button
                  key={cle}
                  onClick={() => setSens(cle)}
                  className={cn(
                    'rounded-lg text-[14px] min-h-[48px] font-semibold',
                    sens === cle ? 'bg-gradient-cta text-text' : 'text-dim'
                  )}
                >
                  {texte}
                </button>
              ))}
            </div>
            <Formulaire key={sens} sens={sens} donnees={data} staff={staff} jeton={jeton} onFini={() => setSens('prendre')} />
          </>
        )}
      </main>
    </div>
  );
}

function Formulaire({
  sens,
  donnees,
  staff,
  jeton,
  onFini,
}: {
  sens: Sens;
  donnees: DonneesQr;
  staff: string | null;
  jeton: string | null;
  onFini: () => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const anonyme = !donnees.moi;
  const choix = sens === 'prendre' ? donnees.vehicules.filter((v) => !v.emprunt_id) : donnees.vehicules.filter((v) => v.peut_rendre);
  const parDefaut = sens === 'rendre' ? choix.find((v) => v.a_moi)?.id ?? '' : '';

  const [vehiculeId, setVehiculeId] = useState(parDefaut);
  const [prenom, setPrenom] = useState(() => lireIdentite().prenom);
  const [nom, setNom] = useState(() => lireIdentite().nom);
  const [motif, setMotif] = useState('');
  const [dateEmprunt, setDateEmprunt] = useState(() => versLocal(new Date()));
  const [dateRetour, setDateRetour] = useState('');
  const [kmSaisi, setKmSaisi] = useState('');
  const [probleme, setProbleme] = useState('');
  const [photos, setPhotos] = useState<File[]>([]);
  const [apercus, setApercus] = useState<string[]>([]);

  const vehicule = choix.find((v) => v.id === vehiculeId) ?? null;

  useEffect(() => {
    if (sens === 'prendre' && vehicule && vehicule.kilometrage > 0) setKmSaisi(String(vehicule.kilometrage));
  }, [sens, vehicule]);
  useEffect(() => {
    const urls = photos.map((p) => URL.createObjectURL(p));
    setApercus(urls);
    return () => urls.forEach((u) => URL.revokeObjectURL(u));
  }, [photos]);

  const ajouterPhotos = (liste: FileList | null) => {
    if (!liste) return;
    setPhotos((p) => [...p, ...Array.from(liste).filter((f) => f.type.startsWith('image/'))].slice(0, MAX_PHOTOS));
  };

  const valider = useMutation({
    mutationFn: async () => {
      if (!vehicule) throw new Error('Choisis la voiture');
      const nomComplet = `${prenom.trim()} ${nom.trim()}`.trim();
      if (anonyme && (prenom.trim().length < 1 || nom.trim().length < 1)) throw new Error('Indique ton nom et ton prénom');
      const k = entier(kmSaisi);
      if (k == null) throw new Error('Indique le kilométrage affiché au compteur');
      if (photos.length === 0) throw new Error(sens === 'prendre' ? 'Ajoute au moins une photo du véhicule avant le départ' : 'Ajoute au moins une photo du véhicule au retour');
      if (anonyme) memoriserIdentite(prenom, nom);

      if (sens === 'prendre') {
        if (k < vehicule.kilometrage) throw new Error(`Le dernier relevé est de ${fmtKm(vehicule.kilometrage)} : vérifie le compteur`);
        const { data, error } = await supabase.rpc('prendre_vehicule', {
          p_vehicule_id: vehicule.id,
          p_km: k,
          p_pris_le: depuisLocal(dateEmprunt),
          p_retour_prevu_le: depuisLocal(dateRetour),
          p_motif: motif.trim() || null,
          p_staff_id: staff,
          p_jeton: jeton,
          p_nom: anonyme ? nomComplet : null,
        });
        if (error) throw error;
        await envoyerPhotos(data as string, 'avant', photos, jeton);
      } else {
        const depart = vehicule.km_depart ?? 0;
        if (k < depart) throw new Error(`Le kilométrage d’arrivée ne peut pas être inférieur au départ (${fmtKm(depart)})`);
        const { error } = await supabase.rpc('rendre_vehicule', {
          p_emprunt_id: vehicule.emprunt_id!,
          p_km: k,
          p_probleme: probleme.trim() || null,
          p_staff_id: staff,
          p_jeton: jeton,
          p_nom: anonyme ? nomComplet : null,
        });
        if (error) throw error;
        await envoyerPhotos(vehicule.emprunt_id!, 'apres', photos, jeton);
      }
    },
    onSuccess: () => {
      toast.success(sens === 'prendre' ? 'C’est noté, bonne route !' : 'Véhicule rendu, merci !');
      qc.invalidateQueries({ queryKey: ['vehicules-qr'] });
      onFini();
    },
    onError: (x) => {
      toast.error((x as Error).message);
      qc.invalidateQueries({ queryKey: ['vehicules-qr'] });
    },
  });

  return (
    <div className="bg-bg-card rounded-xl border border-white/[0.06] p-4 grid gap-3">
      <div className={etiquette}>
        Voiture *
        <div className="grid gap-1.5">
          {donnees.vehicules.map((v) => {
            const empruntee = !!v.emprunt_id;
            const possible = choix.some((c) => c.id === v.id);
            const choisie = vehiculeId === v.id;
            return (
              <button
                key={v.id}
                type="button"
                disabled={!possible}
                onClick={() => setVehiculeId(v.id)}
                className={cn(
                  'text-left rounded-[10px] border px-3 py-2 min-h-[52px] transition-colors',
                  choisie ? 'border-nikito-cyan bg-nikito-cyan/10' : 'border-white/[0.08] bg-bg-deep',
                  !possible && 'opacity-45'
                )}
              >
                <div className="flex items-center gap-2">
                  <span className={cn('w-4 h-4 rounded-full border-2 flex-shrink-0', choisie ? 'border-nikito-cyan bg-nikito-cyan' : 'border-white/[0.25]')} />
                  <span className="font-mono font-bold text-text text-[14px]">{v.immatriculation}</span>
                  <span className="text-[13px] text-dim truncate">{v.libelle}</span>
                  <span
                    className={cn(
                      'ml-auto text-[11px] px-2 py-0.5 rounded font-semibold whitespace-nowrap',
                      empruntee ? 'bg-nikito-violet/15 text-nikito-violet' : 'bg-green/15 text-green'
                    )}
                  >
                    {empruntee ? 'Empruntée' : 'Disponible'}
                  </span>
                </div>
                {empruntee && (
                  <div className="text-[12px] text-dim mt-0.5 pl-6">
                    Par {v.emprunte_par}
                    {v.pris_le && ` depuis le ${dateHeureFr(v.pris_le)}`}
                    {v.retour_prevu_le ? ` · retour prévu ${dateHeureFr(v.retour_prevu_le)}` : ' · retour non précisé'}
                  </div>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {anonyme ? (
        <div className="grid grid-cols-2 gap-2">
          <label className={etiquette}>
            Nom *
            <input value={nom} onChange={(e) => setNom(e.target.value)} maxLength={40} autoComplete="family-name" className={champ} />
          </label>
          <label className={etiquette}>
            Prénom *
            <input value={prenom} onChange={(e) => setPrenom(e.target.value)} maxLength={40} autoComplete="given-name" className={champ} />
          </label>
        </div>
      ) : (
        <div className="text-[13px] text-dim">
          Connecté : <b className="text-text">{donnees.moi!.nom}</b>
        </div>
      )}

      {sens === 'prendre' ? (
        <>
          <label className={etiquette}>
            Motif de l’emprunt
            <input value={motif} onChange={(e) => setMotif(e.target.value)} maxLength={300} placeholder="ex. Achat pièces, livraison parc…" className={champ} />
          </label>
          <label className={etiquette}>
            Date d’emprunt *
            <input type="datetime-local" value={dateEmprunt} onChange={(e) => setDateEmprunt(e.target.value)} className={champ} />
          </label>
          <label className={etiquette}>
            Date de retour prévue
            <input type="datetime-local" value={dateRetour} onChange={(e) => setDateRetour(e.target.value)} className={champ} />
          </label>
          <label className={etiquette}>
            Kilométrage au départ *
            <input inputMode="numeric" value={kmSaisi} onChange={(e) => setKmSaisi(e.target.value)} placeholder="ex. 45 320" className={champ} />
          </label>
        </>
      ) : (
        <>
          <label className={etiquette}>
            Kilométrage à l’arrivée *
            <input inputMode="numeric" value={kmSaisi} onChange={(e) => setKmSaisi(e.target.value)} placeholder="ex. 45 480" className={champ} />
          </label>
          <label className={etiquette}>
            Un souci ? (rayure, voyant allumé, plein à faire…)
            <textarea value={probleme} onChange={(e) => setProbleme(e.target.value)} rows={2} maxLength={1000} className={cn(champ, 'resize-y')} />
          </label>
        </>
      )}

      <div className={etiquette}>
        {sens === 'prendre' ? 'Photos avant le départ *' : 'Photos au retour *'}
        <span className="text-[12px] text-faint">Fais le tour de la voiture : avant, arrière, côtés, compteur ({MAX_PHOTOS} max).</span>
        <div className="flex flex-wrap gap-2 mt-1">
          {apercus.map((u, i) => (
            <div key={u} className="relative">
              <img src={u} alt={`Photo ${i + 1}`} className="w-20 h-20 object-cover rounded-lg border border-white/[0.08]" />
              <button
                onClick={() => setPhotos((p) => p.filter((_, j) => j !== i))}
                className="absolute -top-2 -right-2 w-7 h-7 rounded-full bg-bg-deep border border-white/[0.15] text-text text-[14px]"
                aria-label="Retirer la photo"
              >
                ×
              </button>
            </div>
          ))}
          {photos.length < MAX_PHOTOS && (
            <label className="w-20 h-20 rounded-lg border border-dashed border-white/[0.2] flex flex-col items-center justify-center text-[12px] text-dim cursor-pointer">
              <span className="text-[22px] leading-none">📷</span>
              Ajouter
              <input
                type="file"
                accept="image/*"
                capture="environment"
                multiple
                className="hidden"
                onChange={(e) => {
                  ajouterPhotos(e.target.files);
                  e.target.value = '';
                }}
              />
            </label>
          )}
        </div>
      </div>

      <button
        onClick={() => valider.mutate()}
        disabled={valider.isPending}
        className={cn('bg-gradient-cta text-text rounded-[10px] text-[15px] font-bold min-h-[52px] mt-1', valider.isPending && 'opacity-40')}
      >
        {valider.isPending ? 'Envoi…' : sens === 'prendre' ? 'Valider le départ' : 'Valider le retour'}
      </button>
    </div>
  );
}

export default PageEmpruntVehicule;
