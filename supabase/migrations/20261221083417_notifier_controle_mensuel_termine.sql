-- Notification « contrôle mensuel terminé » (toutes les activités validées) au chef d'équipe
ALTER TABLE public.notifications_controles_envoyees
  DROP CONSTRAINT IF EXISTS notifications_controles_envoyees_type_check;
ALTER TABLE public.notifications_controles_envoyees
  ADD CONSTRAINT notifications_controles_envoyees_type_check
  CHECK (type = ANY (ARRAY['quotidien'::text, 'hebdo'::text, 'mensuel'::text]));

CREATE OR REPLACE FUNCTION public.fn_notifier_controle_fait()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF NEW.statut = 'valide'
     AND NEW.type IN ('quotidien', 'hebdo', 'mensuel')
     AND NOT coalesce(NEW.est_formation, false)
     AND (TG_OP = 'INSERT' OR OLD.statut IS DISTINCT FROM NEW.statut) THEN
    PERFORM appeler_notifier_controles(jsonb_build_object('mode', 'fait', 'controle_id', NEW.id));
  END IF;
  RETURN NEW;
END;
$function$;
