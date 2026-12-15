import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/hooks/useAuth';
import { useEffectiveRole } from '@/hooks/useViewAs';

// Module « Commander » : catalogue activités → produits, panier, commandes.
// Tables : commande_activites, commande_produits, commandes, commande_lignes.

export type StatutCommande = 'demandee' | 'validee' | 'commandee' | 'livree' | 'refusee' | 'annulee';

export const STATUTS_COMMANDE: Record<StatutCommande, { label: string; tone: 'cyan' | 'amber' | 'green' | 'red' | 'dim' }> = {
  demandee: { label: 'Demandée', tone: 'amber' },
  validee: { label: 'Validée', tone: 'cyan' },
  commandee: { label: 'Commandée', tone: 'cyan' },
  livree: { label: 'Livrée', tone: 'green' },
  refusee: { label: 'Refusée', tone: 'red' },
  annulee: { label: 'Annulée', tone: 'dim' },
};

export interface ActiviteCommande {
  id: string;
  nom: string;
  description: string | null;
  ordre: number;
  actif: boolean;
  /** Parcs qui voient l'activité (vide = tous les parcs) */
  parc_ids: string[];
  /** Commandes de cette activité envoyées directement, sans validation (ex. Arcade) */
  sans_validation?: boolean;
  /** Personnes qui reçoivent ces commandes directes (chef d'équipe en copie) */
  destinataire_ids?: string[];
}

export interface ProduitCommande {
  id: string;
  activite_id: string;
  nom: string;
  reference: string | null;
  description: string | null;
  unite: string;
  prix_unitaire: number | null;
  photo_url: string | null;
  /** Pièce du stock alimentée à la livraison (créée automatiquement si vide) */
  piece_id: string | null;
  /** Classement facultatif à l'intérieur de l'activité (ex. Requilleuse EDGE String) */
  categorie: string | null;
  sous_categorie: string | null;
  ordre: number;
  actif: boolean;
  /** Parcs qui voient le produit (vide = tous les parcs) */
  parc_ids: string[];
}

/** Produit commandable pour ce parc (produit et activité ouverts à ce parc). */
export function disponiblePourParc(produit: ProduitCommande, activite: ActiviteCommande | undefined, parcId: string): boolean {
  const ouvert = (ids: string[] | undefined) => !ids?.length || ids.includes(parcId);
  return ouvert(produit.parc_ids) && ouvert(activite?.parc_ids);
}

export interface LigneCommande {
  id: string;
  produit_id: string | null;
  activite_nom: string | null;
  produit_nom: string;
  reference: string | null;
  unite: string;
  quantite: number;
  prix_unitaire: number | null;
  /** Article hors catalogue (commande spécifique) */
  specifique: boolean;
  lien: string | null;
}

export interface Commande {
  id: string;
  numero: string;
  statut: StatutCommande;
  commentaire: string | null;
  motif_refus: string | null;
  total_estime: number | null;
  cree_le: string;
  traitee_le: string | null;
  demandeur_id: string;
  /** Commande directe (activité sans validation, ex. Arcade) */
  directe?: boolean;
  demandeur: { prenom: string; nom: string } | null;
  parc: { code: string; nom: string } | null;
  commande_lignes: LigneCommande[];
}

/** Gestionnaire des commandes = gère le catalogue et reçoit les demandes. */
export function useEstGestionnaireCommandes() {
  const { utilisateur } = useAuth();
  return useQuery({
    queryKey: ['commandes', 'est-gestionnaire', utilisateur?.id],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('est_gestionnaire_commandes');
      // Module pas encore installé en base → simplement pas gestionnaire
      if (error) return false;
      return data === true;
    },
    enabled: !!utilisateur,
    staleTime: 5 * 60_000,
    retry: false,
  });
}

/**
 * Accès à l'onglet Commander : gestionnaire, ou rôle explicitement ouvert dans
 * le feature flag `commandes`. Contrairement à hasAccess(), un flag absent
 * ou pas encore chargé ferme l'accès (module en cours de mise en place).
 */
export function useAccesCommandes() {
  const { utilisateur } = useAuth();
  // « Voir en tant que » : on applique les droits du rôle simulé
  const role = useEffectiveRole(utilisateur?.role_code ?? 'staff_operationnel');
  const vueSimulee = !!utilisateur && role !== utilisateur.role_code;
  const gestionnaire = useEstGestionnaireCommandes();
  const flag = useQuery({
    queryKey: ['feature_flags', 'commandes'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('feature_flags')
        .select('actif_global, roles_autorises')
        .eq('feature_code', 'commandes')
        .maybeSingle();
      if (error) return null;
      return data as { actif_global: boolean; roles_autorises: string[] } | null;
    },
    enabled: !!utilisateur,
    staleTime: 60_000,
  });

  // Le staff opérationnel n'a jamais accès aux commandes
  const estStaff = role === 'staff_operationnel';
  const parRole = !!utilisateur && !estStaff && !!flag.data?.actif_global && flag.data.roles_autorises.includes(role);
  const estGestionnaire = !estStaff && !vueSimulee && gestionnaire.data === true;

  return {
    peutCommander: estGestionnaire || parRole,
    estGestionnaire,
    /** « Gérer le catalogue » : réservé au rôle Chef d'équipe (chef_maintenance), aligné sur la RLS */
    peutGererCatalogue: role === 'chef_maintenance',
    isLoading: gestionnaire.isLoading || flag.isLoading,
  };
}

export function useCatalogueCommandes(inclureInactifs = false) {
  return useQuery({
    queryKey: ['commandes', 'catalogue', inclureInactifs],
    queryFn: async () => {
      let qa = supabase.from('commande_activites').select('*').order('ordre').order('nom');
      if (!inclureInactifs) qa = qa.eq('actif', true);

      // L'API renvoie au plus 1 000 lignes par requête : on charge les produits par pages.
      const PAGE = 1000;
      const produits: ProduitCommande[] = [];
      for (let debut = 0; ; debut += PAGE) {
        let qp = supabase
          .from('commande_produits')
          .select('*')
          .order('ordre')
          .order('nom')
          .order('id')
          .range(debut, debut + PAGE - 1);
        if (!inclureInactifs) qp = qp.eq('actif', true);
        const { data, error } = await qp;
        if (error) throw error;
        produits.push(...((data ?? []) as ProduitCommande[]));
        if (!data || data.length < PAGE) break;
      }

      const a = await qa;
      if (a.error) throw a.error;
      const activites = (a.data ?? []) as ActiviteCommande[];
      // Une activité masquée masque aussi ses produits (la commande les refuserait)
      const idsActives = new Set(activites.map((x) => x.id));
      return {
        activites,
        produits: inclureInactifs ? produits : produits.filter((p) => idsActives.has(p.activite_id)),
      };
    },
  });
}

export const SELECT_COMMANDE = `id, numero, statut, commentaire, motif_refus, total_estime, cree_le, traitee_le, demandeur_id, directe,
  demandeur:utilisateurs!commandes_demandeur_id_fkey(prenom, nom),
  parc:parcs(code, nom),
  commande_lignes(id, produit_id, activite_nom, produit_nom, reference, unite, quantite, prix_unitaire, specifique, lien)`;

/** Mes commandes (demandeur), toutes (gestionnaire) ou commandes directes à préparer (destinataires). */
export function useCommandes(portee: 'miennes' | 'toutes' | 'a_preparer') {
  const { utilisateur } = useAuth();
  return useQuery({
    queryKey: ['commandes', 'liste', portee, utilisateur?.id],
    queryFn: async () => {
      let q = supabase.from('commandes').select(SELECT_COMMANDE).order('cree_le', { ascending: false }).limit(200);
      if (portee === 'miennes' && utilisateur) q = q.eq('demandeur_id', utilisateur.id);
      if (portee === 'a_preparer') q = q.eq('directe', true);
      const { data, error } = await q;
      if (error) throw error;
      return (data ?? []) as unknown as Commande[];
    },
    enabled: !!utilisateur,
    refetchInterval: 60_000,
  });
}

export function usePasserCommande() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (params: {
      parcId: string;
      lignes: Array<{ produit_id: string; quantite: number }>;
      commentaire: string;
    }) => {
      const { data, error } = await supabase.rpc('passer_commande', {
        p_parc_id: params.parcId,
        p_lignes: params.lignes,
        p_commentaire: params.commentaire || null,
      });
      if (error) throw error;
      // numero_directe : articles des activités sans validation (ex. Arcade), partis à part
      return data as { id: string; numero: string; numero_directe?: string };
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['commandes'] }),
  });
}

/** Commande d'un article qui n'est pas au catalogue (ajouté au catalogue à la validation). */
export function usePasserCommandeSpecifique() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (params: {
      parcId: string;
      activiteId: string;
      designation: string;
      quantite: number;
      unite: string;
      reference: string;
      lien: string;
      commentaire: string;
    }) => {
      const { data, error } = await supabase.rpc('passer_commande_specifique', {
        p_parc_id: params.parcId,
        p_activite_id: params.activiteId,
        p_designation: params.designation,
        p_quantite: params.quantite,
        p_unite: params.unite || null,
        p_reference: params.reference || null,
        p_lien: params.lien || null,
        p_commentaire: params.commentaire || null,
      });
      if (error) throw error;
      // directe : activité sans validation (ex. Arcade), envoyée tout de suite
      return data as { id: string; numero: string; directe?: boolean };
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['commandes'] }),
  });
}

/** Chef d'équipe : modifie la commande d'un autre (la nouvelle version remplace l'ancienne). */
export function useModifierCommande() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      commandeId,
      lignes,
    }: {
      commandeId: string;
      lignes: Array<{ ligne_id?: string; produit_id?: string; quantite: number }>;
    }) => {
      const { data, error } = await supabase.rpc('modifier_commande', { p_commande_id: commandeId, p_lignes: lignes });
      if (error) throw error;
      return data as { id: string; numero: string };
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['commandes'] }),
  });
}

export function useAnnulerCommande() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (commandeId: string) => {
      const { error } = await supabase.rpc('annuler_commande', { p_commande_id: commandeId });
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['commandes'] }),
  });
}

/** Chef d'équipe : supprime (annule) la commande de n'importe qui, tant qu'elle n'est pas livrée. */
export function useSupprimerCommande() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, motif }: { id: string; motif?: string }) => {
      const { error } = await supabase.rpc('supprimer_commande', { p_commande_id: id, p_motif: motif?.trim() || null });
      if (error) throw error;
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ['commandes'] }),
  });
}

/** Le demandeur confirme la réception de sa commande (entrée en stock automatique). */
/** Destinataire des commandes directes d'au moins une activité (ex. techniciens Arcade) */
export function useEstDestinataireCommandes() {
  const { utilisateur } = useAuth();
  return useQuery({
    queryKey: ['commandes', 'est-destinataire', utilisateur?.id],
    queryFn: async () => {
      const { count, error } = await supabase
        .from('commande_activites')
        .select('id', { count: 'exact', head: true })
        .contains('destinataire_ids', [utilisateur!.id]);
      if (error) return false;
      return (count ?? 0) > 0;
    },
    enabled: !!utilisateur,
    staleTime: 5 * 60_000,
  });
}

/** Commande directe : « commandée » puis « livrée » par ses destinataires (RPC avancer_commande_directe) */
export function useAvancerCommandeDirecte() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, statut }: { id: string; statut: 'commandee' | 'livree' }) => {
      const { error } = await supabase.rpc('avancer_commande_directe', { p_commande_id: id, p_statut: statut });
      if (error) throw error;
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ['commandes'] }),
  });
}

export function useMarquerCommandeLivree() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (commandeId: string) => {
      const { error } = await supabase.rpc('marquer_commande_livree', { p_commande_id: commandeId });
      if (error) throw error;
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ['commandes'] });
      qc.invalidateQueries({ queryKey: ['pieces_detachees'] });
      qc.invalidateQueries({ queryKey: ['incidents'] });
    },
  });
}

export function useChangerStatutCommande() {
  const qc = useQueryClient();
  const { utilisateur } = useAuth();
  return useMutation({
    mutationFn: async (params: {
      id: string;
      statut: StatutCommande;
      /** Statut affiché au moment du clic : refuse la mise à jour si la commande a changé entre-temps */
      statutActuel: StatutCommande;
      motifRefus?: string;
    }) => {
      const { data, error } = await supabase
        .from('commandes')
        .update({
          statut: params.statut,
          motif_refus: params.statut === 'refusee' ? params.motifRefus || null : null,
          traitee_le: new Date().toISOString(),
          traitee_par_id: utilisateur?.id ?? null,
        })
        .eq('id', params.id)
        .eq('statut', params.statutActuel)
        .select('id');
      if (error) throw error;
      if (!data || data.length === 0) {
        throw new Error('Commande déjà traitée ou annulée entre-temps — la liste a été actualisée');
      }
    },
    onError: () => qc.invalidateQueries({ queryKey: ['commandes'] }),
    onSuccess: (_d, params) => {
      qc.invalidateQueries({ queryKey: ['commandes'] });
      // La livraison fait entrer les produits en stock (trigger en base)
      if (params.statut === 'livree') {
        qc.invalidateQueries({ queryKey: ['pieces_detachees'] });
        // Les tickets en attente de cette commande repassent « à faire » (trigger en base)
        qc.invalidateQueries({ queryKey: ['incidents'] });
      }
    },
  });
}

// ---------------------------------------------------------------------------
// Gestion du catalogue (gestionnaires)
// ---------------------------------------------------------------------------

export type ActiviteInput = Pick<ActiviteCommande, 'nom' | 'description' | 'ordre' | 'actif'> & {
  parc_ids?: string[];
  sans_validation?: boolean;
  destinataire_ids?: string[];
};
export type ProduitInput = Omit<ProduitCommande, 'id' | 'parc_ids'> & { parc_ids?: string[] };

export function useEnregistrerActivite() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...payload }: ActiviteInput & { id?: string }) => {
      const { error } = id
        ? await supabase.from('commande_activites').update(payload).eq('id', id)
        : await supabase.from('commande_activites').insert(payload);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['commandes', 'catalogue'] }),
  });
}

export function useEnregistrerProduit() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...payload }: ProduitInput & { id?: string }) => {
      const { error } = id
        ? await supabase
            .from('commande_produits')
            .update({ ...payload, modifie_le: new Date().toISOString() })
            .eq('id', id)
        : await supabase.from('commande_produits').insert(payload);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['commandes', 'catalogue'] }),
  });
}

export function useSupprimerElementCatalogue() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ table, id }: { table: 'commande_activites' | 'commande_produits'; id: string }) => {
      const { error } = await supabase.from(table).delete().eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['commandes', 'catalogue'] }),
  });
}
