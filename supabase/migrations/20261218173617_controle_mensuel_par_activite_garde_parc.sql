-- Contrôle mensuel : validation activité par activité (zone = catégorie).
-- SECURITY INVOKER : les droits RLS de l'appelant s'appliquent (mêmes droits qu'avant).
-- Garde-fou : uniquement sur ses parcs (sauf rôles globaux).
CREATE OR REPLACE FUNCTION public.valider_activite_controle_mensuel(
  p_parc_id uuid,
  p_date_planifiee date,
  p_zone uuid,
  p_items jsonb,
  p_realise_par_nom text,
  p_realise_par_role text,
  p_signature_url text,
  p_binome_nom text,
  p_binome_signature_url text,
  p_est_formation boolean DEFAULT false
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_user uuid := (SELECT current_utilisateur_id());
  v_now timestamptz := now();
  v_debut date := date_trunc('month', p_date_planifiee)::date;
  v_fin date := (date_trunc('month', p_date_planifiee) + interval '1 month - 1 day')::date;
  v_controle controles%ROWTYPE;
  v_item jsonb;
  v_photos text[];
  v_points_zone int;
  v_points_saisis int;
  v_zones_total int;
  v_zones_validees int;
  v_deja jsonb;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Utilisateur non identifié';
  END IF;
  IF NOT ((SELECT current_role_code()) IN ('direction', 'chef_maintenance', 'admin_it')
          OR p_parc_id = ANY (current_parc_ids())) THEN
    RAISE EXCEPTION 'Parc non autorisé';
  END IF;
  IF coalesce(trim(p_binome_nom), '') = '' OR coalesce(p_signature_url, '') = ''
     OR coalesce(p_binome_signature_url, '') = '' THEN
    RAISE EXCEPTION 'Binôme et double signature obligatoires';
  END IF;

  SELECT count(*) INTO v_points_zone
  FROM v_points_applicables_par_parc
  WHERE parc_id = p_parc_id AND type_controle = 'mensuel' AND actif_pour_parc AND categorie_id = p_zone;
  IF v_points_zone = 0 THEN
    RAISE EXCEPTION 'Activité inconnue pour ce contrôle';
  END IF;

  SELECT count(DISTINCT v.point_id) INTO v_points_saisis
  FROM jsonb_array_elements(p_items) x
  JOIN v_points_applicables_par_parc v
    ON v.point_id = (x->>'point_id')::uuid AND v.parc_id = p_parc_id
   AND v.type_controle = 'mensuel' AND v.actif_pour_parc AND v.categorie_id = p_zone
  WHERE x->>'etat' IN ('ok', 'degrade', 'hs')
    AND coalesce(trim(x->>'commentaire'), '') <> ''
    AND (x->>'etat' = 'ok' OR jsonb_array_length(coalesce(x->'photos_urls', '[]'::jsonb)) > 0);
  IF v_points_saisis < v_points_zone THEN
    RAISE EXCEPTION 'Activité incomplète : % point(s) sur % correctement saisis', v_points_saisis, v_points_zone;
  END IF;

  SELECT * INTO v_controle
  FROM controles
  WHERE parc_id = p_parc_id AND type = 'mensuel'
    AND date_planifiee BETWEEN v_debut AND v_fin
    AND est_formation = p_est_formation
    AND statut IN ('a_faire', 'en_cours', 'valide')
  ORDER BY (statut = 'valide') DESC, (statut = 'en_cours') DESC, date_planifiee, cree_le DESC
  LIMIT 1
  FOR UPDATE;

  IF v_controle.id IS NOT NULL AND v_controle.statut = 'valide' THEN
    RAISE EXCEPTION 'Contrôle mensuel déjà validé ce mois-ci';
  END IF;

  IF v_controle.id IS NULL THEN
    INSERT INTO controles (parc_id, type, date_planifiee, date_demarrage, realise_par_id,
                           realise_par_nom, realise_par_role, statut, est_formation, meta)
    VALUES (p_parc_id, 'mensuel', v_debut, v_now, v_user,
            p_realise_par_nom, p_realise_par_role, 'en_cours', p_est_formation, '{}'::jsonb)
    RETURNING * INTO v_controle;
  END IF;

  v_deja := coalesce(v_controle.meta, '{}'::jsonb) -> 'zones_validees' -> p_zone::text;
  IF v_deja IS NOT NULL THEN
    RAISE EXCEPTION 'Activité déjà validée par %', coalesce(v_deja->>'par', 'un collègue');
  END IF;

  FOR v_item IN
    SELECT x FROM jsonb_array_elements(p_items) x
    WHERE EXISTS (SELECT 1 FROM v_points_applicables_par_parc v
                  WHERE v.point_id = (x->>'point_id')::uuid AND v.parc_id = p_parc_id
                    AND v.type_controle = 'mensuel' AND v.actif_pour_parc AND v.categorie_id = p_zone)
  LOOP
    v_photos := coalesce(ARRAY(SELECT jsonb_array_elements_text(
                  CASE WHEN jsonb_typeof(v_item->'photos_urls') = 'array' THEN v_item->'photos_urls' ELSE '[]'::jsonb END)), '{}');
    INSERT INTO controle_items (controle_id, point_id, etat, commentaire, photo_url, photos_urls, saisi_par_id,
                                point_libelle_snapshot, point_categorie_snapshot, point_type_controle_snapshot)
    VALUES (v_controle.id, (v_item->>'point_id')::uuid, (v_item->>'etat')::etat_controle_item,
            v_item->>'commentaire', v_photos[1], v_photos, v_user,
            v_item->>'point_libelle_snapshot', v_item->>'point_categorie_snapshot', 'mensuel');
  END LOOP;

  UPDATE controles
  SET statut = 'en_cours',
      date_demarrage = coalesce(date_demarrage, v_now),
      meta = jsonb_set(
        coalesce(meta, '{}'::jsonb),
        '{zones_validees}',
        coalesce(meta->'zones_validees', '{}'::jsonb)
          || jsonb_build_object(p_zone::text, jsonb_build_object(
               'par', p_realise_par_nom, 'par_id', v_user, 'role', p_realise_par_role, 'le', v_now,
               'binome_nom', trim(p_binome_nom),
               'signature_url', p_signature_url,
               'binome_signature_url', p_binome_signature_url)))
  WHERE id = v_controle.id
  RETURNING * INTO v_controle;

  SELECT count(DISTINCT categorie_id) INTO v_zones_total
  FROM v_points_applicables_par_parc
  WHERE parc_id = p_parc_id AND type_controle = 'mensuel' AND actif_pour_parc;
  SELECT count(*) INTO v_zones_validees
  FROM jsonb_object_keys(coalesce(v_controle.meta->'zones_validees', '{}'::jsonb));

  IF v_zones_validees >= v_zones_total THEN
    UPDATE controles
    SET statut = 'valide', date_validation = v_now, valide_par_id = v_user,
        realise_par_id = v_user, realise_par_nom = p_realise_par_nom, realise_par_role = p_realise_par_role,
        signature_url = p_signature_url, signature_at = v_now,
        meta = meta || jsonb_build_object('binome_nom', trim(p_binome_nom),
                                          'binome_signature_url', p_binome_signature_url)
    WHERE id = v_controle.id;
  END IF;

  RETURN jsonb_build_object('controle_id', v_controle.id,
                            'complet', v_zones_validees >= v_zones_total,
                            'zones_validees', v_zones_validees,
                            'zones_total', v_zones_total);
END;
$function$;

REVOKE ALL ON FUNCTION public.valider_activite_controle_mensuel(uuid, date, uuid, jsonb, text, text, text, text, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.valider_activite_controle_mensuel(uuid, date, uuid, jsonb, text, text, text, text, text, boolean) TO authenticated;
