-- Suivi des véhicules de la société (kilométrage, révisions, CT, assurance, emprunts).
-- Gestion réservée aux comptes utilisateurs.acces_vehicules (Ryad + Matthieu).
-- Emprunt / retour par QR code : tout compte ALBA actif (connecté ou staff PIN), via RPC.

ALTER TABLE public.utilisateurs ADD COLUMN IF NOT EXISTS acces_vehicules boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION public.acces_vehicules()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $function$
  SELECT coalesce((SELECT u.acces_vehicules FROM utilisateurs u WHERE u.id = current_utilisateur_id() AND u.actif), false);
$function$;
REVOKE ALL ON FUNCTION public.acces_vehicules() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.acces_vehicules() TO authenticated, service_role;

CREATE TABLE IF NOT EXISTS public.voitures (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  immatriculation text NOT NULL CHECK (length(trim(immatriculation)) BETWEEN 2 AND 20),
  marque text,
  modele text,
  annee integer CHECK (annee IS NULL OR annee BETWEEN 1950 AND 2100),
  kilometrage integer NOT NULL DEFAULT 0 CHECK (kilometrage >= 0),
  prochain_ct date,
  prochaine_revision date,
  revision_km integer CHECK (revision_km IS NULL OR revision_km > 0),
  assurance_echeance date,
  notes text,
  actif boolean NOT NULL DEFAULT true,
  cree_le timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_voitures_immat_actif
  ON public.voitures (upper(regexp_replace(immatriculation, '[^A-Za-z0-9]', '', 'g'))) WHERE actif;

CREATE TABLE IF NOT EXISTS public.voitures_entretiens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicule_id uuid NOT NULL REFERENCES public.voitures(id) ON DELETE CASCADE,
  type text NOT NULL CHECK (type IN ('revision', 'ct', 'reparation', 'pneus', 'assurance', 'autre')),
  date_entretien date NOT NULL DEFAULT current_date,
  kilometrage integer CHECK (kilometrage IS NULL OR kilometrage >= 0),
  cout numeric(10, 2) CHECK (cout IS NULL OR cout >= 0),
  prestataire text,
  notes text,
  cree_par_id uuid REFERENCES public.utilisateurs(id) ON DELETE SET NULL,
  cree_le timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_voitures_entretiens_vehicule ON public.voitures_entretiens (vehicule_id, date_entretien DESC);
CREATE INDEX IF NOT EXISTS idx_voitures_entretiens_cree_par ON public.voitures_entretiens (cree_par_id);

CREATE TABLE IF NOT EXISTS public.voitures_emprunts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicule_id uuid NOT NULL REFERENCES public.voitures(id) ON DELETE CASCADE,
  utilisateur_id uuid REFERENCES public.utilisateurs(id) ON DELETE SET NULL,
  emprunteur_nom text NOT NULL,
  pris_le timestamptz NOT NULL DEFAULT now(),
  km_depart integer NOT NULL CHECK (km_depart >= 0),
  retour_prevu_le timestamptz,
  motif text,
  rendu_le timestamptz,
  km_retour integer,
  probleme text,
  cree_le timestamptz NOT NULL DEFAULT now(),
  CHECK (km_retour IS NULL OR km_retour >= km_depart),
  CHECK (rendu_le IS NULL OR rendu_le >= pris_le)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_voitures_emprunt_en_cours ON public.voitures_emprunts (vehicule_id) WHERE rendu_le IS NULL;
CREATE INDEX IF NOT EXISTS idx_voitures_emprunts_vehicule ON public.voitures_emprunts (vehicule_id, pris_le DESC);
CREATE INDEX IF NOT EXISTS idx_voitures_emprunts_utilisateur ON public.voitures_emprunts (utilisateur_id);

CREATE TABLE IF NOT EXISTS public.voitures_alertes_envoyees (
  vehicule_id uuid NOT NULL REFERENCES public.voitures(id) ON DELETE CASCADE,
  type text NOT NULL,
  echeance text NOT NULL,
  palier text NOT NULL,
  envoye_le timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (vehicule_id, type, echeance, palier)
);

ALTER TABLE public.voitures ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.voitures_entretiens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.voitures_emprunts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.voitures_alertes_envoyees ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.voitures, public.voitures_entretiens, public.voitures_emprunts, public.voitures_alertes_envoyees FROM anon;
REVOKE ALL ON public.voitures_alertes_envoyees FROM authenticated;

CREATE POLICY voitures_gestion ON public.voitures FOR ALL TO authenticated
  USING ((SELECT acces_vehicules())) WITH CHECK ((SELECT acces_vehicules()));
CREATE POLICY voitures_entretiens_gestion ON public.voitures_entretiens FOR ALL TO authenticated
  USING ((SELECT acces_vehicules())) WITH CHECK ((SELECT acces_vehicules()));
CREATE POLICY voitures_emprunts_gestion ON public.voitures_emprunts FOR ALL TO authenticated
  USING ((SELECT acces_vehicules())) WITH CHECK ((SELECT acces_vehicules()));

-- Appelant : compte connecté, sinon staff PIN (même schéma que declarer_blesse)
CREATE OR REPLACE FUNCTION public._vehicule_appelant(p_staff_id uuid)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $function$
  SELECT coalesce(
    (SELECT u.id FROM utilisateurs u WHERE u.id = current_utilisateur_id() AND u.actif),
    (SELECT u.id FROM utilisateurs u WHERE u.id = p_staff_id AND u.actif AND current_utilisateur_id() IS NULL));
$function$;
REVOKE ALL ON FUNCTION public._vehicule_appelant(uuid) FROM PUBLIC, anon, authenticated;

-- Écran QR : mes emprunts en cours + liste des véhicules (disponibles ou non)
CREATE OR REPLACE FUNCTION public.vehicules_qr(p_staff_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $function$
DECLARE
  v_moi uuid := _vehicule_appelant(p_staff_id);
BEGIN
  IF v_moi IS NULL THEN
    RAISE EXCEPTION 'Connecte-toi à ALBA pour emprunter un véhicule' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object(
    'moi', (SELECT jsonb_build_object('id', u.id, 'nom', trim(coalesce(u.prenom, '') || ' ' || coalesce(u.nom, ''))) FROM utilisateurs u WHERE u.id = v_moi),
    'en_cours', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', e.id, 'vehicule_id', v.id, 'immatriculation', v.immatriculation,
               'libelle', trim(coalesce(v.marque, '') || ' ' || coalesce(v.modele, '')), 'pris_le', e.pris_le,
               'km_depart', e.km_depart, 'retour_prevu_le', e.retour_prevu_le, 'motif', e.motif) ORDER BY e.pris_le)
      FROM voitures_emprunts e JOIN voitures v ON v.id = e.vehicule_id
      WHERE e.utilisateur_id = v_moi AND e.rendu_le IS NULL), '[]'::jsonb),
    'vehicules', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', v.id, 'immatriculation', v.immatriculation,
               'libelle', trim(coalesce(v.marque, '') || ' ' || coalesce(v.modele, '')), 'kilometrage', v.kilometrage,
               'emprunte_par', e.emprunteur_nom, 'retour_prevu_le', e.retour_prevu_le) ORDER BY v.immatriculation)
      FROM voitures v LEFT JOIN voitures_emprunts e ON e.vehicule_id = v.id AND e.rendu_le IS NULL
      WHERE v.actif), '[]'::jsonb));
END;
$function$;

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
  IF p_km > v_veh.kilometrage + 50000 THEN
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
  IF p_km > v_emp.km_depart + 10000 THEN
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

REVOKE ALL ON FUNCTION public.vehicules_qr(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.prendre_vehicule(uuid, integer, timestamptz, timestamptz, text, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rendre_vehicule(uuid, integer, text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.vehicules_qr(uuid) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prendre_vehicule(uuid, integer, timestamptz, timestamptz, text, uuid) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rendre_vehicule(uuid, integer, text, uuid) TO anon, authenticated;

-- Alertes d'échéance (CT, révision, assurance) : 30 jours avant puis le jour J ; révision au km : 1 000 km avant puis dépassée.
-- Ajoutées au récap « Véhicules » de 18 h des gestionnaires.
CREATE OR REPLACE FUNCTION public.vehicules_alertes()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $function$
DECLARE
  a record;
  d record;
  v_lignes text := '';
  v_n integer := 0;
  v_html text;
BEGIN
  FOR a IN
    WITH ech AS (
      SELECT v.id, v.immatriculation, x.type, x.libelle, x.dte
      FROM voitures v
      CROSS JOIN LATERAL (VALUES ('ct', 'Contrôle technique', v.prochain_ct),
                                 ('revision', 'Révision', v.prochaine_revision),
                                 ('assurance', 'Assurance', v.assurance_echeance)) x(type, libelle, dte)
      WHERE v.actif AND x.dte IS NOT NULL
    ), cand AS (
      SELECT id, immatriculation, type, dte::text AS echeance,
             CASE WHEN dte <= current_date THEN 'jour' ELSE '30j' END AS palier,
             libelle || CASE WHEN dte < current_date THEN ' dépassé(e) depuis le ' WHEN dte = current_date THEN ' aujourd''hui, le ' ELSE ' le ' END
               || to_char(dte, 'DD/MM/YYYY') AS texte
      FROM ech WHERE dte <= current_date + 30
      UNION ALL
      SELECT v.id, v.immatriculation, 'revision_km', v.revision_km::text,
             CASE WHEN v.kilometrage >= v.revision_km THEN 'depasse' ELSE '1000km' END,
             'Révision à ' || v.revision_km || ' km (compteur : ' || v.kilometrage || ' km)'
      FROM voitures v WHERE v.actif AND v.revision_km IS NOT NULL AND v.kilometrage >= v.revision_km - 1000
    )
    SELECT c.* FROM cand c
    WHERE NOT EXISTS (SELECT 1 FROM voitures_alertes_envoyees e
                      WHERE e.vehicule_id = c.id AND e.type = c.type AND e.echeance = c.echeance AND e.palier = c.palier)
    ORDER BY c.immatriculation, c.type
  LOOP
    INSERT INTO voitures_alertes_envoyees (vehicule_id, type, echeance, palier) VALUES (a.id, a.type, a.echeance, a.palier)
    ON CONFLICT DO NOTHING;
    v_lignes := v_lignes || '<li><b>' || replace(replace(a.immatriculation, '<', '&lt;'), '>', '&gt;') || '</b> : ' || a.texte || '</li>';
    v_n := v_n + 1;
  END LOOP;

  IF v_n > 0 THEN
    v_html := '<p>Échéances véhicules à prévoir :</p><ul>' || v_lignes || '</ul><p><a href="https://nikito.tech/gmao/vehicules">Ouvrir le suivi des véhicules</a></p>';
    FOR d IN SELECT email FROM utilisateurs WHERE acces_vehicules AND actif AND email IS NOT NULL LOOP
      INSERT INTO mails_recap (email, domaine, sujet, html)
      VALUES (d.email, 'Véhicules', '🚗 ' || v_n || ' échéance' || CASE WHEN v_n > 1 THEN 's' ELSE '' END || ' véhicule à prévoir', v_html);
    END LOOP;
  END IF;
  RETURN v_n;
END;
$function$;
REVOKE ALL ON FUNCTION public.vehicules_alertes() FROM PUBLIC, anon, authenticated;

SELECT cron.schedule('gmao_vehicules_alertes', '7 14 * * *', 'SELECT public.vehicules_alertes()');

UPDATE public.utilisateurs SET acces_vehicules = true
WHERE actif AND ((lower(prenom) = 'ryad' AND lower(nom) = 'neki') OR (lower(prenom) = 'matthieu' AND lower(nom) = 'monnoir'));
