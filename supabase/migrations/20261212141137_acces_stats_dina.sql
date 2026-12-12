-- Onglet Stats : Ryad + comptes autorisés (utilisateurs.acces_stats), ex. Dina Carvalho.
-- Le tableau de bord, le bloc-notes, les projets et le mail du lundi restent à Ryad seul.
ALTER TABLE public.utilisateurs ADD COLUMN IF NOT EXISTS acces_stats boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION public.acces_stats()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $function$
  SELECT coalesce(acces_tableau_de_bord(), false)
      OR coalesce((SELECT u.acces_stats FROM utilisateurs u WHERE u.id = current_utilisateur_id() AND u.actif), false);
$function$;
REVOKE ALL ON FUNCTION public.acces_stats() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.acces_stats() TO authenticated, service_role;

DO $$
DECLARE f text; def text; avant text;
BEGIN
  FOREACH f IN ARRAY ARRAY['public.stats_equipe(timestamptz)', 'public.stats_blesses(timestamptz)',
                           'public.stats_detail_personne(uuid, timestamptz)', 'public.stats_rapport(timestamptz, text)'] LOOP
    def := pg_get_functiondef(f::regprocedure);
    avant := def;
    def := replace(def, 'acces_tableau_de_bord()', 'acces_stats()');
    IF def = avant THEN RAISE EXCEPTION '% : modification non appliquée', f; END IF;
    EXECUTE def;
  END LOOP;
END $$;

UPDATE public.utilisateurs SET acces_stats = true
WHERE lower(prenom) = 'dina' AND lower(nom) = 'carvalho' AND actif;
