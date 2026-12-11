-- Catalogue de réparation : sans validation, consultable par tous les comptes internes (hors staff et consultation arcade)
CREATE OR REPLACE FUNCTION public.fiches_reparation_liste()
RETURNS SETOF public.fiches_reparation LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $function$
BEGIN
  IF NOT (acces_catalogue_reparation()
          OR coalesce((SELECT current_role_code())::text, '') IN ('direction', 'chef_maintenance', 'admin_it', 'directeur_parc', 'manager_parc', 'technicien')) THEN
    RAISE EXCEPTION 'Réservé' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT * FROM fiches_reparation WHERE statut <> 'refuse' ORDER BY activite, titre;
END;
$function$;
