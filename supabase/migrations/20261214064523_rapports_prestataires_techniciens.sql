-- Rapports prestataires (Analyses prestataires) : ouverts aux techniciens Nikito / polyvalents de leurs parcs
-- (lecture des rapports et analyses, levée des défauts). Pilotage inchangé ; arcade et karting exclus.
CREATE OR REPLACE FUNCTION public.acces_rapports_prestataires(p_parc uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp' SET row_security TO 'off' AS $function$
  SELECT acces_pilotage_parc(p_parc)
      OR ((SELECT current_role_code())::text = 'technicien'
          AND coalesce((SELECT u.profil_technicien FROM utilisateurs u WHERE u.id = current_utilisateur_id()), 'polyvalent') IN ('nikito', 'polyvalent')
          AND (p_parc IS NULL OR p_parc = ANY (current_parc_ids())));
$function$;
REVOKE ALL ON FUNCTION public.acces_rapports_prestataires(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.acces_rapports_prestataires(uuid) TO authenticated;

DO $$
DECLARE q text; avant text; def text;
BEGIN
  -- Lecture des rapports prestataires (branche « prestataire » seulement)
  SELECT qual INTO q FROM pg_policies WHERE schemaname = 'public' AND tablename = 'documents_techniques' AND policyname = 'documents_techniques_lecture';
  avant := q;
  q := replace(q, '((type = ''prestataire''::text) AND acces_pilotage_parc(parc_id))', '((type = ''prestataire''::text) AND acces_rapports_prestataires(parc_id))');
  IF q = avant THEN RAISE EXCEPTION 'documents_techniques_lecture : modification non appliquée'; END IF;
  EXECUTE format('ALTER POLICY documents_techniques_lecture ON public.documents_techniques USING (%s)', q);

  SELECT qual INTO q FROM pg_policies WHERE schemaname = 'public' AND tablename = 'analyses_rapports_prestataires' AND policyname = 'analyses_prestataires_lecture';
  avant := q; q := replace(q, 'acces_pilotage_parc(d.parc_id)', 'acces_rapports_prestataires(d.parc_id)');
  IF q = avant THEN RAISE EXCEPTION 'analyses_prestataires_lecture : modification non appliquée'; END IF;
  EXECUTE format('ALTER POLICY analyses_prestataires_lecture ON public.analyses_rapports_prestataires USING (%s)', q);

  SELECT qual INTO q FROM pg_policies WHERE schemaname = 'public' AND tablename = 'levees_defauts_prestataires' AND policyname = 'levees_defauts_lecture';
  avant := q; q := replace(q, 'acces_pilotage_parc(d.parc_id)', 'acces_rapports_prestataires(d.parc_id)');
  IF q = avant THEN RAISE EXCEPTION 'levees_defauts_lecture : modification non appliquée'; END IF;
  EXECUTE format('ALTER POLICY levees_defauts_lecture ON public.levees_defauts_prestataires USING (%s)', q);

  -- Levée des défauts et fichiers des rapports (PDF, attestations)
  FOREACH def IN ARRAY ARRAY['public.lever_defauts_prestataire(uuid, jsonb, text, text, text)', 'public.acces_fichier_prestataire(text)'] LOOP
    q := pg_get_functiondef(def::regprocedure);
    avant := q; q := replace(q, 'acces_pilotage_parc(', 'acces_rapports_prestataires(');
    IF q = avant THEN RAISE EXCEPTION '% : modification non appliquée', def; END IF;
    EXECUTE q;
  END LOOP;
END $$;
