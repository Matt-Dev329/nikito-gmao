-- Inventaire d'un rayon (parc + domaine) : on saisit le nombre réel de cartons.
-- Commande automatique : le lundi à 6 h (heure de Paris) au lieu de chaque matin.
CREATE OR REPLACE FUNCTION public.inventaire_stock(p_comptes jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  e jsonb;
  v_piece pieces_detachees%ROWTYPE;
  v_qte integer;
  v_nb integer := 0;
BEGIN
  IF current_utilisateur_id() IS NULL THEN
    RAISE EXCEPTION 'Non authentifié';
  END IF;
  IF p_comptes IS NULL OR jsonb_typeof(p_comptes) <> 'array' THEN
    RAISE EXCEPTION 'Inventaire vide';
  END IF;
  FOR e IN SELECT * FROM jsonb_array_elements(p_comptes) LOOP
    v_qte := (e->>'quantite')::integer;
    IF v_qte IS NULL OR v_qte < 0 THEN
      RAISE EXCEPTION 'Quantité invalide';
    END IF;
    SELECT * INTO v_piece FROM pieces_detachees WHERE id = (e->>'piece_id')::uuid FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Pièce introuvable';
    END IF;
    IF NOT peut_gerer_piece(v_piece.activite_id) THEN
      RAISE EXCEPTION 'Inventaire non autorisé pour « % »', v_piece.nom USING ERRCODE = '42501';
    END IF;
    IF v_piece.parc_id IS NOT NULL AND NOT (
      v_piece.parc_id = ANY (current_parc_ids())
      OR current_role_code()::text IN ('direction', 'chef_maintenance', 'admin_it')
      OR est_gestionnaire_commandes()) THEN
      RAISE EXCEPTION 'Parc non autorisé' USING ERRCODE = '42501';
    END IF;
    IF v_piece.stock_actuel IS DISTINCT FROM v_qte THEN
      UPDATE pieces_detachees SET stock_actuel = v_qte, modifie_le = now() WHERE id = v_piece.id;
      v_nb := v_nb + 1;
    END IF;
  END LOOP;
  RETURN v_nb;
END;
$function$;
REVOKE ALL ON FUNCTION public.inventaire_stock(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.inventaire_stock(jsonb) TO authenticated;

SELECT cron.unschedule('gmao_commandes_auto_stock');
-- 04:00 et 05:00 UTC le lundi : seul le passage qui tombe à 6 h à Paris commande (été comme hiver)
SELECT cron.schedule('gmao_commandes_auto_stock', '0 4,5 * * 1',
  $$SELECT public.commandes_auto_stock() WHERE extract(hour FROM now() AT TIME ZONE 'Europe/Paris') = 6$$);
