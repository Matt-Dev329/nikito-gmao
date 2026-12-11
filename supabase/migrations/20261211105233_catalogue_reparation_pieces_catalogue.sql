-- Catalogue de réparation : les fiches s'appuient aussi sur le catalogue de pièces de l'activité (Commander)
DO $$
DECLARE def text; avant text;
BEGIN
  def := pg_get_functiondef('public.donnees_catalogue_reparation(uuid)'::regprocedure);
  avant := def;
  def := replace(def, $r$    'fiches_existantes', coalesce($r$, $r$    'catalogue_pieces', coalesce((SELECT jsonb_agg(jsonb_build_object('produit_id', cp.id, 'reference', nullif(trim(coalesce(cp.reference, '')), ''),
        'nom', cp.nom, 'famille', nullif(trim(coalesce(cp.categorie, '') || ' ' || coalesce(cp.sous_categorie, '')), '')) ORDER BY cp.categorie, cp.ordre)
      FROM (SELECT p.* FROM commande_produits p JOIN commande_activites a ON a.id = p.activite_id
            WHERE p.actif AND v_cat.activite IS NOT NULL AND lower(a.nom) = lower(v_cat.activite)
            ORDER BY p.categorie, p.ordre LIMIT 400) cp), '[]'::jsonb),
    'fiches_existantes', coalesce($r$);
  IF def = avant THEN RAISE EXCEPTION 'donnees_catalogue_reparation : modification non appliquée'; END IF;
  EXECUTE def;
END $$;

-- Nouvelle rédaction (fiches simplifiées) : tous les types d'équipement sont repris au prochain passage
DELETE FROM public.catalogue_reparation_suivi;
