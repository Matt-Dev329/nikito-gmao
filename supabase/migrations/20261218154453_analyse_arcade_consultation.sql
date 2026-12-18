-- Analyse arcade : ouverte aussi au compte « consultation arcade » (Emeric), sur ses parcs.
CREATE OR REPLACE FUNCTION public.acces_analyse_arcade()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT acces_stats()
      OR coalesce(current_role_code()::text IN ('direction', 'consultation_arcade'), false)
      OR EXISTS (SELECT 1 FROM utilisateurs u
                 WHERE u.id = current_utilisateur_id() AND u.actif
                   AND current_role_code()::text = 'technicien' AND u.profil_technicien = 'arcade');
$function$;
