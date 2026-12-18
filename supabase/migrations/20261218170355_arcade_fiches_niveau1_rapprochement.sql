-- Enrichissement des mots-clés pour rattraper des bornes pointant clairement
-- vers une fiche existante (variantes d'orthographe / d'espacement des libellés).
UPDATE arcade_fiches_techniques SET mots_cles = mots_cles || ARRAY['baby foot']   WHERE modele = 'Super Kixx / Babyfoot' AND NOT ('baby foot' = ANY(mots_cles));
UPDATE arcade_fiches_techniques SET mots_cles = mots_cles || ARRAY['lolipop']     WHERE modele = 'Lollipop'              AND NOT ('lolipop' = ANY(mots_cles));
UPDATE arcade_fiches_techniques SET mots_cles = mots_cles || ARRAY['mine craft']  WHERE modele = 'Minecraft'             AND NOT ('mine craft' = ANY(mots_cles));
UPDATE arcade_fiches_techniques SET mots_cles = mots_cles || ARRAY['jet ski','jet wave','wave rider'] WHERE modele = 'X-Treme (jet-ski)' AND NOT ('jet ski' = ANY(mots_cles));
UPDATE arcade_fiches_techniques SET mots_cles = mots_cles || ARRAY['basket sonic'] WHERE modele = 'Basketball Pro'       AND NOT ('basket sonic' = ANY(mots_cles));

-- Remplissage déterministe du lien borne -> fiche (mot-clé le plus long = le plus spécifique).
-- Activité Arcade uniquement, bornes non archivées, sur les 4 parcs.
WITH eq AS (
  SELECT e.id, lower(e.libelle) AS lib
  FROM equipements e
  JOIN categories_equipement ce ON ce.id = e.categorie_id
  WHERE ce.activite ILIKE '%arcade%' AND e.statut <> 'archive'
),
matches AS (
  SELECT eq.id, f.id AS fiche_id, length(kw) AS kwlen
  FROM eq
  JOIN arcade_fiches_techniques f ON TRUE
  JOIN LATERAL unnest(f.mots_cles) AS kw ON eq.lib LIKE '%' || kw || '%'
),
best AS (
  SELECT DISTINCT ON (id) id, fiche_id
  FROM matches
  ORDER BY id, kwlen DESC, fiche_id
)
UPDATE equipements e
SET fiche_arcade_id = best.fiche_id
FROM best
WHERE e.id = best.id
  AND e.fiche_arcade_id IS DISTINCT FROM best.fiche_id;
