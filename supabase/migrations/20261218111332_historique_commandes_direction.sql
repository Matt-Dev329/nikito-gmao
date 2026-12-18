-- Historique des commandes : la direction voit aussi les commandes de ses parcs.
CREATE OR REPLACE FUNCTION public.voit_tout_le_parc(p_parc uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT p_parc IS NOT NULL AND CASE (SELECT current_role_code())
    WHEN 'direction' THEN p_parc = ANY (current_parc_ids())
    WHEN 'directeur_parc' THEN p_parc = ANY (current_parc_ids())
    WHEN 'manager_parc' THEN p_parc = ANY (current_parc_ids())
    ELSE false
  END;
$function$;
