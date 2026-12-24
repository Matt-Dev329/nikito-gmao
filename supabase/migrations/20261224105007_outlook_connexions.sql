-- Connexion Outlook (Microsoft 365) par utilisateur : permet à ALBA d'envoyer
-- un ticket par mail depuis la vraie boîte de l'utilisateur. Le jeton de
-- renouvellement n'est lisible que par le serveur (aucune policy, aucun GRANT).
CREATE TABLE public.outlook_connexions (
  utilisateur_id uuid PRIMARY KEY REFERENCES public.utilisateurs(id) ON DELETE CASCADE,
  email text,
  refresh_token text NOT NULL,
  connecte_le timestamptz NOT NULL DEFAULT now(),
  maj_le timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.outlook_connexions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.outlook_connexions FROM anon, authenticated;

-- État de la connexion Outlook de l'utilisateur connecté (sans le jeton)
CREATE OR REPLACE FUNCTION public.mon_outlook()
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT jsonb_build_object(
    'connecte', o.utilisateur_id IS NOT NULL,
    'email', o.email,
    'connecte_le', o.connecte_le
  )
  FROM (SELECT (SELECT current_utilisateur_id()) AS uid) moi
  LEFT JOIN outlook_connexions o ON o.utilisateur_id = moi.uid
  WHERE moi.uid IS NOT NULL;
$function$;

REVOKE ALL ON FUNCTION public.mon_outlook() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mon_outlook() TO authenticated;
