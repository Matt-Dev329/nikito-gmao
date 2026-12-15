/*
  # Index FK dossier_envoye_par_id (declarations_blesses)

  Maintient l'objectif « 0 FK sans index » : indexe la clé étrangère
  `dossier_envoye_par_id` ajoutée par la migration précédente.
  Script rejouable.
*/
CREATE INDEX IF NOT EXISTS idx_declarations_blesses_dossier_envoye_par
  ON public.declarations_blesses (dossier_envoye_par_id);
