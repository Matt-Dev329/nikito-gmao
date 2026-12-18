-- Fiches techniques arcade (dépannage de niveau 1) : table de référence + lien
-- machines + journal des résolutions de 1re ligne + RPC staff (SECURITY DEFINER).

-- 1) Table de référence des fiches (définies une fois, réutilisées par modèle)
CREATE TABLE IF NOT EXISTS arcade_fiches_techniques (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  modele text NOT NULL,
  mots_cles text[] NOT NULL DEFAULT '{}',
  but_du_jeu text,
  utilisation text,
  etapes_niveau1 jsonb NOT NULL DEFAULT '[]'::jsonb,  -- [{"ordre":1,"texte":"..."}]
  source text DEFAULT 'Jeux Argentanais 2024',
  cree_le timestamptz NOT NULL DEFAULT now(),
  modifie_le timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE arcade_fiches_techniques IS 'Fiches techniques des jeux d''arcade (Benjamin Guy / Jeux Argentanais) : but, utilisation et gestes de dépannage de niveau 1 réalisables par le staff. Réutilisées par modèle dans tous les parcs.';

ALTER TABLE arcade_fiches_techniques ENABLE ROW LEVEL SECURITY;
-- Lecture ouverte : le staff PIN (anon) doit consulter la fiche lors d'un signalement
DROP POLICY IF EXISTS arcade_fiches_select ON arcade_fiches_techniques;
CREATE POLICY arcade_fiches_select ON arcade_fiches_techniques FOR SELECT TO anon, authenticated USING (true);
-- Écriture : aucune policy => réservée au service_role (back-office / seed)

-- 2) Lien machine -> fiche (renseigné par rapprochement de libellé)
ALTER TABLE equipements ADD COLUMN IF NOT EXISTS fiche_arcade_id uuid REFERENCES arcade_fiches_techniques(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_equipements_fiche_arcade ON equipements(fiche_arcade_id) WHERE fiche_arcade_id IS NOT NULL;
COMMENT ON COLUMN equipements.fiche_arcade_id IS 'Fiche technique arcade (dépannage niveau 1) rattachée à cette machine, le cas échéant.';

-- 3) Journal des pannes résolues au niveau 1 (sans incident créé)
CREATE TABLE IF NOT EXISTS arcade_resolutions_niveau1 (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  equipement_id uuid NOT NULL REFERENCES equipements(id) ON DELETE CASCADE,
  fiche_arcade_id uuid REFERENCES arcade_fiches_techniques(id) ON DELETE SET NULL,
  parc_id uuid REFERENCES parcs(id),
  resolu_par_id uuid REFERENCES utilisateurs(id),
  resolu_par_nom text,
  etape_resolue text,
  cree_le timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE arcade_resolutions_niveau1 IS 'Journal des pannes arcade réglées par le staff au niveau 1 (dépannage de 1re ligne), sans création d''incident.';
CREATE INDEX IF NOT EXISTS idx_arcade_resol_n1_equip ON arcade_resolutions_niveau1(equipement_id);
CREATE INDEX IF NOT EXISTS idx_arcade_resol_n1_parc ON arcade_resolutions_niveau1(parc_id, cree_le DESC);

ALTER TABLE arcade_resolutions_niveau1 ENABLE ROW LEVEL SECURITY;
-- Lecture : rôles internes avec accès incidents (managers et au-dessus)
DROP POLICY IF EXISTS arcade_resol_n1_select ON arcade_resolutions_niveau1;
CREATE POLICY arcade_resol_n1_select ON arcade_resolutions_niveau1 FOR SELECT TO authenticated
  USING ((SELECT current_role_code())::text IN ('direction','chef_maintenance','directeur_parc','manager_parc','admin_it'));
-- Écriture : via la RPC SECURITY DEFINER ci-dessous uniquement

-- 4) RPC staff pour journaliser une résolution niveau 1 (staff PIN = pas d'auth.uid())
CREATE OR REPLACE FUNCTION arcade_resoudre_niveau1(
  p_equipement_id uuid,
  p_resolu_par_id uuid DEFAULT NULL,
  p_etape_resolue text DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_parc uuid;
  v_fiche uuid;
  v_nom text;
  v_id uuid;
BEGIN
  SELECT parc_id, fiche_arcade_id INTO v_parc, v_fiche FROM equipements WHERE id = p_equipement_id;
  IF v_parc IS NULL THEN
    RAISE EXCEPTION 'Équipement introuvable';
  END IF;
  IF p_resolu_par_id IS NOT NULL THEN
    SELECT NULLIF(trim(coalesce(prenom,'') || ' ' || coalesce(nom,'')), '') INTO v_nom
    FROM utilisateurs WHERE id = p_resolu_par_id;
  END IF;
  INSERT INTO arcade_resolutions_niveau1(equipement_id, fiche_arcade_id, parc_id, resolu_par_id, resolu_par_nom, etape_resolue)
  VALUES (p_equipement_id, v_fiche, v_parc, p_resolu_par_id, v_nom, left(p_etape_resolue, 500))
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

REVOKE ALL ON FUNCTION arcade_resoudre_niveau1(uuid, uuid, text) FROM public;
GRANT EXECUTE ON FUNCTION arcade_resoudre_niveau1(uuid, uuid, text) TO anon, authenticated;
