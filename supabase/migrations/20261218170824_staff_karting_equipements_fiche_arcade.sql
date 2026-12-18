-- Ajoute fiche_arcade_id au retour pour que le flux de signalement staff (PIN)
-- puisse proposer l'étape de dépannage niveau 1 sur les bornes arcade.
DROP FUNCTION IF EXISTS public.staff_karting_equipements(uuid, uuid);

CREATE FUNCTION public.staff_karting_equipements(p_utilisateur uuid, p_parc uuid)
 RETURNS TABLE(id uuid, code text, libelle text, photo_url text, zone_nom text, categorie_id uuid, categorie_nom text, criticite_defaut text, fiche_arcade_id uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT e.id, e.code::text, e.libelle::text, e.photo_url::text, z.nom::text, c.id, c.nom::text, c.criticite_defaut::text, e.fiche_arcade_id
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

REVOKE ALL ON FUNCTION public.staff_karting_equipements(uuid, uuid) FROM public;
GRANT EXECUTE ON FUNCTION public.staff_karting_equipements(uuid, uuid) TO anon, authenticated;
