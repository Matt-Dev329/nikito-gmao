import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';

export interface EtatOutlook {
  connecte: boolean;
  email: string | null;
  connecte_le: string | null;
}

/** Boîte Outlook connectée par l'utilisateur (envoi des tickets depuis sa vraie adresse) */
export function useMonOutlook() {
  return useQuery({
    queryKey: ['mon-outlook'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('mon_outlook');
      if (error) throw error;
      return (data ?? { connecte: false, email: null, connecte_le: null }) as EtatOutlook;
    },
  });
}
