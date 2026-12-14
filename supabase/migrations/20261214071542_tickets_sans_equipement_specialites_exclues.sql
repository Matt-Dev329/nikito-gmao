-- Techniciens Nikito : les tickets sans équipement précis (catégorie dans meta.categorie_id) d'une activité
-- exclue (arcade, karting) ne sont plus visibles, comme ceux rattachés à une machine.
DO $$
DECLARE q text; avant text; wc text;
BEGIN
  SELECT qual, with_check INTO q, wc FROM pg_policies WHERE schemaname = 'public' AND tablename = 'incidents' AND policyname = 'inc_direction_total';
  avant := q;
  q := replace(q,
    '((equipement_id IS NULL) AND (cardinality(( SELECT current_specialites() AS current_specialites)) = 0) AND',
    '((equipement_id IS NULL) AND (cardinality(( SELECT current_specialites() AS current_specialites)) = 0) AND (NOT COALESCE(((meta ->> ''categorie_id''::text) = ANY ((( SELECT current_specialites_exclues() AS current_specialites_exclues))::text[])), false)) AND');
  IF q = avant THEN RAISE EXCEPTION 'inc_direction_total : modification non appliquée'; END IF;
  IF wc IS NULL THEN
    EXECUTE format('ALTER POLICY inc_direction_total ON public.incidents USING (%s)', q);
  ELSE
    EXECUTE format('ALTER POLICY inc_direction_total ON public.incidents USING (%s) WITH CHECK (%s)', q, wc);
  END IF;
END $$;
