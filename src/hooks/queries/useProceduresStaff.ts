import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/hooks/useAuth';
import type { Procedure } from '@/pages/procedures/VueProcedure';

function staffSession(): { userId: string | null } {
  try {
    const s = JSON.parse(sessionStorage.getItem('staff_session') ?? 'null');
    return { userId: s?.utilisateur?.utilisateur_id ?? s?.utilisateur?.id ?? null };
  } catch {
    return { userId: null };
  }
}

/** Liste des procédures d'un parc pour le staff PIN (lecture seule, via RPC) */
export function useProceduresStaff(parcId: string | null | undefined) {
  const { utilisateur } = useAuth();
  const userId = utilisateur?.id ?? staffSession().userId;
  return useQuery({
    queryKey: ['procedures-staff', userId, parcId],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('procedures_staff', { p_utilisateur: userId, p_parc: parcId });
      if (error) throw error;
      return (data ?? []) as Procedure[];
    },
    enabled: !!userId && !!parcId,
    staleTime: 5 * 60_000,
  });
}

