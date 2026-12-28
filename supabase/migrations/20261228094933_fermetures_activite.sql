-- Fermetures d'activité : signaler qu'une activité (ou une partie) est fermée,
-- avec la cause, puis sa réouverture. Lecture selon les parcs du compte ;
-- écriture uniquement via les RPC ci-dessous (aucune policy d'écriture).
CREATE TABLE public.fermetures_activite (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  parc_id uuid NOT NULL REFERENCES public.parcs(id),
  activite text NOT NULL,
  perimetre text,
  cause text NOT NULL,
  detail text,
  ferme_le timestamptz NOT NULL DEFAULT now(),
  reouverture_prevue timestamptz,
  rouvert_le timestamptz,
  rouvert_par_id uuid REFERENCES public.utilisateurs(id),
  rouvert_par_nom text,
  note_reouverture text,
  declare_par_id uuid REFERENCES public.utilisateurs(id),
  declare_par_nom text,
  cree_le timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX fermetures_activite_parc_idx ON public.fermetures_activite (parc_id, ferme_le DESC);
CREATE INDEX fermetures_activite_rouvert_par_idx ON public.fermetures_activite (rouvert_par_id);
CREATE INDEX fermetures_activite_declare_par_idx ON public.fermetures_activite (declare_par_id);
CREATE INDEX fermetures_activite_en_cours_idx ON public.fermetures_activite (parc_id) WHERE rouvert_le IS NULL;

ALTER TABLE public.fermetures_activite ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.fermetures_activite FROM anon;
GRANT SELECT ON public.fermetures_activite TO authenticated;

-- Accès : direction / chef maintenance / admin IT partout ; directeur, manager et technicien sur leurs parcs
CREATE OR REPLACE FUNCTION public.acces_fermetures_activite(p_parc uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET row_security TO 'off'
AS $function$
  SELECT CASE (SELECT current_role_code())
    WHEN 'direction' THEN true
    WHEN 'chef_maintenance' THEN true
    WHEN 'admin_it' THEN true
    WHEN 'directeur_parc' THEN p_parc = ANY (current_parc_ids())
    WHEN 'manager_parc' THEN p_parc = ANY (current_parc_ids())
    WHEN 'technicien' THEN p_parc = ANY (current_parc_ids())
    ELSE false
  END;
$function$;
REVOKE ALL ON FUNCTION public.acces_fermetures_activite(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.acces_fermetures_activite(uuid) TO authenticated;

CREATE POLICY fermetures_activite_lecture ON public.fermetures_activite
  FOR SELECT TO authenticated USING (acces_fermetures_activite(parc_id));

-- Déclarer une fermeture (prévient les responsables du parc, sauf Marseille)
CREATE OR REPLACE FUNCTION public.declarer_fermeture_activite(
  p_parc_id uuid, p_activite text, p_perimetre text, p_cause text, p_detail text,
  p_ferme_le timestamptz DEFAULT NULL, p_reouverture_prevue timestamptz DEFAULT NULL)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_moi uuid := (SELECT current_utilisateur_id());
  v_nom text;
  v_parc record;
  v_id uuid;
  v_ferme timestamptz := coalesce(p_ferme_le, now());
  v_dest record;
BEGIN
  IF v_moi IS NULL THEN
    RAISE EXCEPTION 'Non authentifié';
  END IF;
  IF NOT acces_fermetures_activite(p_parc_id) THEN
    RAISE EXCEPTION 'Parc non autorisé' USING ERRCODE = '42501';
  END IF;
  SELECT id, code, nom INTO v_parc FROM parcs WHERE id = p_parc_id;
  IF v_parc.id IS NULL THEN
    RAISE EXCEPTION 'Parc introuvable';
  END IF;
  IF length(trim(coalesce(p_activite, ''))) = 0 THEN
    RAISE EXCEPTION 'Choisis l''activité fermée';
  END IF;
  IF length(trim(coalesce(p_cause, ''))) = 0 THEN
    RAISE EXCEPTION 'Indique la cause de la fermeture';
  END IF;
  IF v_ferme > now() + interval '7 days' THEN
    RAISE EXCEPTION 'Date de fermeture invalide';
  END IF;
  IF p_reouverture_prevue IS NOT NULL AND p_reouverture_prevue < v_ferme THEN
    RAISE EXCEPTION 'La réouverture prévue doit être après la fermeture';
  END IF;
  SELECT trim(coalesce(prenom, '') || ' ' || coalesce(nom, '')) INTO v_nom FROM utilisateurs WHERE id = v_moi;

  INSERT INTO fermetures_activite (parc_id, activite, perimetre, cause, detail, ferme_le, reouverture_prevue, declare_par_id, declare_par_nom)
  VALUES (p_parc_id, left(trim(p_activite), 120), nullif(left(trim(coalesce(p_perimetre, '')), 200), ''),
          left(trim(p_cause), 120), nullif(left(trim(coalesce(p_detail, '')), 2000), ''),
          v_ferme, p_reouverture_prevue, v_moi, v_nom)
  RETURNING id INTO v_id;

  IF v_parc.code <> 'MAR' THEN
    FOR v_dest IN SELECT * FROM destinataires_mise_a_jour(p_parc_id) LOOP
      CONTINUE WHEN v_dest.utilisateur_id = v_moi;
      BEGIN
        PERFORM notifier_push(v_dest.utilisateur_id,
          '⛔ ' || left(trim(p_activite), 40) || ' fermé · ' || v_parc.nom,
          left(trim(p_cause), 60) || coalesce(' · ' || nullif(left(trim(coalesce(p_perimetre, '')), 60), ''), '') || ' · par ' || v_nom,
          '/gmao/fermetures');
      EXCEPTION WHEN OTHERS THEN
        NULL;
      END;
    END LOOP;
  END IF;
  RETURN v_id;
END;
$function$;
REVOKE ALL ON FUNCTION public.declarer_fermeture_activite(uuid, text, text, text, text, timestamptz, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.declarer_fermeture_activite(uuid, text, text, text, text, timestamptz, timestamptz) TO authenticated;

-- Rouvrir une activité fermée
CREATE OR REPLACE FUNCTION public.rouvrir_activite(p_id uuid, p_note text DEFAULT NULL)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_moi uuid := (SELECT current_utilisateur_id());
  v_parc uuid;
BEGIN
  IF v_moi IS NULL THEN
    RAISE EXCEPTION 'Non authentifié';
  END IF;
  SELECT parc_id INTO v_parc FROM fermetures_activite WHERE id = p_id FOR UPDATE;
  IF v_parc IS NULL THEN
    RAISE EXCEPTION 'Fermeture introuvable';
  END IF;
  IF NOT acces_fermetures_activite(v_parc) THEN
    RAISE EXCEPTION 'Accès refusé' USING ERRCODE = '42501';
  END IF;
  UPDATE fermetures_activite
     SET rouvert_le = now(),
         rouvert_par_id = v_moi,
         rouvert_par_nom = (SELECT trim(coalesce(prenom, '') || ' ' || coalesce(nom, '')) FROM utilisateurs WHERE id = v_moi),
         note_reouverture = nullif(left(trim(coalesce(p_note, '')), 1000), '')
   WHERE id = p_id AND rouvert_le IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Activité déjà rouverte';
  END IF;
END;
$function$;
REVOKE ALL ON FUNCTION public.rouvrir_activite(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rouvrir_activite(uuid, text) TO authenticated;
