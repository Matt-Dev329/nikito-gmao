-- Récap mail du soir : file des mails regroupés par destinataire et par domaine
CREATE TABLE IF NOT EXISTS public.mails_recap (
  id bigserial PRIMARY KEY,
  email text NOT NULL,
  domaine text NOT NULL,
  sujet text NOT NULL,
  html text,
  cree_le timestamptz NOT NULL DEFAULT now(),
  envoye_le timestamptz
);
CREATE INDEX IF NOT EXISTS idx_mails_recap_a_envoyer ON public.mails_recap (cree_le) WHERE envoye_le IS NULL;
ALTER TABLE public.mails_recap ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mails_recap FROM anon, authenticated;

-- Tous les destinataires sont des comptes ALBA actifs ? (sinon le mail part tout de suite)
CREATE OR REPLACE FUNCTION public.mails_recap_internes(p_emails text[])
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT coalesce(array_length(p_emails, 1), 0) > 0
     AND NOT EXISTS (
       SELECT 1 FROM unnest(p_emails) e
       WHERE NOT EXISTS (SELECT 1 FROM utilisateurs u WHERE u.actif AND lower(u.email) = lower(trim(e))));
$function$;
REVOKE ALL ON FUNCTION public.mails_recap_internes(text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mails_recap_internes(text[]) TO service_role;

-- 16:00 et 17:00 UTC : seul le passage qui tombe à 18 h à Paris envoie (été comme hiver)
SELECT cron.schedule('gmao_recap_mails_soir', '0 16,17 * * *', $$
  SELECT net.http_post(
    url := 'https://xhpykmhbahiikqbzwfkc.supabase.co/functions/v1/envoyer-recap-mails',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InhocHlrbWhiYWhpaWtxYnp3ZmtjIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzYyNTMzNzEsImV4cCI6MjA5MTgyOTM3MX0.w4oRRpCBC3KUUcmH00Af7nRgrz0RnuO5T1iXT36-bTo'),
    body := '{}'::jsonb,
    timeout_milliseconds := 120000)
  WHERE extract(hour FROM now() AT TIME ZONE 'Europe/Paris') = 18
$$);
