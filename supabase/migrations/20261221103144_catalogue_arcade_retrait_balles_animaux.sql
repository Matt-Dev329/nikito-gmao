-- Catalogue Arcade : retrait des « Balles animaux » (catalogue et stock)
UPDATE public.commande_produits cp
   SET actif = false, modifie_le = now()
  FROM public.commande_activites a
 WHERE a.id = cp.activite_id AND a.nom = 'Arcade' AND cp.nom = 'Balles animaux';

DELETE FROM public.pieces_detachees pd
 WHERE pd.reference LIKE 'ARC-BALLANIM-%'
   AND NOT EXISTS (SELECT 1 FROM public.commande_lignes x WHERE x.piece_id = pd.id)
   AND NOT EXISTS (SELECT 1 FROM public.pieces_utilisees x WHERE x.piece_id = pd.id)
   AND NOT EXISTS (SELECT 1 FROM public.factures_stock_lignes x WHERE x.piece_id = pd.id)
   AND NOT EXISTS (SELECT 1 FROM public.catalogue_pieces x WHERE x.piece_id = pd.id);
