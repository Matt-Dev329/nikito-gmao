import { useState, useEffect } from 'react';
import { motDePasseValide } from '@/lib/motDePasse';
import { ReglesMotDePasse } from '@/components/auth/ReglesMotDePasse';
import { useAuth } from '@/hooks/useAuth';
import { useFormation } from '@/hooks/useFormation';
import { useToast } from '@/components/ui/ToastProvider';
import { supabase } from '@/lib/supabase';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { getDeviceHash } from '@/lib/deviceFingerprint';
import { cn } from '@/lib/utils';
import { isPlatformAuthenticatorAvailable, registerPasskey } from '@/lib/webauthn';
import { activerPush, desactiverPush, etatPush, type EtatPush } from '@/lib/push';
import { useMonOutlook } from '@/hooks/useMonOutlook';

const roleLabels: Record<string, string> = {
  direction: 'Direction',
  chef_maintenance: 'Chef maintenance',
  directeur_parc: 'Directeur de parc',
  manager_parc: 'Manager parc',
  technicien: 'Technicien',
  staff_operationnel: 'Staff opérationnel',
  consultation_arcade: 'Arcade consultation',
};

export function PageProfil() {
  const { utilisateur } = useAuth();

  const { data: parcsUser } = useQuery({
    queryKey: ['parcs_user_profil', utilisateur?.id],
    queryFn: async () => {
      if (!utilisateur?.parc_ids.length) return [];
      const { data, error } = await supabase
        .from('parcs')
        .select('id, code, nom')
        .in('id', utilisateur.parc_ids)
        .neq('code', 'ECO')
        .order('code');
      if (error) throw error;
      return data ?? [];
    },
    enabled: !!utilisateur?.parc_ids.length,
  });

  if (!utilisateur) {
    return (
      <div className="p-4 md:p-6 md:px-7">
        <div className="text-dim text-sm">Chargement du profil...</div>
      </div>
    );
  }

  return (
    <div className="p-4 md:p-6 md:px-7 max-w-[640px] mx-auto">
      <h1 className="text-xl md:text-[22px] font-semibold mb-1">Mon profil</h1>
      <p className="text-[13px] text-dim mb-6">Informations personnelles et preferences</p>

      <div className="bg-bg-card rounded-2xl p-5 md:p-6 mb-4">
        <div className="flex items-center gap-4 mb-5">
          <div className="w-14 h-14 rounded-full bg-gradient-to-br from-nikito-cyan to-nikito-pink flex items-center justify-center text-xl font-bold text-bg-app flex-shrink-0">
            {utilisateur.prenom[0]}{utilisateur.nom[0]}
          </div>
          <div>
            <div className="text-lg font-semibold">{utilisateur.prenom} {utilisateur.nom}</div>
            <div className="text-[13px] text-dim">{utilisateur.email}</div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <InfoRow label="Role" value={roleLabels[utilisateur.role_code] ?? utilisateur.role_code} />
          {utilisateur.trigramme && <InfoRow label="Trigramme" value={utilisateur.trigramme} />}
          <div className="sm:col-span-2">
            <div className="text-[11px] text-dim uppercase tracking-wider mb-1.5">Parcs assignes</div>
            <div className="flex flex-wrap gap-1.5">
              {parcsUser && parcsUser.length > 0 ? (
                parcsUser.map((p) => (
                  <span
                    key={p.id}
                    className="bg-nikito-cyan/15 text-nikito-cyan px-2.5 py-1 rounded-lg text-xs font-medium"
                  >
                    {p.code} - {p.nom}
                  </span>
                ))
              ) : (
                <span className="text-sm text-faint">Aucun parc assigne</span>
              )}
            </div>
          </div>
        </div>
      </div>

      <SectionNotifications />
      <SectionOutlook />
      <SectionGPS utilisateurId={utilisateur.id} initial={utilisateur.consentement_gps} />
      <SectionPasskeys utilisateurId={utilisateur.id} />
      <SectionAppareils utilisateurId={utilisateur.id} />
      <SectionFormation />
      <SectionMotDePasse />
    </div>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-[11px] text-dim uppercase tracking-wider mb-1">{label}</div>
      <div className="text-sm font-medium">{value}</div>
    </div>
  );
}

const RETOURS_OUTLOOK: Record<string, [string, 'success' | 'error' | 'info']> = {
  ok: ['Boîte Outlook connectée : tes tickets partiront de ton adresse', 'success'],
  refuse: ['Connexion Outlook annulée', 'info'],
  erreur: ['La connexion Outlook a échoué, réessaie', 'error'],
  non_configure: ["La connexion Outlook n'est pas encore activée par l'informatique", 'info'],
};

/** Connexion de la boîte Outlook : les tickets envoyés par mail partent de la vraie adresse */
function SectionOutlook() {
  const toast = useToast();
  const qc = useQueryClient();
  const { data: outlook, isLoading } = useMonOutlook();
  const [enCours, setEnCours] = useState(false);

  // Retour de Microsoft : ?outlook=ok|refuse|erreur|non_configure
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const retour = params.get('outlook');
    if (!retour) return;
    const [texte, type] = RETOURS_OUTLOOK[retour] ?? RETOURS_OUTLOOK.erreur;
    toast[type](texte);
    params.delete('outlook');
    const reste = params.toString();
    window.history.replaceState(null, '', window.location.pathname + (reste ? `?${reste}` : ''));
    qc.invalidateQueries({ queryKey: ['mon-outlook'] });
  }, [toast, qc]);

  const connecter = async () => {
    setEnCours(true);
    try {
      const { data, error } = await supabase.functions.invoke('outlook-connexion', { body: { action: 'url' } });
      if (error) throw error;
      if (!data?.url) throw new Error((data?.error as string) || 'Connexion impossible');
      window.location.href = data.url as string;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Connexion impossible');
      setEnCours(false);
    }
  };

  const deconnecter = async () => {
    setEnCours(true);
    try {
      const { error } = await supabase.functions.invoke('outlook-connexion', { body: { action: 'deconnecter' } });
      if (error) throw error;
      toast.info('Boîte Outlook déconnectée');
      qc.invalidateQueries({ queryKey: ['mon-outlook'] });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Déconnexion impossible');
    } finally {
      setEnCours(false);
    }
  };

  return (
    <div className="bg-bg-card rounded-2xl p-5 md:p-6 mb-4">
      <div className="text-[11px] text-dim uppercase tracking-wider mb-3">Ma boîte mail</div>
      <div className="flex items-center justify-between gap-4">
        <div>
          <div className="text-sm font-medium">Envoyer les tickets depuis mon Outlook</div>
          <div className="text-[12px] text-dim mt-0.5">
            {outlook?.connecte
              ? `Connectée : ${outlook.email ?? 'boîte Outlook'}. Les tickets envoyés par mail partent de ton adresse, photos jointes, et sont rangés dans tes éléments envoyés.`
              : 'Une fois connectée, « Envoyer par mail » sur un ticket part de ta vraie adresse, avec les photos en pièces jointes.'}
          </div>
        </div>
        {!isLoading && (
          <button
            onClick={outlook?.connecte ? deconnecter : connecter}
            disabled={enCours}
            className={cn(
              'px-4 min-h-[44px] rounded-[10px] text-[13px] font-bold flex-shrink-0 disabled:opacity-50',
              outlook?.connecte ? 'bg-white/10 text-dim' : 'bg-gradient-cta text-text'
            )}
          >
            {enCours ? '…' : outlook?.connecte ? 'Déconnecter' : 'Connecter Outlook'}
          </button>
        )}
      </div>
    </div>
  );
}

function SectionNotifications() {
  const toast = useToast();
  const [etat, setEtat] = useState<EtatPush | null>(null);
  const [enCours, setEnCours] = useState(false);

  useEffect(() => {
    etatPush().then(setEtat).catch(() => setEtat('non_supporte'));
  }, []);

  const basculer = async () => {
    setEnCours(true);
    try {
      if (etat === 'actif') {
        await desactiverPush();
        toast.info('Notifications désactivées sur cet appareil');
      } else {
        await activerPush();
        toast.success('Notifications activées sur cet appareil');
      }
      setEtat(await etatPush());
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Impossible d'activer les notifications");
      setEtat(await etatPush().catch(() => 'non_supporte' as const));
    } finally {
      setEnCours(false);
    }
  };

  const actif = etat === 'actif';
  const message: Partial<Record<EtatPush, string>> = {
    non_supporte: 'Ce navigateur ne permet pas les notifications.',
    installer_appli:
      "Sur iPhone / iPad : ajoute d'abord ALBA à l'écran d'accueil (Partager → « Sur l'écran d'accueil »), ouvre-la depuis l'icône, puis reviens ici.",
    refuse:
      'Les notifications sont bloquées pour ALBA dans les réglages du navigateur. Autorise-les dans les réglages du site, puis reviens ici.',
  };

  return (
    <div className="bg-bg-card rounded-2xl p-5 md:p-6 mb-4">
      <div className="text-[11px] text-dim uppercase tracking-wider mb-3">Notifications</div>
      <div className="flex items-center justify-between gap-4">
        <div>
          <div className="text-sm font-medium">Notifications sur cet appareil</div>
          <div className="text-[12px] text-dim mt-0.5">
            Ticket qui t'est assigné, nouvelle commande à traiter, commande validée / livrée / refusée
          </div>
        </div>
        {(etat === 'actif' || etat === 'inactif') && (
          <button
            onClick={basculer}
            disabled={enCours}
            aria-label={actif ? 'Désactiver les notifications' : 'Activer les notifications'}
            className={cn(
              'w-12 h-7 rounded-full relative transition-colors flex-shrink-0',
              actif ? 'bg-nikito-cyan' : 'bg-white/15',
              enCours && 'opacity-50'
            )}
          >
            <span
              className={cn(
                'absolute top-0.5 w-6 h-6 rounded-full bg-white shadow transition-transform',
                actif ? 'translate-x-[22px]' : 'translate-x-0.5'
              )}
            />
          </button>
        )}
      </div>
      {etat && message[etat] && <div className="text-amber text-[12px] mt-3">{message[etat]}</div>}
    </div>
  );
}

function SectionGPS({ utilisateurId, initial }: { utilisateurId: string; initial: boolean }) {
  const toast = useToast();
  // Le contexte d'auth n'expose pas de rafraîchissement : l'état local fait foi.
  const [enabled, setEnabled] = useState(initial);

  const mutation = useMutation({
    mutationFn: async (val: boolean) => {
      const { error } = await supabase
        .from('utilisateurs')
        .update({
          consentement_gps: val,
          consentement_gps_le: new Date().toISOString(),
        })
        .eq('id', utilisateurId);
      if (error) throw error;
    },
  });

  const toggle = () => {
    const precedent = enabled;
    const next = !precedent;
    setEnabled(next);
    mutation.mutate(next, {
      onError: (err) => {
        setEnabled(precedent);
        toast.error(err instanceof Error ? err.message : 'Impossible de modifier le consentement GPS');
      },
    });
  };

  return (
    <div className="bg-bg-card rounded-2xl p-5 md:p-6 mb-4">
      <div className="text-[11px] text-dim uppercase tracking-wider mb-3">Consentement GPS</div>
      <div className="flex items-center justify-between gap-4">
        <div>
          <div className="text-sm font-medium">Localisation pendant les controles</div>
          <div className="text-[12px] text-dim mt-0.5">
            Permet d'enregistrer votre position lors de la validation d'un controle
          </div>
        </div>
        <button
          onClick={toggle}
          disabled={mutation.isPending}
          className={cn(
            'w-12 h-7 rounded-full relative transition-colors flex-shrink-0',
            enabled ? 'bg-nikito-cyan' : 'bg-white/15'
          )}
        >
          <span
            className={cn(
              'absolute top-0.5 w-6 h-6 rounded-full bg-white shadow transition-transform',
              enabled ? 'translate-x-[22px]' : 'translate-x-0.5'
            )}
          />
        </button>
      </div>
      {mutation.isError && (
        <div className="text-red text-xs mt-2">Erreur lors de la mise a jour</div>
      )}
    </div>
  );
}

function SectionPasskeys({ utilisateurId }: { utilisateurId: string }) {
  const queryClient = useQueryClient();
  const [available, setAvailable] = useState(false);
  const [registering, setRegistering] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [deviceName, setDeviceName] = useState('');

  useEffect(() => {
    isPlatformAuthenticatorAvailable().then(setAvailable);
  }, []);

  const { data: passkeys, isLoading } = useQuery({
    queryKey: ['webauthn_credentials', utilisateurId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('webauthn_credentials')
        .select('id, device_name, cree_le, derniere_utilisation, actif')
        .eq('utilisateur_id', utilisateurId)
        .eq('actif', true)
        .order('cree_le', { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase
        .from('webauthn_credentials')
        .delete()
        .eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['webauthn_credentials'] });
    },
  });

  const handleRegister = async () => {
    setRegistering(true);
    setError(null);
    setSuccess(false);

    const name = deviceName.trim() || getDefaultDeviceName();
    const result = await registerPasskey(name);

    setRegistering(false);

    if (result.success) {
      setSuccess(true);
      setDeviceName('');
      queryClient.invalidateQueries({ queryKey: ['webauthn_credentials'] });
      setTimeout(() => setSuccess(false), 3000);
    } else {
      setError(result.error || 'Erreur inconnue');
    }
  };

  if (!available) return null;

  return (
    <div className="bg-bg-card rounded-2xl p-5 md:p-6 mb-4">
      <div className="flex items-center gap-2 mb-3">
        <svg className="w-5 h-5 text-nikito-cyan" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M7.864 4.243A7.5 7.5 0 0119.5 10.5c0 2.92-.556 5.709-1.568 8.268M5.742 6.364A7.465 7.465 0 004.5 10.5a48.667 48.667 0 00-1.116 7.126M12 10.5a.75.75 0 11-1.5 0 .75.75 0 011.5 0zm0 0v5.25m0-5.25H9.75m2.25 0H14.25m-7.5 10.5h10.5a2.25 2.25 0 002.25-2.25v-1.5a2.25 2.25 0 00-2.25-2.25H6.75a2.25 2.25 0 00-2.25 2.25v1.5a2.25 2.25 0 002.25 2.25z" />
        </svg>
        <div className="text-[11px] text-dim uppercase tracking-wider">Accès rapide</div>
      </div>

      <p className="text-[12px] text-dim mb-4 leading-relaxed">
        Connecte-toi sans mot de passe avec Face ID, l'empreinte ou le code de déverrouillage de ce téléphone (ou de cette tablette). À activer sur chaque appareil.
      </p>

      {isLoading && <div className="text-dim text-xs mb-3">Chargement...</div>}

      {passkeys && passkeys.length > 0 && (
        <div className="flex flex-col gap-2 mb-4">
          {passkeys.map((pk) => (
            <div key={pk.id} className="flex items-center gap-3 bg-bg-deep rounded-xl p-3 px-3.5">
              <div className="w-9 h-9 rounded-lg bg-nikito-cyan/10 flex items-center justify-center flex-shrink-0">
                <svg className="w-5 h-5 text-nikito-cyan" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75m-3-7.036A11.959 11.959 0 013.598 6 11.99 11.99 0 003 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285z" />
                </svg>
              </div>
              <div className="flex-1 min-w-0">
                <div className="text-[13px] font-medium truncate">{pk.device_name}</div>
                <div className="text-[11px] text-dim">
                  Ajoute le {new Date(pk.cree_le).toLocaleDateString('fr-FR')}
                  {pk.derniere_utilisation && ` · Utilise le ${new Date(pk.derniere_utilisation).toLocaleDateString('fr-FR')}`}
                </div>
              </div>
              <button
                onClick={() => deleteMutation.mutate(pk.id)}
                disabled={deleteMutation.isPending}
                className="text-[11px] text-red hover:text-red/80 transition-colors flex-shrink-0"
              >
                Supprimer
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="flex flex-col gap-3">
        <input
          type="text"
          value={deviceName}
          onChange={(e) => setDeviceName(e.target.value)}
          placeholder="Nom de l'appareil (ex: iPhone de Matthieu)"
          className="w-full bg-bg-deep border border-white/[0.08] rounded-[10px] p-3 px-3.5 text-text text-[13px] outline-none focus:border-nikito-cyan"
        />
        <button
          onClick={handleRegister}
          disabled={registering}
          className={cn(
            'bg-gradient-cta text-text px-5 py-2.5 rounded-[10px] text-[13px] font-bold min-h-[44px] self-start flex items-center gap-2',
            registering && 'opacity-50 cursor-wait'
          )}
        >
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
          </svg>
          {registering ? 'Enregistrement...' : 'Ajouter cet appareil'}
        </button>
      </div>

      {error && <div className="text-red text-xs mt-2">{error}</div>}
      {success && <div className="text-green text-xs mt-2">Appareil enregistre avec succes</div>}
    </div>
  );
}

function getDefaultDeviceName(): string {
  const ua = navigator.userAgent;
  if (/iPhone/i.test(ua)) return 'iPhone';
  if (/iPad/i.test(ua)) return 'iPad';
  if (/Android/i.test(ua)) return 'Android';
  if (/Mac/i.test(ua)) return 'Mac';
  if (/Windows/i.test(ua)) return 'PC Windows';
  return 'Appareil';
}

function SectionFormation() {
  const { active, toggle } = useFormation();

  return (
    <div className="bg-bg-card rounded-2xl p-5 md:p-6 mb-4">
      <div className="text-[11px] text-dim uppercase tracking-wider mb-3">Formation</div>
      <div className="flex items-center justify-between gap-4">
        <div>
          <div className="text-sm font-medium flex items-center gap-2">
            <svg className="w-4 h-4 text-[#7C3AED]" viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg">
              <path d="M10 2L1 7l9 5 9-5-9-5Z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round"/>
              <path d="M15 9.5v5c0 1.5-2.5 3-5 3s-5-1.5-5-3v-5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
              <path d="M18 7v6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
            </svg>
            Mode Formation
          </div>
          <div className="text-[12px] text-dim mt-0.5">
            Activez pour vous entrainer sur des cas pratiques sans affecter les vraies donnees.
          </div>
        </div>
        <button
          onClick={toggle}
          className={cn(
            'w-12 h-7 rounded-full relative transition-colors flex-shrink-0',
            active ? 'bg-[#7C3AED]' : 'bg-white/15'
          )}
        >
          <span
            className={cn(
              'absolute top-0.5 w-6 h-6 rounded-full bg-white shadow transition-transform',
              active ? 'translate-x-[22px]' : 'translate-x-0.5'
            )}
          />
        </button>
      </div>
    </div>
  );
}

function SectionAppareils({ utilisateurId }: { utilisateurId: string }) {
  const queryClient = useQueryClient();
  const currentHash = getDeviceHash();

  const { data: devices, isLoading } = useQuery({
    queryKey: ['devices_reconnus', utilisateurId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('devices_reconnus')
        .select('id, device_hash, navigateur, derniere_connexion, expire_le, actif')
        .eq('utilisateur_id', utilisateurId)
        .eq('actif', true)
        .order('derniere_connexion', { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });

  const revokeMutation = useMutation({
    mutationFn: async (deviceId: string) => {
      const { error } = await supabase
        .from('devices_reconnus')
        .update({ actif: false })
        .eq('id', deviceId);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['devices_reconnus'] });
    },
  });

  const revokeAllMutation = useMutation({
    mutationFn: async () => {
      const { error } = await supabase
        .from('devices_reconnus')
        .update({ actif: false })
        .eq('utilisateur_id', utilisateurId)
        .neq('device_hash', currentHash);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['devices_reconnus'] });
    },
  });

  const formatRelativeDate = (iso: string) => {
    const diff = Date.now() - new Date(iso).getTime();
    const minutes = Math.floor(diff / 60000);
    if (minutes < 1) return "a l'instant";
    if (minutes < 60) return `il y a ${minutes} min`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `il y a ${hours}h`;
    const days = Math.floor(hours / 24);
    return `il y a ${days}j`;
  };

  const formatExpiry = (iso: string) => {
    return new Date(iso).toLocaleDateString('fr-FR', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
  };

  const browserIcon = (nav: string | null) => {
    const n = (nav || '').toLowerCase();
    if (n.includes('chrome')) return 'Ch';
    if (n.includes('firefox')) return 'Ff';
    if (n.includes('safari')) return 'Sa';
    if (n.includes('edge')) return 'Ed';
    return 'Nv';
  };

  return (
    <div className="bg-bg-card rounded-2xl p-5 md:p-6 mb-4">
      <div className="flex items-center justify-between mb-3">
        <div className="text-[11px] text-dim uppercase tracking-wider">Appareils reconnus</div>
        {devices && devices.length > 1 && (
          <button
            onClick={() => revokeAllMutation.mutate()}
            disabled={revokeAllMutation.isPending}
            className="text-[11px] text-red hover:text-red/80 transition-colors"
          >
            Revoquer tous les autres
          </button>
        )}
      </div>

      {isLoading && <div className="text-dim text-xs">Chargement...</div>}

      {devices && devices.length === 0 && (
        <div className="text-dim text-[13px]">Aucun appareil reconnu</div>
      )}

      <div className="flex flex-col gap-2.5">
        {devices?.map((d) => {
          const isCurrent = d.device_hash === currentHash;
          return (
            <div
              key={d.id}
              className={cn(
                'flex items-center gap-3 bg-bg-deep rounded-xl p-3 px-3.5',
                isCurrent && 'border border-nikito-cyan/20'
              )}
            >
              <div className="w-9 h-9 rounded-lg bg-bg-card flex items-center justify-center text-[11px] font-bold text-nikito-cyan flex-shrink-0">
                {browserIcon(d.navigateur)}
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-[13px] font-medium truncate">{d.navigateur || 'Navigateur inconnu'}</span>
                  {isCurrent && (
                    <span className="bg-nikito-cyan/15 text-nikito-cyan px-2 py-0.5 rounded-md text-[10px] font-semibold flex-shrink-0">
                      Cet appareil
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-dim">
                  {formatRelativeDate(d.derniere_connexion)} · Expire le {formatExpiry(d.expire_le)}
                </div>
              </div>
              {!isCurrent && (
                <button
                  onClick={() => revokeMutation.mutate(d.id)}
                  disabled={revokeMutation.isPending}
                  className="text-[11px] text-red hover:text-red/80 transition-colors flex-shrink-0"
                >
                  Revoquer
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function SectionMotDePasse() {
  const [newPwd, setNewPwd] = useState('');
  const [confirm, setConfirm] = useState('');
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const mismatch = confirm.length > 0 && newPwd !== confirm;
  const canSubmit = motDePasseValide(newPwd) && newPwd === confirm && !submitting;

  const handleSubmit = async () => {
    setSubmitting(true);
    setMsg(null);
    const { error } = await supabase.auth.updateUser({ password: newPwd });
    setSubmitting(false);
    if (error) {
      setMsg({ type: 'err', text: error.message });
    } else {
      setMsg({ type: 'ok', text: 'Mot de passe mis a jour' });
      setNewPwd('');
      setConfirm('');
    }
  };

  return (
    <div className="bg-bg-card rounded-2xl p-5 md:p-6">
      <div className="text-[11px] text-dim uppercase tracking-wider mb-3">Changer mon mot de passe</div>
      <div className="flex flex-col gap-3">
        <div>
          <label className="block text-[11px] text-dim uppercase tracking-wider mb-1.5">
            Nouveau mot de passe
          </label>
          <input
            type="password"
            value={newPwd}
            onChange={(e) => setNewPwd(e.target.value)}
            placeholder="Ex. Nikito2026!"
            className="w-full bg-bg-deep border border-white/[0.08] rounded-[10px] p-3 px-3.5 text-text text-[13px] outline-none focus:border-nikito-cyan"
          />
          {newPwd.length > 0 && <ReglesMotDePasse motDePasse={newPwd} />}
        </div>
        <div>
          <label className="block text-[11px] text-dim uppercase tracking-wider mb-1.5">
            Confirmer
          </label>
          <input
            type="password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            placeholder="Retapez le mot de passe"
            className="w-full bg-bg-deep border border-white/[0.08] rounded-[10px] p-3 px-3.5 text-text text-[13px] outline-none focus:border-nikito-cyan"
          />
          {mismatch && <div className="text-red text-[11px] mt-1">Les mots de passe ne correspondent pas</div>}
        </div>
        <button
          onClick={handleSubmit}
          disabled={!canSubmit}
          className={cn(
            'bg-gradient-cta text-text px-5 py-2.5 rounded-[10px] text-[13px] font-bold min-h-[44px] self-start',
            !canSubmit && 'opacity-40 cursor-not-allowed'
          )}
        >
          {submitting ? 'Mise a jour...' : 'Modifier le mot de passe'}
        </button>
        {msg && (
          <div className={cn('text-xs', msg.type === 'ok' ? 'text-green' : 'text-red')}>
            {msg.text}
          </div>
        )}
      </div>
    </div>
  );
}
