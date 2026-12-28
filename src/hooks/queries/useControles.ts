import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { useFormationFilter } from '@/hooks/useFormation';
import type { TypeControle, EtatControleItem } from '@/types/database';

export interface PointCharge {
  point_id: string;
  libelle: string;
  ordre: number;
  categorie_id: string;
  categorie_nom: string;
  bloquant: boolean;
  photo_obligatoire: boolean;
  norme_associee?: string | null;
}

export interface ZoneFermee {
  categorie_id: string;
  activite: string;
  cause: string;
  depuis: string;
}

/** Zones (activités entières) signalées fermées en ce moment — lisible aussi par la tablette staff */
async function chargerZonesFermees(parcId: string): Promise<ZoneFermee[]> {
  const { data, error } = await supabase.rpc('zones_fermees_parc', { p_parc_id: parcId });
  // Ne bloque jamais un contrôle : en cas d'erreur, toutes les zones restent proposées
  if (error) return [];
  return (data ?? []) as ZoneFermee[];
}

export function useZonesFermees(parcId: string | undefined) {
  return useQuery({
    queryKey: ['zones_fermees', parcId],
    enabled: !!parcId,
    queryFn: () => chargerZonesFermees(parcId!),
  });
}

export function usePointsControle(parcId: string | undefined, typeControle: TypeControle) {
  return useQuery({
    queryKey: ['points_controle', parcId, typeControle],
    queryFn: async () => {
      if (!parcId) return [];
      const [{ data, error }, fermees] = await Promise.all([
        supabase
          .from('v_points_applicables_par_parc')
          .select('*')
          .eq('parc_id', parcId)
          .eq('type_controle', typeControle)
          .eq('actif_pour_parc', true)
          .order('categorie_nom')
          .order('ordre'),
        chargerZonesFermees(parcId),
      ]);
      if (error) throw error;
      // Activité signalée fermée (page Fermetures d'activité) : sa zone sort du contrôle
      const idsFermes = new Set(fermees.map((z) => z.categorie_id));

      return (data ?? [])
        .filter((d: Record<string, unknown>) => !idsFermes.has(d.categorie_id as string))
        .map((d: Record<string, unknown>) => ({
        point_id: d.point_id as string,
        libelle: d.point_libelle as string,
        ordre: (d.ordre as number) ?? 0,
        categorie_id: d.categorie_id as string,
        categorie_nom: d.categorie_nom as string,
        bloquant: (d.bloquant as boolean) ?? false,
        photo_obligatoire: (d.photo_obligatoire as boolean) ?? false,
      })) as PointCharge[];
    },
    enabled: !!parcId,
  });
}

export interface ItemSaisi {
  point_id: string;
  etat: EtatControleItem;
  commentaire?: string | null;
  photo_url?: string | null;
  /** Toutes les photos du point (la première est aussi dans photo_url) */
  photos_urls?: string[];
}

export interface ItemSaisiMensuel extends ItemSaisi {
  point_libelle_snapshot: string;
  point_categorie_snapshot: string;
  point_type_controle_snapshot: string;
}

/**
 * Cherche un contrôle réutilisable pour (parc, type, date) : à faire / en cours,
 * ou déjà « validé » mais sans aucun item (reprise après un échec d'insertion
 * des items, pour ne pas créer de doublon). Lève en cas d'erreur de lecture.
 */
async function trouverControleReutilisable(
  parcId: string,
  type: TypeControle,
  datePlanifiee: string,
  estFormation: boolean
): Promise<{ id: string } | null> {
  const { data: ouverts, error } = await supabase
    .from('controles')
    .select('id')
    .eq('parc_id', parcId)
    .eq('type', type)
    .eq('date_planifiee', datePlanifiee)
    .eq('est_formation', estFormation)
    .in('statut', ['a_faire', 'en_cours'])
    .order('cree_le', { ascending: false })
    .limit(1);
  if (error) throw error;
  if (ouverts && ouverts.length > 0) return ouverts[0];

  const { data: valides, error: errValides } = await supabase
    .from('controles')
    .select('id')
    .eq('parc_id', parcId)
    .eq('type', type)
    .eq('date_planifiee', datePlanifiee)
    .eq('est_formation', estFormation)
    .eq('statut', 'valide')
    .order('cree_le', { ascending: false })
    .limit(10);
  if (errValides) throw errValides;
  for (const c of valides ?? []) {
    const { count, error: errCount } = await supabase
      .from('controle_items')
      .select('id', { count: 'exact', head: true })
      .eq('controle_id', c.id);
    if (errCount) throw errCount;
    if (count === 0) return { id: c.id };
  }
  return null;
}

export function useValiderControle() {
  const qc = useQueryClient();
  const { estFormation } = useFormationFilter();
  return useMutation({
    mutationFn: async (params: {
      parc_id: string;
      type: TypeControle;
      date_planifiee: string;
      realise_par_id: string;
      realise_par_nom: string;
      realise_par_role: string;
      items: ItemSaisi[];
    }) => {
      const now = new Date().toISOString();

      const existant = await trouverControleReutilisable(
        params.parc_id,
        params.type,
        params.date_planifiee,
        estFormation
      );

      let controleId: string;

      if (existant) {
        const { data: updated, error: errUpd } = await supabase
          .from('controles')
          .update({
            date_demarrage: now,
            date_validation: now,
            realise_par_id: params.realise_par_id,
            realise_par_nom: params.realise_par_nom,
            realise_par_role: params.realise_par_role,
            valide_par_id: params.realise_par_id,
            statut: 'valide',
          })
          .eq('id', existant.id)
          .eq('est_formation', estFormation)
          .select('id')
          .single();
        if (errUpd) throw errUpd;
        controleId = updated.id;
      } else {
        const { data: created, error: errCtrl } = await supabase
          .from('controles')
          .insert({
            parc_id: params.parc_id,
            type: params.type,
            date_planifiee: params.date_planifiee,
            date_demarrage: now,
            date_validation: now,
            realise_par_id: params.realise_par_id,
            realise_par_nom: params.realise_par_nom,
            realise_par_role: params.realise_par_role,
            valide_par_id: params.realise_par_id,
            statut: 'valide',
            est_formation: estFormation,
          })
          .select('id')
          .single();
        if (errCtrl) throw errCtrl;
        controleId = created.id;
      }

      const rows = params.items.map((item) => ({
        controle_id: controleId,
        point_id: item.point_id,
        etat: item.etat,
        commentaire: item.commentaire ?? null,
        photo_url: item.photo_url ?? item.photos_urls?.[0] ?? null,
        photos_urls: item.photos_urls ?? (item.photo_url ? [item.photo_url] : []),
        saisi_par_id: params.realise_par_id,
      }));

      const { error: errItems } = await supabase
        .from('controle_items')
        .insert(rows);

      if (errItems) throw errItems;
      return { id: controleId };
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['controles'] });
      qc.invalidateQueries({ queryKey: ['manager_parc_stats'] });
      qc.invalidateQueries({ queryKey: ['historique_controles'] });
    },
  });
}

export interface ActiviteMensuelleValidee {
  par: string | null;
  le: string | null;
  binome_nom: string | null;
}

/**
 * Activités (zones) du contrôle mensuel déjà validées pour le mois.
 * Un contrôle validé d'un bloc (ancienne méthode) compte comme « tout validé ».
 */
export function useActivitesMensuellesValidees(parcId: string | undefined, datePlanifiee: string) {
  const { estFormation } = useFormationFilter();
  return useQuery({
    queryKey: ['controle_mensuel_activites', parcId, datePlanifiee, estFormation],
    queryFn: async () => {
      if (!parcId) return { zones: {} as Record<string, ActiviteMensuelleValidee>, toutValide: false };
      const fin = new Date(`${datePlanifiee}T12:00:00`);
      fin.setMonth(fin.getMonth() + 1, 0);
      const finIso = `${datePlanifiee.slice(0, 8)}${String(fin.getDate()).padStart(2, '0')}`;
      const { data, error } = await supabase
        .from('controles')
        .select('statut, meta, realise_par_nom, date_validation')
        .eq('parc_id', parcId)
        .eq('type', 'mensuel')
        .eq('est_formation', estFormation)
        .gte('date_planifiee', datePlanifiee)
        .lte('date_planifiee', finIso)
        .in('statut', ['en_cours', 'valide']);
      if (error) throw error;
      const zones: Record<string, ActiviteMensuelleValidee> = {};
      let toutValide = false;
      for (const c of data ?? []) {
        const meta = (c.meta ?? {}) as { zones_validees?: Record<string, ActiviteMensuelleValidee> };
        if (meta.zones_validees) {
          for (const [k, v] of Object.entries(meta.zones_validees)) {
            zones[k] = { par: v.par ?? null, le: v.le ?? null, binome_nom: v.binome_nom ?? null };
          }
        }
        if (c.statut === 'valide') toutValide = true;
      }
      return { zones, toutValide };
    },
    enabled: !!parcId,
  });
}

/** Valide UNE activité (zone) du contrôle mensuel, avec binôme et double signature. */
export function useValiderActiviteMensuelle() {
  const qc = useQueryClient();
  const { estFormation } = useFormationFilter();
  return useMutation({
    mutationFn: async (params: {
      parc_id: string;
      date_planifiee: string;
      zone: string;
      realise_par_nom: string;
      realise_par_role: string;
      signature_url: string;
      binome_nom: string;
      binome_signature_url: string;
      items: ItemSaisiMensuel[];
    }) => {
      const { data, error } = await supabase.rpc('valider_activite_controle_mensuel', {
        p_parc_id: params.parc_id,
        p_date_planifiee: params.date_planifiee,
        p_zone: params.zone,
        p_items: params.items,
        p_realise_par_nom: params.realise_par_nom,
        p_realise_par_role: params.realise_par_role,
        p_signature_url: params.signature_url,
        p_binome_nom: params.binome_nom,
        p_binome_signature_url: params.binome_signature_url,
        p_est_formation: estFormation,
      });
      if (error) throw error;
      return data as { controle_id: string; complet: boolean; zones_validees: number; zones_total: number };
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['controle_mensuel_activites'] });
      qc.invalidateQueries({ queryKey: ['controles'] });
      qc.invalidateQueries({ queryKey: ['manager_parc_stats'] });
      qc.invalidateQueries({ queryKey: ['historique_controles'] });
    },
  });
}
