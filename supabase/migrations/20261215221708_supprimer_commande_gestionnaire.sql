-- Le chef d'équipe (gestionnaire des commandes) peut supprimer une commande de
-- n'importe qui tant qu'elle n'est pas livrée (stock pas encore entré).
-- Suppression douce : statut « annulee », la trace reste dans l'historique.
CREATE FUNCTION public.supprimer_commande(p_commande_id uuid, p_motif text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
DECLARE
  v_statut text;
  v_moi text;
BEGIN
  IF NOT est_gestionnaire_commandes() THEN
    RAISE EXCEPTION 'Accès refusé' USING ERRCODE = '42501';
  END IF;
  SELECT statut INTO v_statut FROM commandes WHERE id = p_commande_id FOR UPDATE;
  IF v_statut IS NULL THEN
    RAISE EXCEPTION 'Commande introuvable';
  END IF;
  IF v_statut = 'livree' THEN
    RAISE EXCEPTION 'Commande déjà livrée (produits entrés en stock) : impossible de la supprimer';
  END IF;
  IF v_statut IN ('annulee', 'refusee') THEN
    RAISE EXCEPTION 'Commande déjà annulée ou refusée';
  END IF;
  SELECT trim(prenom || ' ' || nom) INTO v_moi FROM utilisateurs WHERE id = current_utilisateur_id();
  UPDATE commandes
  SET statut = 'annulee',
      motif_refus = 'Supprimée par ' || COALESCE(v_moi, 'le chef d''équipe') || COALESCE(' : ' || NULLIF(trim(p_motif), ''), ''),
      traitee_le = now(),
      traitee_par_id = current_utilisateur_id()
  WHERE id = p_commande_id;
END;
$$;

REVOKE ALL ON FUNCTION public.supprimer_commande(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.supprimer_commande(uuid, text) TO authenticated;
