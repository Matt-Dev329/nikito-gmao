-- Commande automatique du stock : mini / maxi par pièce, commande groupée par parc chaque matin
ALTER TABLE public.pieces_detachees
  ADD COLUMN IF NOT EXISTS stock_max integer CHECK (stock_max IS NULL OR stock_max >= 0),
  ADD COLUMN IF NOT EXISTS produit_commande_id uuid REFERENCES public.commande_produits(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_pieces_detachees_produit_commande ON public.pieces_detachees (produit_commande_id);

COMMENT ON COLUMN public.pieces_detachees.stock_max IS
  'Stock maxi : si renseigné (> 0) avec un produit du catalogue, ALBA commande automatiquement (maxi − stock) quand le stock passe au mini ou en dessous.';

-- Lien pièce de stock -> produit du catalogue (Arcade : même nom, même activité)
UPDATE public.pieces_detachees pd
   SET produit_commande_id = cp.id
  FROM public.commande_produits cp
 WHERE pd.produit_commande_id IS NULL
   AND cp.actif
   AND cp.activite_id = pd.activite_id
   AND lower(trim(cp.nom)) = lower(trim(pd.nom));

-- Réglage mini / maxi (chef d'équipe et gestionnaires du stock)
CREATE OR REPLACE FUNCTION public.regler_seuils_piece(p_piece_id uuid, p_stock_min integer, p_stock_max integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF NOT peut_entrer_stock() THEN
    RAISE EXCEPTION 'Seul le chef d''équipe peut régler le mini et le maxi' USING ERRCODE = '42501';
  END IF;
  IF p_stock_min IS NULL OR p_stock_min < 0 THEN
    RAISE EXCEPTION 'Mini invalide';
  END IF;
  IF p_stock_max IS NOT NULL AND p_stock_max > 0 AND p_stock_max <= p_stock_min THEN
    RAISE EXCEPTION 'Le maxi doit être plus grand que le mini';
  END IF;
  UPDATE pieces_detachees
     SET stock_min = p_stock_min,
         stock_max = NULLIF(p_stock_max, 0),
         modifie_le = now()
   WHERE id = p_piece_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pièce introuvable';
  END IF;
END;
$function$;
REVOKE ALL ON FUNCTION public.regler_seuils_piece(uuid, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.regler_seuils_piece(uuid, integer, integer) TO authenticated;

-- Commandes automatiques : une commande par parc avec toutes les pièces au mini ou dessous
-- (quantité = maxi − stock), sauf si une commande de cette pièce est déjà en cours.
CREATE OR REPLACE FUNCTION public.commandes_auto_stock()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_project_url text := 'https://xhpykmhbahiikqbzwfkc.supabase.co';
  v_anon_key text := 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InhocHlrbWhiYWhpaWtxYnp3ZmtjIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzYyNTMzNzEsImV4cCI6MjA5MTgyOTM3MX0.w4oRRpCBC3KUUcmH00Af7nRgrz0RnuO5T1iXT36-bTo';
  v_demandeur uuid;
  g record;
  v_commande_id uuid;
  v_nb integer := 0;
BEGIN
  -- Demandeur : le chef d'équipe
  SELECT u.id INTO v_demandeur
  FROM utilisateurs u JOIN roles r ON r.id = u.role_id
  WHERE u.actif AND r.code = 'chef_maintenance'
  ORDER BY u.cree_le
  LIMIT 1;
  IF v_demandeur IS NULL THEN
    RETURN 0;
  END IF;

  FOR g IN
    SELECT pd.parc_id, a.sans_validation AS directe
    FROM pieces_detachees pd
    JOIN parcs pa ON pa.id = pd.parc_id AND pa.code <> 'MAR'
    JOIN commande_produits cp ON cp.id = pd.produit_commande_id AND cp.actif
    JOIN commande_activites a ON a.id = cp.activite_id AND a.actif
    WHERE NOT pd.est_formation
      AND pd.stock_max > 0
      AND pd.stock_actuel <= pd.stock_min
      AND pd.stock_max > pd.stock_actuel
      AND NOT EXISTS (
        SELECT 1 FROM commande_lignes cl JOIN commandes c ON c.id = cl.commande_id
        WHERE cl.piece_id = pd.id AND c.statut IN ('demandee', 'validee', 'commandee'))
    GROUP BY 1, 2
  LOOP
    INSERT INTO commandes (demandeur_id, parc_id, commentaire, directe, statut, traitee_le)
    VALUES (v_demandeur, g.parc_id,
            'Commande automatique ALBA : stock au mini, réassort jusqu''au maxi.',
            g.directe,
            CASE WHEN g.directe THEN 'validee' ELSE 'demandee' END,
            CASE WHEN g.directe THEN now() END)
    RETURNING id INTO v_commande_id;

    INSERT INTO commande_lignes (commande_id, produit_id, piece_id, activite_id, activite_nom, produit_nom,
                                 reference, unite, quantite, prix_unitaire)
    SELECT v_commande_id, cp.id, pd.id, a.id, a.nom, cp.nom, cp.reference, cp.unite,
           pd.stock_max - pd.stock_actuel, cp.prix_unitaire
    FROM pieces_detachees pd
    JOIN commande_produits cp ON cp.id = pd.produit_commande_id AND cp.actif
    JOIN commande_activites a ON a.id = cp.activite_id AND a.actif
    WHERE pd.parc_id = g.parc_id
      AND a.sans_validation = g.directe
      AND NOT pd.est_formation
      AND pd.stock_max > 0
      AND pd.stock_actuel <= pd.stock_min
      AND pd.stock_max > pd.stock_actuel
      AND NOT EXISTS (
        SELECT 1 FROM commande_lignes cl JOIN commandes c ON c.id = cl.commande_id
        WHERE cl.piece_id = pd.id AND c.statut IN ('demandee', 'validee', 'commandee'));

    UPDATE commandes SET total_estime = (
      SELECT sum(quantite * prix_unitaire) FROM commande_lignes WHERE commande_id = v_commande_id
    ) WHERE id = v_commande_id;

    BEGIN
      PERFORM net.http_post(
        url := v_project_url || '/functions/v1/notifier-commande',
        headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_anon_key),
        body := jsonb_build_object('commande_id', v_commande_id),
        timeout_milliseconds := 30000
      );
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
    v_nb := v_nb + 1;
  END LOOP;

  RETURN v_nb;
END;
$function$;
REVOKE ALL ON FUNCTION public.commandes_auto_stock() FROM PUBLIC, anon, authenticated;

-- Chaque matin vers 7 h (heure de Paris en hiver)
SELECT cron.schedule('gmao_commandes_auto_stock', '47 5 * * *', 'SELECT public.commandes_auto_stock()');
