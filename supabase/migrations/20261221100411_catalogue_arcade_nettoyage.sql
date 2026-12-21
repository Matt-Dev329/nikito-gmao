-- Catalogue Arcade : une seule eau (bidon 20 L), boules rainbow or à Domus seulement,
-- retrait des petites balles à gain et des balles rebondissantes, « Balles en mousse » -> « Balle bus »
UPDATE public.commande_produits cp
   SET actif = false, modifie_le = now()
  FROM public.commande_activites a
 WHERE a.id = cp.activite_id AND a.nom = 'Arcade'
   AND cp.nom IN ('Petite balles à gain', 'Balles rebondissantes', 'Eau déminéralisée', 'Eau déminéralisée — bidon 5 L');

UPDATE public.commande_produits cp
   SET parc_ids = ARRAY[(SELECT id FROM public.parcs WHERE code = 'DOM')], modifie_le = now()
  FROM public.commande_activites a
 WHERE a.id = cp.activite_id AND a.nom = 'Arcade' AND cp.nom = 'Boules rainbow or';

UPDATE public.commande_produits cp
   SET nom = 'Balle bus', modifie_le = now()
  FROM public.commande_activites a
 WHERE a.id = cp.activite_id AND a.nom = 'Arcade' AND cp.nom = 'Balles en mousse';
UPDATE public.pieces_detachees
   SET nom = 'Balle bus', modifie_le = now()
 WHERE reference LIKE 'ARC-BALLMOUS-%';

-- Stock : retrait des fiches de ces produits (aucun mouvement, commande ni facture rattachés)
DELETE FROM public.pieces_detachees pd
 WHERE (pd.reference ~ '^ARC-(PTBALLGAIN|BALLREB|EAUDEMIN|EAU5L)-'
        OR pd.reference IN ('ARC-RAINB-OR-ALF', 'ARC-RAINB-OR-FRA', 'ARC-RAINB-OR-SGB'))
   AND NOT EXISTS (SELECT 1 FROM public.commande_lignes x WHERE x.piece_id = pd.id)
   AND NOT EXISTS (SELECT 1 FROM public.pieces_utilisees x WHERE x.piece_id = pd.id)
   AND NOT EXISTS (SELECT 1 FROM public.factures_stock_lignes x WHERE x.piece_id = pd.id)
   AND NOT EXISTS (SELECT 1 FROM public.catalogue_pieces x WHERE x.piece_id = pd.id);
