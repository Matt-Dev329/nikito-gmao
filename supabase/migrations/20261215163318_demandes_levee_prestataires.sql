-- Demande au prestataire d'un rapport mis à jour (levée de réserves) :
-- défauts corrigés regroupés, envoyés par mail avec les photos des corrections.
CREATE TABLE public.demandes_levee_prestataires (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  prestataire text NOT NULL,
  email_destinataire text NOT NULL CHECK (email_destinataire ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  points jsonb NOT NULL CHECK (jsonb_typeof(points) = 'array' AND jsonb_array_length(points) > 0),
  message text,
  statut text NOT NULL DEFAULT 'a_envoyer' CHECK (statut IN ('a_envoyer', 'en_cours', 'envoye', 'erreur')),
  erreur text,
  demande_par_id uuid REFERENCES public.utilisateurs(id),
  cree_le timestamptz NOT NULL DEFAULT now(),
  envoye_le timestamptz
);
CREATE INDEX demandes_levee_prestataires_demande_par_idx ON public.demandes_levee_prestataires (demande_par_id);
-- Pas de lecture directe : tout passe par les fonctions ci-dessous
ALTER TABLE public.demandes_levee_prestataires ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION public.demander_rapport_levee(p_prestataire text, p_email text, p_message text, p_points jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
DECLARE
  v_moi uuid := (SELECT current_utilisateur_id());
  v_role text := (SELECT current_role_code());
  v_point jsonb;
  v_doc uuid;
  v_id uuid;
BEGIN
  IF v_moi IS NULL OR v_role IS NULL OR v_role IN ('technicien', 'staff_operationnel', 'consultation_arcade') THEN
    RAISE EXCEPTION 'Accès refusé' USING ERRCODE = '42501';
  END IF;
  IF coalesce(trim(p_email), '') !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
    RAISE EXCEPTION 'Adresse mail du prestataire invalide';
  END IF;
  IF jsonb_typeof(p_points) <> 'array' OR jsonb_array_length(p_points) = 0 THEN
    RAISE EXCEPTION 'Aucun défaut choisi';
  END IF;
  FOR v_point IN SELECT * FROM jsonb_array_elements(p_points) LOOP
    v_doc := (v_point->>'document_id')::uuid;
    IF NOT EXISTS (
      SELECT 1 FROM documents_techniques d
      WHERE d.id = v_doc AND d.type = 'prestataire' AND d.actif
        AND d.prestataire = p_prestataire AND acces_rapports_prestataires(d.parc_id)
    ) THEN
      RAISE EXCEPTION 'Rapport non accessible ou d''un autre prestataire';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM levees_defauts_prestataires l
      WHERE l.document_id = v_doc AND l.statut = 'levee' AND trim(l.point_intitule) = trim(v_point->>'intitule')
    ) THEN
      RAISE EXCEPTION 'Défaut non levé : %', v_point->>'intitule';
    END IF;
  END LOOP;
  INSERT INTO demandes_levee_prestataires (prestataire, email_destinataire, points, message, demande_par_id)
  VALUES (p_prestataire, lower(trim(p_email)),
          (SELECT jsonb_agg(jsonb_build_object('document_id', e->>'document_id', 'intitule', trim(e->>'intitule'))) FROM jsonb_array_elements(p_points) e),
          left(nullif(trim(p_message), ''), 4000), v_moi)
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

-- Suivi : défauts déjà envoyés (date, adresse) + dernière adresse utilisée par prestataire
CREATE FUNCTION public.suivi_demandes_levee()
RETURNS TABLE (prestataire text, document_id uuid, point_intitule text, email text, statut text, envoye_le timestamptz, cree_le timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
  SELECT dl.prestataire, (e->>'document_id')::uuid, e->>'intitule', dl.email_destinataire, dl.statut, dl.envoye_le, dl.cree_le
  FROM demandes_levee_prestataires dl, jsonb_array_elements(dl.points) e
  JOIN documents_techniques d ON d.id = (e->>'document_id')::uuid
  WHERE acces_rapports_prestataires(d.parc_id)
  ORDER BY dl.cree_le DESC;
$$;

CREATE FUNCTION public.fn_envoyer_demande_levee() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
BEGIN
  PERFORM net.http_post(
    url := 'https://xhpykmhbahiikqbzwfkc.supabase.co/functions/v1/demander-rapport-levee',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InhocHlrbWhiYWhpaWtxYnp3ZmtjIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzYyNTMzNzEsImV4cCI6MjA5MTgyOTM3MX0.w4oRRpCBC3KUUcmH00Af7nRgrz0RnuO5T1iXT36-bTo'),
    body := jsonb_build_object('demande_id', NEW.id),
    timeout_milliseconds := 60000
  );
  RETURN NEW;
END $$;
CREATE TRIGGER trg_envoyer_demande_levee AFTER INSERT ON public.demandes_levee_prestataires
  FOR EACH ROW EXECUTE FUNCTION public.fn_envoyer_demande_levee();

REVOKE ALL ON FUNCTION public.demander_rapport_levee(text, text, text, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.suivi_demandes_levee() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_envoyer_demande_levee() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.demander_rapport_levee(text, text, text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.suivi_demandes_levee() TO authenticated;
