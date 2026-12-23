-- Indique si un abonnement push (endpoint du navigateur) est encore actif côté
-- serveur. Sert au réabonnement automatique : un abonnement désactivé après un
-- refus du service push (404/410, ex. Apple) est recréé à l'ouverture d'ALBA.
CREATE OR REPLACE FUNCTION public.abonnement_push_actif(p_endpoint text)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT COALESCE(
    (SELECT actif FROM push_abonnements WHERE endpoint = p_endpoint),
    true
  )
  WHERE (SELECT current_utilisateur_id()) IS NOT NULL;
$function$;

REVOKE ALL ON FUNCTION public.abonnement_push_actif(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.abonnement_push_actif(text) TO authenticated;
