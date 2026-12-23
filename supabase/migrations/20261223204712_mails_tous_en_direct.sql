-- Récap du soir coupé : tous les mails partent tout de suite.
-- Les fonctions mettent un mail en récap seulement si cette fonction renvoie
-- true ; elle renvoie désormais toujours false. Pour réactiver le récap,
-- remettre le test « tous les destinataires sont des comptes ALBA actifs ».
CREATE OR REPLACE FUNCTION public.mails_recap_internes(p_emails text[])
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT false;
$function$;
