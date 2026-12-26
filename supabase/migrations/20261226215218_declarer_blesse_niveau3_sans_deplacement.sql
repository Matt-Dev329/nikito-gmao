-- Blessé niveau 3 : la question « capacité à se déplacer seul » n'est plus posée.
-- declarer_blesse ne l'exige plus au niveau 3 et l'enregistre vide (NULL).
-- Seuls ces deux points de la fonction changent (remplacements vérifiés).
DO $migration$
DECLARE
  d text := pg_get_functiondef('public.declarer_blesse(uuid,jsonb,uuid)'::regprocedure);
  a1 text := $a$IF (p_donnees->>'peut_se_deplacer') IS NULL OR v_secouristes IS NULL$a$;
  b1 text := $b$IF ((p_donnees->>'peut_se_deplacer') IS NULL AND coalesce(p_donnees->>'niveau', '') <> '3') OR v_secouristes IS NULL$b$;
  a2 text := $a$    (p_donnees->>'peut_se_deplacer')::boolean,$a$;
  b2 text := $b$    CASE WHEN v_niveau = 3 THEN NULL ELSE (p_donnees->>'peut_se_deplacer')::boolean END,$b$;
BEGIN
  IF position(a1 IN d) = 0 OR position(a2 IN d) = 0 THEN
    RAISE EXCEPTION 'declarer_blesse : texte attendu introuvable, migration annulée';
  END IF;
  EXECUTE replace(replace(d, a1, b1), a2, b2);
END
$migration$;
