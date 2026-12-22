-- QR véhicules sans compte ALBA : la personne tape son nom. L'accès est protégé par un
-- code secret contenu dans le QR imprimé (voitures_parametres.qr_jeton), lisible seulement
-- par les gestionnaires (acces_vehicules). Les comptes connectés continuent de fonctionner.

CREATE TABLE IF NOT EXISTS public.voitures_parametres (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  qr_jeton text NOT NULL DEFAULT encode(extensions.gen_random_bytes(12), 'hex')
);
INSERT INTO public.voitures_parametres (id) VALUES (true) ON CONFLICT DO NOTHING;
ALTER TABLE public.voitures_parametres ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.voitures_parametres FROM anon, authenticated;

ALTER TABLE public.voitures_emprunts ADD COLUMN IF NOT EXISTS rendu_par_nom text;

CREATE OR REPLACE FUNCTION public._voitures_jeton_valide(p_jeton text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $function$
  SELECT coalesce(length(p_jeton) >= 16 AND EXISTS (SELECT 1 FROM voitures_parametres WHERE qr_jeton = p_jeton), false);
$function$;
REVOKE ALL ON FUNCTION public._voitures_jeton_valide(text) FROM PUBLIC, anon, authenticated;

-- Code du QR (gestionnaires seulement) ; p_nouveau = true invalide les anciens QR imprimés
CREATE OR REPLACE FUNCTION public.voitures_qr_jeton(p_nouveau boolean DEFAULT false)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $function$
DECLARE v text;
BEGIN
  IF NOT acces_vehicules() THEN RAISE EXCEPTION 'Accès refusé' USING ERRCODE = '42501'; END IF;
  IF p_nouveau THEN
    UPDATE voitures_parametres SET qr_jeton = encode(extensions.gen_random_bytes(12), 'hex') WHERE id RETURNING qr_jeton INTO v;
  ELSE
    SELECT qr_jeton INTO v FROM voitures_parametres WHERE id;
  END IF;
  RETURN v;
END;
$function$;
REVOKE ALL ON FUNCTION public.voitures_qr_jeton(boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.voitures_qr_jeton(boolean) TO authenticated;

DROP FUNCTION IF EXISTS public.vehicules_qr(uuid);
DROP FUNCTION IF EXISTS public.prendre_vehicule(uuid, integer, timestamptz, timestamptz, text, uuid);
DROP FUNCTION IF EXISTS public.rendre_vehicule(uuid, integer, text, uuid);

-- Écran QR : liste des véhicules ; peut_rendre = la personne peut déclarer le retour
CREATE OR REPLACE FUNCTION public.vehicules_qr(p_staff_id uuid DEFAULT NULL, p_jeton text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $function$
DECLARE
  v_moi uuid := _vehicule_appelant(p_staff_id);
  v_jeton boolean := _voitures_jeton_valide(p_jeton);
  v_gest boolean;
BEGIN
  IF v_moi IS NULL AND NOT v_jeton THEN
    RAISE EXCEPTION 'Lien invalide : scanne le QR code collé dans le véhicule' USING ERRCODE = '42501';
  END IF;
  v_gest := coalesce((SELECT acces_vehicules FROM utilisateurs WHERE id = v_moi), false);
  RETURN jsonb_build_object(
    'moi', (SELECT jsonb_build_object('id', u.id, 'nom', trim(coalesce(u.prenom, '') || ' ' || coalesce(u.nom, ''))) FROM utilisateurs u WHERE u.id = v_moi),
    'vehicules', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', v.id, 'immatriculation', v.immatriculation,
               'libelle', trim(coalesce(v.marque, '') || ' ' || coalesce(v.modele, '')), 'kilometrage', v.kilometrage,
               'emprunt_id', e.id, 'emprunte_par', e.emprunteur_nom, 'pris_le', e.pris_le, 'km_depart', e.km_depart,
               'retour_prevu_le', e.retour_prevu_le, 'motif', e.motif,
               'a_moi', e.id IS NOT NULL AND e.utilisateur_id = v_moi,
               'peut_rendre', e.id IS NOT NULL AND (v_jeton OR v_gest OR e.utilisateur_id = v_moi))
             ORDER BY (e.utilisateur_id = v_moi) DESC NULLS LAST, v.immatriculation)
      FROM voitures v LEFT JOIN voitures_emprunts e ON e.vehicule_id = v.id AND e.rendu_le IS NULL
      WHERE v.actif), '[]'::jsonb));
END;
$function$;

CREATE OR REPLACE FUNCTION public.prendre_vehicule(p_vehicule_id uuid, p_km integer, p_pris_le timestamptz DEFAULT NULL,
  p_retour_prevu_le timestamptz DEFAULT NULL, p_motif text DEFAULT NULL, p_staff_id uuid DEFAULT NULL,
  p_jeton text DEFAULT NULL, p_nom text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $function$
DECLARE
  v_moi uuid := _vehicule_appelant(p_staff_id);
  v_nom text;
  v_veh voitures%ROWTYPE;
  v_pris timestamptz := coalesce(p_pris_le, now());
  v_id uuid;
BEGIN
  IF v_moi IS NOT NULL THEN
    SELECT trim(coalesce(prenom, '') || ' ' || coalesce(nom, '')) INTO v_nom FROM utilisateurs WHERE id = v_moi;
  ELSIF _voitures_jeton_valide(p_jeton) THEN
    v_nom := regexp_replace(trim(coalesce(p_nom, '')), '\s+', ' ', 'g');
    IF length(v_nom) < 3 OR length(v_nom) > 80 THEN
      RAISE EXCEPTION 'Indique ton prénom et ton nom';
    END IF;
  ELSE
    RAISE EXCEPTION 'Lien invalide : scanne le QR code collé dans le véhicule' USING ERRCODE = '42501';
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
  INSERT INTO voitures_emprunts (vehicule_id, utilisateur_id, emprunteur_nom, pris_le, km_depart, retour_prevu_le, motif)
  VALUES (p_vehicule_id, v_moi, coalesce(nullif(v_nom, ''), 'Inconnu'), v_pris, p_km, p_retour_prevu_le, left(nullif(trim(p_motif), ''), 300))
  RETURNING id INTO v_id;
  UPDATE voitures SET kilometrage = p_km WHERE id = p_vehicule_id;
  RETURN v_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.rendre_vehicule(p_emprunt_id uuid, p_km integer, p_probleme text DEFAULT NULL,
  p_staff_id uuid DEFAULT NULL, p_jeton text DEFAULT NULL, p_nom text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $function$
DECLARE
  v_moi uuid := _vehicule_appelant(p_staff_id);
  v_jeton boolean := _voitures_jeton_valide(p_jeton);
  v_par text;
  v_emp voitures_emprunts%ROWTYPE;
  v_veh voitures%ROWTYPE;
  v_pb text := left(nullif(trim(p_probleme), ''), 1000);
  v_html text;
  d record;
BEGIN
  IF v_moi IS NULL AND NOT v_jeton THEN
    RAISE EXCEPTION 'Lien invalide : scanne le QR code collé dans le véhicule' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_emp FROM voitures_emprunts WHERE id = p_emprunt_id AND rendu_le IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Emprunt introuvable ou déjà clôturé'; END IF;
  IF NOT v_jeton AND v_emp.utilisateur_id IS DISTINCT FROM v_moi
     AND NOT coalesce((SELECT acces_vehicules FROM utilisateurs WHERE id = v_moi), false) THEN
    RAISE EXCEPTION 'Seule la personne qui a pris le véhicule peut le rendre' USING ERRCODE = '42501';
  END IF;
  IF v_moi IS NOT NULL THEN
    SELECT trim(coalesce(prenom, '') || ' ' || coalesce(nom, '')) INTO v_par FROM utilisateurs WHERE id = v_moi;
  ELSE
    v_par := nullif(left(regexp_replace(trim(coalesce(p_nom, '')), '\s+', ' ', 'g'), 80), '');
  END IF;
  IF p_km IS NULL OR p_km < v_emp.km_depart THEN
    RAISE EXCEPTION 'Le kilométrage de retour ne peut pas être inférieur à celui du départ (% km)', v_emp.km_depart;
  END IF;
  IF v_emp.km_depart > 0 AND p_km > v_emp.km_depart + 10000 THEN
    RAISE EXCEPTION 'Kilométrage incohérent (départ : % km)', v_emp.km_depart;
  END IF;
  UPDATE voitures_emprunts SET rendu_le = greatest(now(), pris_le), km_retour = p_km, probleme = v_pb, rendu_par_nom = v_par
  WHERE id = p_emprunt_id;
  UPDATE voitures SET kilometrage = greatest(kilometrage, p_km) WHERE id = v_emp.vehicule_id RETURNING * INTO v_veh;

  -- Problème signalé au retour : dans le récap « Véhicules » du soir des gestionnaires
  IF v_pb IS NOT NULL THEN
    v_html := '<p><b>' || replace(replace(coalesce(v_par, v_emp.emprunteur_nom), '<', '&lt;'), '>', '&gt;') || '</b> a signalé un problème au retour du véhicule <b>'
      || replace(replace(v_veh.immatriculation, '<', '&lt;'), '>', '&gt;') || '</b> (' || p_km || ' km) : '
      || replace(replace(v_pb, '<', '&lt;'), '>', '&gt;') || '</p><p><a href="https://nikito.tech/gmao/vehicules">Voir le véhicule</a></p>';
    FOR d IN SELECT email FROM utilisateurs WHERE acces_vehicules AND actif AND email IS NOT NULL LOOP
      INSERT INTO mails_recap (email, domaine, sujet, html)
      VALUES (d.email, 'Véhicules', '⚠️ Problème signalé · ' || v_veh.immatriculation, v_html);
    END LOOP;
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION public.vehicules_qr(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.prendre_vehicule(uuid, integer, timestamptz, timestamptz, text, uuid, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rendre_vehicule(uuid, integer, text, uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.vehicules_qr(uuid, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prendre_vehicule(uuid, integer, timestamptz, timestamptz, text, uuid, text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rendre_vehicule(uuid, integer, text, uuid, text, text) TO anon, authenticated;
