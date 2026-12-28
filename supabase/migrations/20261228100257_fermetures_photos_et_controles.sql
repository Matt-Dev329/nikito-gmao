-- Fermetures d'activité (suite) : photos, et activité fermée retirée des contrôles staff
ALTER TABLE public.fermetures_activite ADD COLUMN photos text[] NOT NULL DEFAULT '{}';

-- Photos jointes à une fermeture (chemins dans le bucket alba-incidents)
CREATE OR REPLACE FUNCTION public.ajouter_photos_fermeture(p_id uuid, p_photos text[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_parc uuid;
BEGIN
  IF (SELECT current_utilisateur_id()) IS NULL THEN
    RAISE EXCEPTION 'Non authentifié';
  END IF;
  SELECT parc_id INTO v_parc FROM fermetures_activite WHERE id = p_id;
  IF v_parc IS NULL THEN
    RAISE EXCEPTION 'Fermeture introuvable';
  END IF;
  IF NOT acces_fermetures_activite(v_parc) THEN
    RAISE EXCEPTION 'Accès refusé' USING ERRCODE = '42501';
  END IF;
  UPDATE fermetures_activite
     SET photos = (SELECT coalesce(array_agg(DISTINCT x), '{}') FROM unnest(photos || coalesce(p_photos, '{}')) x
                    WHERE x IS NOT NULL AND length(x) BETWEEN 1 AND 300)
   WHERE id = p_id;
END;
$function$;
REVOKE ALL ON FUNCTION public.ajouter_photos_fermeture(uuid, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ajouter_photos_fermeture(uuid, text[]) TO authenticated;

-- Zones de contrôle (catégories d'équipement) dont l'activité entière est fermée en ce moment.
-- Lu par la tablette staff (PIN, sans compte) : ne renvoie que l'id de zone, l'activité et la cause.
CREATE OR REPLACE FUNCTION public.zones_fermees_parc(p_parc_id uuid)
 RETURNS TABLE (categorie_id uuid, activite text, cause text, depuis timestamptz)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT DISTINCT ON (c.id) c.id, f.activite, f.cause, f.ferme_le
  FROM fermetures_activite f
  JOIN categories_equipement c ON lower(c.activite) = lower(f.activite)
  WHERE f.parc_id = p_parc_id
    AND f.rouvert_le IS NULL
    AND f.perimetre IS NULL
    AND f.ferme_le <= now()
  ORDER BY c.id, f.ferme_le;
$function$;
REVOKE ALL ON FUNCTION public.zones_fermees_parc(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.zones_fermees_parc(uuid) TO anon, authenticated;

-- Le contrôle est complet quand toutes les zones OUVERTES sont validées
DO $do$
DECLARE
  v_def text := pg_get_functiondef('public.valider_zone_controle'::regproc);
  v_old text := 'WHERE parc_id = p_parc_id AND type_controle = p_type::type_controle AND actif_pour_parc;
  SELECT count(*) INTO v_zones_validees';
  v_new text := 'WHERE parc_id = p_parc_id AND type_controle = p_type::type_controle AND actif_pour_parc
    AND categorie_id NOT IN (SELECT zf.categorie_id FROM zones_fermees_parc(p_parc_id) zf);
  SELECT count(*) INTO v_zones_validees';
BEGIN
  IF position(v_old IN v_def) = 0 THEN
    RAISE EXCEPTION 'valider_zone_controle : texte attendu introuvable';
  END IF;
  EXECUTE replace(v_def, v_old, v_new);
END
$do$;
