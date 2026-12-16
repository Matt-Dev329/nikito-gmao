ALTER TABLE declarations_blesses ADD COLUMN IF NOT EXISTS roller_decharge jsonb;
COMMENT ON COLUMN declarations_blesses.roller_decharge IS 'Décharge Roller rattachée automatiquement (signataire, date de naissance, n° signedWaiverId, niveau de confiance du matching) quand la réf de booking est absente.';
