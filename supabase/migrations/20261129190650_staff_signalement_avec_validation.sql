-- Staff autorisé à créer des tickets sur tout son parc, soumis à la validation du manager (ex. Syrine à Domus)
ALTER TABLE public.utilisateurs ADD COLUMN IF NOT EXISTS signalement_avec_validation boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION public.definir_signalement_avec_validation(p_utilisateur_id uuid, p_autorise boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $function$
BEGIN
  IF coalesce((SELECT current_role_code())::text, '') NOT IN ('direction', 'chef_maintenance', 'admin_it') THEN
    RAISE EXCEPTION 'Réservé au chef d''équipe, à la direction et à l''admin IT' USING ERRCODE = '42501';
  END IF;
  UPDATE utilisateurs SET signalement_avec_validation = coalesce(p_autorise, false) WHERE id = p_utilisateur_id;
END;
$function$;
REVOKE ALL ON FUNCTION public.definir_signalement_avec_validation(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.definir_signalement_avec_validation(uuid, boolean) TO authenticated;

-- Bouton « Signaler une panne » du staff : karting autorisé OU tickets avec validation
CREATE OR REPLACE FUNCTION public.staff_signalement_karting(p_utilisateur uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $function$
  SELECT coalesce((SELECT (signalement_karting OR signalement_avec_validation) AND actif FROM utilisateurs WHERE id = p_utilisateur), false);
$function$;

-- Équipements proposés au staff : karting (signalement_karting) ou tout le parc (signalement_avec_validation)
CREATE OR REPLACE FUNCTION public.staff_karting_equipements(p_utilisateur uuid, p_parc uuid)
RETURNS TABLE(id uuid, code text, libelle text, photo_url text, zone_nom text, categorie_id uuid, categorie_nom text, criticite_defaut text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $function$
  SELECT e.id, e.code::text, e.libelle::text, e.photo_url::text, z.nom::text, c.id, c.nom::text, c.criticite_defaut::text
  FROM equipements e
  JOIN categories_equipement c ON c.id = e.categorie_id
  LEFT JOIN zones z ON z.id = e.zone_id
  WHERE e.parc_id = p_parc
    AND e.statut = 'actif'
    AND EXISTS (
      SELECT 1 FROM utilisateurs u JOIN parcs_utilisateurs pu ON pu.utilisateur_id = u.id
      WHERE u.id = p_utilisateur AND u.actif AND pu.parc_id = p_parc
        AND (u.signalement_avec_validation OR (u.signalement_karting AND c.activite = 'Karting')))
  ORDER BY e.code;
$function$;

CREATE OR REPLACE FUNCTION public.staff_karting_symptomes(p_utilisateur uuid, p_categorie uuid)
RETURNS TABLE(id uuid, libelle text, icone text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $function$
  SELECT s.id, s.libelle::text, s.icone::text
  FROM symptomes s
  JOIN categories_equipement c ON c.id = s.categorie_id
  WHERE s.categorie_id = p_categorie AND s.actif
    AND EXISTS (SELECT 1 FROM utilisateurs u WHERE u.id = p_utilisateur AND u.actif
      AND (u.signalement_avec_validation OR (u.signalement_karting AND c.activite = 'Karting')))
  ORDER BY s.ordre, s.libelle;
$function$;

-- Syrine Gam (staff Domus) : tickets avec validation
UPDATE public.utilisateurs SET signalement_avec_validation = true
WHERE lower(prenom) = 'syrine' AND lower(nom) = 'gam' AND actif;
