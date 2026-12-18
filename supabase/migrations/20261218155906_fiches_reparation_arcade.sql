-- Fiches de réparation arcade : l'IA les écrit / met à jour à partir des tickets
-- arcade résolus, chaque nuit s'il y a de nouveaux cas. Affichées dans
-- « Analyse arcade » (acces_analyse_arcade) et sur les tickets arcade.

-- 1. Les données du catalogue acceptent maintenant la catégorie arcade
CREATE OR REPLACE FUNCTION public.donnees_catalogue_reparation(p_categorie uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_cat record;
BEGIN
  IF NOT acces_catalogue_reparation() THEN RAISE EXCEPTION 'Réservé' USING ERRCODE = '42501'; END IF;
  SELECT id, nom, activite INTO v_cat FROM categories_equipement WHERE id = p_categorie;
  IF v_cat.id IS NULL THEN RETURN NULL; END IF;
  RETURN jsonb_build_object(
    'categorie', v_cat.nom,
    'activite', v_cat.activite,
    'tickets', coalesce((SELECT jsonb_agg(t ORDER BY t->>'le' DESC) FROM (
      SELECT jsonb_build_object(
        'numero_bt', i.numero_bt, 'le', iv.fin, 'equipement', e.code || ' ' || coalesce(e.libelle, ''),
        'probleme', i.symptome, 'description', left(coalesce(i.description, ''), 400),
        'diagnostic', left(iv.diagnostic, 600), 'actions', left(iv.actions_realisees, 800),
        'minutes', CASE WHEN iv.fin IS NOT NULL AND iv.fin - iv.debut < interval '24 hours'
                        THEN greatest(0, extract(epoch FROM (iv.fin - iv.debut)) / 60)::int END,
        'premier_coup', iv.resolu_premier_coup,
        'pieces', (SELECT jsonb_agg(pd.nom || ' x' || pu.quantite) FROM pieces_utilisees pu
                   JOIN pieces_detachees pd ON pd.id = pu.piece_id WHERE pu.intervention_id = iv.id)) AS t
      FROM interventions iv
      JOIN incidents i ON i.id = iv.incident_id
      JOIN equipements e ON e.id = i.equipement_id
      WHERE e.categorie_id = p_categorie AND NOT iv.est_formation AND NOT i.est_formation
        AND i.statut IN ('resolu', 'ferme')
        AND length(coalesce(iv.diagnostic, '')) > 10 AND length(coalesce(iv.actions_realisees, '')) > 10
      ORDER BY iv.fin DESC NULLS LAST LIMIT 120) x), '[]'::jsonb),
    'bons', coalesce((SELECT jsonb_agg(b ORDER BY b->>'le' DESC) FROM (
      SELECT jsonb_build_object('numero', bo.numero, 'le', bo.date_intervention, 'equipement', bo.equipement,
        'probleme', left(coalesce(bo.probleme, ''), 400), 'travaux', left(coalesce(bo.travaux, ''), 800),
        'pieces', bo.pieces, 'minutes', bo.duree_minutes) AS b
      FROM bons_intervention bo
      WHERE bo.actif AND NOT coalesce(bo.est_formation, false) AND v_cat.activite IS NOT NULL
        AND lower(coalesce(bo.activite, '')) = lower(v_cat.activite)
        AND length(coalesce(bo.travaux, '')) > 10
      ORDER BY bo.date_intervention DESC LIMIT 40) y), '[]'::jsonb),
    'catalogue_pieces', coalesce((SELECT jsonb_agg(jsonb_build_object('produit_id', cp.id, 'reference', nullif(trim(coalesce(cp.reference, '')), ''),
        'nom', cp.nom, 'famille', nullif(trim(coalesce(cp.categorie, '') || ' ' || coalesce(cp.sous_categorie, '')), '')) ORDER BY cp.categorie, cp.ordre)
      FROM (SELECT p.* FROM commande_produits p JOIN commande_activites a ON a.id = p.activite_id
            WHERE p.actif AND v_cat.activite IS NOT NULL AND lower(a.nom) = lower(v_cat.activite)
            ORDER BY p.categorie, p.ordre LIMIT 400) cp), '[]'::jsonb),
    'fiches_existantes', coalesce((SELECT jsonb_agg(jsonb_build_object('cle', f.cle, 'titre', f.titre, 'probleme', f.probleme,
        'statut', f.statut, 'note_de_ryad', f.note, 'causes', f.causes, 'etapes', f.etapes, 'pieces', f.pieces, 'pieges', f.pieges))
      FROM fiches_reparation f WHERE f.categorie_id = p_categorie), '[]'::jsonb)
  );
END;
$function$;

-- 2. Catégorie arcade à (re)traiter : nouveaux cas depuis le dernier passage
CREATE OR REPLACE FUNCTION public.categorie_arcade_a_traiter()
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH cas AS (
    SELECT e.categorie_id, max(iv.fin) dernier
    FROM interventions iv JOIN incidents i ON i.id = iv.incident_id JOIN equipements e ON e.id = i.equipement_id
    JOIN categories_equipement c ON c.id = e.categorie_id
    WHERE lower(trim(c.activite)) = 'arcade'
      AND NOT iv.est_formation AND NOT i.est_formation AND i.statut IN ('resolu', 'ferme')
      AND length(coalesce(iv.diagnostic, '')) > 10 AND length(coalesce(iv.actions_realisees, '')) > 10
    GROUP BY e.categorie_id
  )
  SELECT cas.categorie_id
  FROM cas LEFT JOIN catalogue_reparation_suivi s ON s.categorie_id = cas.categorie_id
  WHERE s.traite_le IS NULL OR cas.dernier > s.dernier_cas_le
  ORDER BY cas.dernier DESC
  LIMIT 1;
$function$;
REVOKE ALL ON FUNCTION public.categorie_arcade_a_traiter() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.categorie_arcade_a_traiter() TO service_role;

-- 3. Lecture des fiches arcade dans « Analyse arcade »
CREATE OR REPLACE FUNCTION public.fiches_arcade_liste()
 RETURNS SETOF fiches_reparation
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF NOT acces_analyse_arcade() THEN
    RAISE EXCEPTION 'Accès refusé' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT * FROM fiches_reparation
    WHERE lower(trim(coalesce(activite, ''))) = 'arcade' AND statut <> 'refuse'
    ORDER BY nb_cas DESC, titre;
END;
$function$;
REVOKE ALL ON FUNCTION public.fiches_arcade_liste() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fiches_arcade_liste() TO authenticated;

-- 4. Chaque nuit : mise à jour des fiches arcade s'il y a de nouveaux cas
SELECT cron.schedule('gmao_catalogue_arcade', '37 3 * * *', $cron$SELECT net.http_post(
      url := 'https://xhpykmhbahiikqbzwfkc.supabase.co/functions/v1/generer-catalogue-reparation',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InhocHlrbWhiYWhpaWtxYnp3ZmtjIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzYyNTMzNzEsImV4cCI6MjA5MTgyOTM3MX0.w4oRRpCBC3KUUcmH00Af7nRgrz0RnuO5T1iXT36-bTo'),
      body := '{"mode":"arcade"}'::jsonb,
      timeout_milliseconds := 150000)$cron$);
