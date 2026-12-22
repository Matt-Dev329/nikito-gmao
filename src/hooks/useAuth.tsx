import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';

export interface UtilisateurMetier {
  id: string;
  email: string;
  nom: string;
  prenom: string;
  trigramme: string | null;
  role_code: 'direction' | 'chef_maintenance' | 'directeur_parc' | 'manager_parc' | 'technicien' | 'staff_operationnel' | 'admin_it' | 'consultation_arcade';
  parc_ids: string[];
  /** Parcs où l'utilisateur est manager principal (badge MGR) */
  parcs_manager_principal: string[];
  /** Autorisé à démarrer / clôturer les tickets de ses parcs sans être technicien */
  peut_intervenir: boolean;
  /** Techniciens : arcade, nikito ou polyvalent */
  profil_technicien?: string | null;
  /** Droit de lecture seule des demandes prestataires de ses parcs (accordé au cas par cas) */
  lecture_demandes_prestataires?: boolean;
  /** Onglet Stats ouvert à ce compte (en plus de Ryad) */
  acces_stats?: boolean;
  /** Suivi des véhicules de la société (Ryad + Matthieu) */
  acces_vehicules?: boolean;
  consentement_gps: boolean;
  tour_vu: boolean;
  /** Déconnexion automatique après N minutes d'inactivité (null : jamais) */
  deconnexion_inactivite_min: number | null;
}

interface AuthContextValue {
  session: Session | null;
  authUser: User | null;
  utilisateur: UtilisateurMetier | null;
  loading: boolean;
  mustChangePassword: boolean;
  signIn: (email: string, password: string) => ReturnType<typeof supabase.auth.signInWithPassword>;
  signOut: () => ReturnType<typeof supabase.auth.signOut>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [utilisateur, setUtilisateur] = useState<UtilisateurMetier | null>(null);
  const [loading, setLoading] = useState(true);
  const [sessionChecked, setSessionChecked] = useState(false);
  const [mustChangePassword, setMustChangePassword] = useState(false);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setAuthUser(data.session?.user ?? null);
      setSessionChecked(true);
    });

    let recoveryDetected = false;

    const { data: listener } = supabase.auth.onAuthStateChange((event, newSession) => {
      if (event === 'PASSWORD_RECOVERY') {
        recoveryDetected = true;
        setMustChangePassword(true);
        if (window.location.pathname !== '/reset-password') {
          window.location.replace('/reset-password');
          return;
        }
      }
      if (event === 'SIGNED_OUT') {
        recoveryDetected = false;
        setMustChangePassword(false);
      }
      if (event === 'SIGNED_IN') {
        if (!recoveryDetected) {
          if (newSession?.user?.user_metadata?.password_must_change) {
            setMustChangePassword(true);
          } else {
            setMustChangePassword(false);
          }
        }
      }
      setSession((prev) => (prev?.access_token === newSession?.access_token ? prev : newSession));
      setAuthUser((prev) => {
        const next = newSession?.user ?? null;
        if (prev?.id === next?.id) return prev;
        return next;
      });
    });

    return () => listener.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!sessionChecked) return;

    if (!authUser?.id) {
      setUtilisateur(null);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);

    supabase
      .from('utilisateurs')
      .select(
        `id, email, nom, prenom, trigramme, consentement_gps, tour_vu, peut_intervenir, profil_technicien, deconnexion_inactivite_min, lecture_demandes_prestataires, acces_stats, acces_vehicules,
         roles!inner(code),
         parcs_utilisateurs(parc_id, est_manager)`
      )
      .eq('auth_user_id', authUser.id)
      .maybeSingle()
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error || !data) {
          setUtilisateur(null);
        } else {
          const d = data as Record<string, unknown>;
          const roles = d.roles as { code: string };
          const pu = d.parcs_utilisateurs as { parc_id: string; est_manager: boolean | null }[];
          setUtilisateur({
            id: d.id as string,
            email: d.email as string,
            nom: d.nom as string,
            prenom: d.prenom as string,
            trigramme: d.trigramme as string | null,
            consentement_gps: d.consentement_gps as boolean,
            tour_vu: (d.tour_vu as boolean) ?? false,
            role_code: roles.code as UtilisateurMetier['role_code'],
            parc_ids: pu.map((p) => p.parc_id),
            parcs_manager_principal: pu.filter((p) => p.est_manager).map((p) => p.parc_id),
            peut_intervenir: (d.peut_intervenir as boolean) ?? false,
            profil_technicien: (d.profil_technicien as string | null) ?? null,
            lecture_demandes_prestataires: (d.lecture_demandes_prestataires as boolean | null) ?? false,
            acces_stats: (d.acces_stats as boolean | null) ?? false,
            acces_vehicules: (d.acces_vehicules as boolean | null) ?? false,
            deconnexion_inactivite_min: (d.deconnexion_inactivite_min as number | null) ?? null,
          });
        }
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [sessionChecked, authUser?.id]);

  const signIn = async (email: string, password: string) => {
    return supabase.auth.signInWithPassword({ email, password });
  };

  const signOut = async () => {
    return supabase.auth.signOut({ scope: 'local' });
  };

  return (
    <AuthContext.Provider value={{ session, authUser, utilisateur, loading, mustChangePassword, signIn, signOut }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within <AuthProvider>');
  return ctx;
}
