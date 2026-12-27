-- Blessé niveau 2 : le client est toujours à appeler (comme au niveau 3), avec
-- rappels tous les 3 jours jusqu'à validation de l'appel. Avant, c'était une case
-- facultative du formulaire. Seule l'expression de a_rappeler change (remplacement vérifié).
-- Les déclarations existantes ne sont pas modifiées.
DO $migration$
DECLARE
  d text := pg_get_functiondef('public.declarer_blesse(uuid,jsonb,uuid)'::regprocedure);
  a text := $a$v_niveau = 3 OR (v_niveau = 2 AND coalesce((p_donnees->>'a_rappeler')::boolean, false)),$a$;
  b text := $b$v_niveau IN (2, 3),$b$;
BEGIN
  IF position(a IN d) = 0 THEN
    RAISE EXCEPTION 'declarer_blesse : texte attendu introuvable, migration annulée';
  END IF;
  EXECUTE replace(d, a, b);
END
$migration$;
