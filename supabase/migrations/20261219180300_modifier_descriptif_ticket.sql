-- Modifier le descriptif d'un ticket : direction, chef de maintenance,
-- directeurs de parc (leurs parcs) et managers principaux (parcs où ils ont le badge MGR).
-- L'ancien texte est gardé dans l'historique du ticket.
CREATE OR REPLACE FUNCTION public.peut_modifier_descriptif_ticket(p_incident_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
SET row_security TO 'off'
AS $function$
SELECT CASE (SELECT current_role_code())
  WHEN 'direction' THEN true
  WHEN 'chef_maintenance' THEN true
  WHEN 'directeur_parc' THEN parcs_du_ticket(p_incident_id) && current_parc_ids()
  WHEN 'manager_parc' THEN parcs_du_ticket(p_incident_id) && parcs_manager_principal()
  ELSE false
END;
$function$;

CREATE OR REPLACE FUNCTION public.modifier_descriptif_ticket(p_incident_id uuid, p_description text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_ancien text;
  v_nouveau text := nullif(trim(p_description), '');
BEGIN
  IF NOT peut_modifier_descriptif_ticket(p_incident_id) THEN
    RAISE EXCEPTION 'Tu ne peux pas modifier le descriptif de ce ticket' USING ERRCODE = '42501';
  END IF;
  SELECT description INTO v_ancien FROM incidents WHERE id = p_incident_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Ticket introuvable';
  END IF;
  IF v_ancien IS NOT DISTINCT FROM v_nouveau THEN
    RETURN;
  END IF;
  UPDATE incidents SET description = v_nouveau WHERE id = p_incident_id;
  INSERT INTO incidents_historique (incident_id, par_id, action, detail)
  VALUES (p_incident_id, (SELECT current_utilisateur_id()), 'descriptif_modifie',
          'Avant : ' || coalesce(v_ancien, '(vide)'));
END;
$function$;

REVOKE ALL ON FUNCTION public.peut_modifier_descriptif_ticket(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.modifier_descriptif_ticket(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.peut_modifier_descriptif_ticket(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.modifier_descriptif_ticket(uuid, text) TO authenticated;
