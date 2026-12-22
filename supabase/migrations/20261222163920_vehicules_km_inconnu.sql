-- Véhicules au kilométrage inconnu (0 km) : pas de plafond « kilométrage incohérent »
-- au premier relevé (véhicules attribués sans relevé de départ).
CREATE OR REPLACE FUNCTION public.prendre_vehicule(p_vehicule_id uuid, p_km integer, p_pris_le timestamptz DEFAULT NULL,
  p_retour_prevu_le timestamptz DEFAULT NULL, p_motif text DEFAULT NULL, p_staff_id uuid DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $function$
DECLARE
  v_moi uuid := _vehicule_appelant(p_staff_id);
  v_nom text;
  v_veh voitures%ROWTYPE;
  v_pris timestamptz := coalesce(p_pris_le, now());
  v_id uuid;
BEGIN
  IF v_moi IS NULL THEN
    RAISE EXCEPTION 'Connecte-toi à ALBA pour emprunter un véhicule' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_veh FROM voitures WHERE id = p_vehicule_id AND actif FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Véhicule introuvable'; END IF;
  IF EXISTS (SELECT 1 FROM voitures_emprunts WHERE vehicule_id = p_vehicule_id AND rendu_le IS NULL) THEN
    RAISE EXCEPTION 'Ce véhicule est déjà emprunté : il doit d''abord être rendu';
  END IF;
  IF p_km IS NULL OR p_km < v_veh.kilometrage THEN
    RAISE EXCEPTION 'Le kilométrage ne peut pas être inférieur au dernier relevé (% km)', v_veh.kilometrage;
  END IF;
  IF v_veh.kilometrage > 0 AND p_km > v_veh.kilometrage + 50000 THEN
    RAISE EXCEPTION 'Kilométrage incohérent (dernier relevé : % km)', v_veh.kilometrage;
  END IF;
  IF v_pris > now() + interval '1 day' OR v_pris < now() - interval '7 days' THEN
    RAISE EXCEPTION 'Date de prise invalide';
  END IF;
  IF p_retour_prevu_le IS NOT NULL AND p_retour_prevu_le < v_pris THEN
    RAISE EXCEPTION 'Le retour prévu doit être après la prise du véhicule';
  END IF;
  SELECT trim(coalesce(prenom, '') || ' ' || coalesce(nom, '')) INTO v_nom FROM utilisateurs WHERE id = v_moi;
  INSERT INTO voitures_emprunts (vehicule_id, utilisateur_id, emprunteur_nom, pris_le, km_depart, retour_prevu_le, motif)
  VALUES (p_vehicule_id, v_moi, coalesce(nullif(v_nom, ''), 'Inconnu'), v_pris, p_km, p_retour_prevu_le, left(nullif(trim(p_motif), ''), 300))
  RETURNING id INTO v_id;
  UPDATE voitures SET kilometrage = p_km WHERE id = p_vehicule_id;
  RETURN v_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.rendre_vehicule(p_emprunt_id uuid, p_km integer, p_probleme text DEFAULT NULL,
  p_staff_id uuid DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $function$
DECLARE
  v_moi uuid := _vehicule_appelant(p_staff_id);
  v_emp voitures_emprunts%ROWTYPE;
  v_veh voitures%ROWTYPE;
  v_pb text := left(nullif(trim(p_probleme), ''), 1000);
  v_html text;
  d record;
BEGIN
  IF v_moi IS NULL THEN
    RAISE EXCEPTION 'Connecte-toi à ALBA pour rendre un véhicule' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_emp FROM voitures_emprunts WHERE id = p_emprunt_id AND rendu_le IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Emprunt introuvable ou déjà clôturé'; END IF;
  IF v_emp.utilisateur_id IS DISTINCT FROM v_moi
     AND NOT coalesce((SELECT acces_vehicules FROM utilisateurs WHERE id = v_moi), false) THEN
    RAISE EXCEPTION 'Seule la personne qui a pris le véhicule peut le rendre' USING ERRCODE = '42501';
  END IF;
  IF p_km IS NULL OR p_km < v_emp.km_depart THEN
    RAISE EXCEPTION 'Le kilométrage de retour ne peut pas être inférieur à celui du départ (% km)', v_emp.km_depart;
  END IF;
  IF v_emp.km_depart > 0 AND p_km > v_emp.km_depart + 10000 THEN
    RAISE EXCEPTION 'Kilométrage incohérent (départ : % km)', v_emp.km_depart;
  END IF;
  UPDATE voitures_emprunts SET rendu_le = greatest(now(), pris_le), km_retour = p_km, probleme = v_pb WHERE id = p_emprunt_id;
  UPDATE voitures SET kilometrage = greatest(kilometrage, p_km) WHERE id = v_emp.vehicule_id RETURNING * INTO v_veh;

  -- Problème signalé au retour : dans le récap « Véhicules » du soir des gestionnaires
  IF v_pb IS NOT NULL THEN
    v_html := '<p><b>' || replace(replace(v_emp.emprunteur_nom, '<', '&lt;'), '>', '&gt;') || '</b> a signalé un problème au retour du véhicule <b>'
      || replace(replace(v_veh.immatriculation, '<', '&lt;'), '>', '&gt;') || '</b> (' || p_km || ' km) : '
      || replace(replace(v_pb, '<', '&lt;'), '>', '&gt;') || '</p><p><a href="https://nikito.tech/gmao/vehicules">Voir le véhicule</a></p>';
    FOR d IN SELECT email FROM utilisateurs WHERE acces_vehicules AND actif AND email IS NOT NULL LOOP
      INSERT INTO mails_recap (email, domaine, sujet, html)
      VALUES (d.email, 'Véhicules', '⚠️ Problème signalé · ' || v_veh.immatriculation, v_html);
    END LOOP;
  END IF;
END;
$function$;
