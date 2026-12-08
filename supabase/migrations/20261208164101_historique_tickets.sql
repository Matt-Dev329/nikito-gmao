-- Historique des tickets : qui a fait quoi et quand (assignation, statut, pause, pièce, extérieur, niveau)
CREATE TABLE public.incidents_historique (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  incident_id uuid NOT NULL REFERENCES public.incidents(id) ON DELETE CASCADE,
  le timestamptz NOT NULL DEFAULT now(),
  par_id uuid REFERENCES public.utilisateurs(id) ON DELETE SET NULL,
  action text NOT NULL,
  detail text
);
CREATE INDEX incidents_historique_incident_idx ON public.incidents_historique (incident_id, le);
CREATE INDEX incidents_historique_par_idx ON public.incidents_historique (par_id);
ALTER TABLE public.incidents_historique ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.fn_historique_incident()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $function$
DECLARE
  v_par uuid := current_utilisateur_id();
  v_nom text;
BEGIN
  IF NEW.assigne_a_id IS DISTINCT FROM OLD.assigne_a_id THEN
    SELECT trim(prenom || ' ' || coalesce(nom, '')) INTO v_nom FROM utilisateurs WHERE id = NEW.assigne_a_id;
    INSERT INTO incidents_historique (incident_id, par_id, action, detail)
    VALUES (NEW.id, v_par, CASE WHEN NEW.assigne_a_id IS NULL THEN 'desassigne' ELSE 'assigne' END, v_nom);
  END IF;
  IF NEW.statut IS DISTINCT FROM OLD.statut AND NEW.statut::text IN ('ouvert', 'assigne', 'en_cours', 'en_pause') THEN
    INSERT INTO incidents_historique (incident_id, par_id, action, detail)
    VALUES (NEW.id, v_par,
            CASE WHEN OLD.statut::text IN ('resolu', 'ferme', 'annule') THEN 'rouvert' ELSE 'statut_' || NEW.statut::text END,
            CASE WHEN NEW.statut::text = 'en_pause' THEN NEW.pause_motif END);
  END IF;
  IF coalesce(NEW.attente_piece, false) IS DISTINCT FROM coalesce(OLD.attente_piece, false) THEN
    INSERT INTO incidents_historique (incident_id, par_id, action, detail)
    VALUES (NEW.id, v_par, CASE WHEN NEW.attente_piece THEN 'piece_attente' ELSE 'piece_recue' END,
            CASE WHEN NEW.attente_piece THEN NEW.attente_piece_detail END);
  END IF;
  IF coalesce(NEW.externe, false) IS DISTINCT FROM coalesce(OLD.externe, false) THEN
    INSERT INTO incidents_historique (incident_id, par_id, action, detail)
    VALUES (NEW.id, v_par, CASE WHEN NEW.externe THEN 'externe' ELSE 'externe_fin' END,
            CASE WHEN NEW.externe THEN NEW.externe_nom END);
  END IF;
  IF NEW.priorite_id IS DISTINCT FROM OLD.priorite_id THEN
    INSERT INTO incidents_historique (incident_id, par_id, action, detail)
    VALUES (NEW.id, v_par, 'niveau', (SELECT nom FROM niveaux_priorite WHERE id = NEW.priorite_id));
  END IF;
  RETURN NEW;
EXCEPTION WHEN others THEN
  RETURN NEW; -- l'historique ne doit jamais bloquer une mise à jour de ticket
END $function$;

CREATE TRIGGER trg_historique_incident AFTER UPDATE ON public.incidents
FOR EACH ROW EXECUTE FUNCTION fn_historique_incident();

-- Chronologie complète d'un ticket : champs du ticket (création, validation, refus, résolution…),
-- interventions, problèmes ajoutés et historique enregistré
CREATE OR REPLACE FUNCTION public.historique_ticket(p_incident_id uuid)
RETURNS TABLE(le timestamptz, action text, qui text, detail text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp' SET row_security TO 'off' AS $function$
  WITH i AS (
    SELECT * FROM incidents WHERE id = p_incident_id AND (SELECT current_utilisateur_id()) IS NOT NULL
  ),
  nom AS (SELECT id, trim(prenom || ' ' || coalesce(nom, '')) AS n FROM utilisateurs)
  SELECT * FROM (
    SELECT i.declare_le, 'cree', coalesce((SELECT n FROM nom WHERE id = i.declare_par_id), i.declare_par_nom), NULL::text FROM i
    UNION ALL
    SELECT (p->>'le')::timestamptz, 'probleme_ajoute', p->>'par_nom', p->>'symptome'
    FROM i, jsonb_array_elements(CASE WHEN jsonb_typeof(i.meta->'problemes_ajoutes') = 'array' THEN i.meta->'problemes_ajoutes' ELSE '[]'::jsonb END) p
    UNION ALL
    SELECT i.valide_le, 'valide', (SELECT n FROM nom WHERE id = i.valide_par_manager_id), NULL FROM i
    WHERE i.validation_manager = 'valide' AND i.valide_le IS NOT NULL
    UNION ALL
    SELECT iv.debut, 'intervention_debut',
           (SELECT n FROM nom WHERE id = iv.technicien_id) || coalesce(' et ' || (SELECT n FROM nom WHERE id = iv.binome_id), ''), NULL
    FROM interventions iv JOIN i ON i.id = iv.incident_id WHERE iv.debut IS NOT NULL
    UNION ALL
    SELECT iv.fin, 'intervention_fin',
           (SELECT n FROM nom WHERE id = iv.technicien_id) || coalesce(' et ' || (SELECT n FROM nom WHERE id = iv.binome_id), ''), NULL
    FROM interventions iv JOIN i ON i.id = iv.incident_id WHERE iv.fin IS NOT NULL
    UNION ALL
    SELECT h.le, h.action, (SELECT n FROM nom WHERE id = h.par_id), h.detail
    FROM incidents_historique h JOIN i ON i.id = h.incident_id
    UNION ALL
    SELECT i.resolu_le, 'resolu', (SELECT n FROM nom WHERE id = i.resolu_par_id), NULL FROM i WHERE i.resolu_le IS NOT NULL
    UNION ALL
    SELECT i.supprime_le, CASE WHEN i.validation_manager = 'refuse' THEN 'refuse' ELSE 'supprime' END,
           (SELECT n FROM nom WHERE id = i.supprime_par_id), i.supprime_motif
    FROM i WHERE i.supprime_le IS NOT NULL
  ) t(le, action, qui, detail)
  WHERE le IS NOT NULL
  ORDER BY le;
$function$;
REVOKE ALL ON FUNCTION public.historique_ticket(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.historique_ticket(uuid) TO authenticated;
