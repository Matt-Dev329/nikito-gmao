-- Contrôle mensuel complet quand toutes les activités OUVERTES sont validées
DO $do$
DECLARE
  v_def text := pg_get_functiondef('public.valider_activite_controle_mensuel'::regproc);
  v_old text := 'WHERE parc_id = p_parc_id AND type_controle = ''mensuel'' AND actif_pour_parc;
  SELECT count(*) INTO v_zones_validees';
  v_new text := 'WHERE parc_id = p_parc_id AND type_controle = ''mensuel'' AND actif_pour_parc
    AND categorie_id NOT IN (SELECT zf.categorie_id FROM zones_fermees_parc(p_parc_id) zf);
  SELECT count(*) INTO v_zones_validees';
BEGIN
  IF position(v_old IN v_def) = 0 THEN
    RAISE EXCEPTION 'valider_activite_controle_mensuel : texte attendu introuvable';
  END IF;
  EXECUTE replace(v_def, v_old, v_new);
END
$do$;
