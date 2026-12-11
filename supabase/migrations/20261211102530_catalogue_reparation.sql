-- Catalogue de réparation : fiches écrites par l'IA à partir des tickets résolus et des bons
-- d'intervention (hors arcade), validées par Ryad. Accès : tableau de bord (Ryad) et service.
CREATE TABLE public.fiches_reparation (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cle text NOT NULL UNIQUE,
  categorie_id uuid NOT NULL REFERENCES public.categories_equipement(id),
  activite text,
  titre text NOT NULL,
  probleme text NOT NULL,
  causes jsonb NOT NULL DEFAULT '[]'::jsonb,
  etapes jsonb NOT NULL DEFAULT '[]'::jsonb,
  pieces jsonb NOT NULL DEFAULT '[]'::jsonb,
  pieges jsonb NOT NULL DEFAULT '[]'::jsonb,
  temps_moyen_min integer,
  nb_cas integer NOT NULL DEFAULT 0,
  tickets jsonb NOT NULL DEFAULT '[]'::jsonb,
  confiance text NOT NULL DEFAULT 'faible' CHECK (confiance IN ('faible', 'moyenne', 'elevee')),
  statut text NOT NULL DEFAULT 'a_valider' CHECK (statut IN ('a_valider', 'valide', 'refuse')),
  note text,
  valide_le timestamptz,
  maj_le timestamptz NOT NULL DEFAULT now(),
  cree_le timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX fiches_reparation_categorie_idx ON public.fiches_reparation (categorie_id);
ALTER TABLE public.fiches_reparation ENABLE ROW LEVEL SECURITY;

-- Suivi de génération par type d'équipement (mise à jour hebdomadaire)
CREATE TABLE public.catalogue_reparation_suivi (
  categorie_id uuid PRIMARY KEY REFERENCES public.categories_equipement(id),
  traite_le timestamptz,
  dernier_cas_le timestamptz
);
ALTER TABLE public.catalogue_reparation_suivi ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.acces_catalogue_reparation()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $function$
  SELECT coalesce(acces_tableau_de_bord(), false) OR coalesce((SELECT auth.role()), '') = 'service_role';
$function$;

-- Réparations exploitables d'un type d'équipement (tickets résolus + bons d'intervention), hors arcade
CREATE OR REPLACE FUNCTION public.donnees_catalogue_reparation(p_categorie uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $function$
DECLARE v_cat record;
BEGIN
  IF NOT acces_catalogue_reparation() THEN RAISE EXCEPTION 'Réservé' USING ERRCODE = '42501'; END IF;
  SELECT id, nom, activite INTO v_cat FROM categories_equipement WHERE id = p_categorie;
  IF v_cat.id IS NULL OR coalesce(v_cat.activite, '') = 'Arcade' THEN RETURN NULL; END IF;
  RETURN jsonb_build_object(
    'categorie', v_cat.nom,
    'activite', v_cat.activite,
    'tickets', coalesce((SELECT jsonb_agg(t ORDER BY t->>'le' DESC) FROM (
      SELECT jsonb_build_object(
        'numero_bt', i.numero_bt, 'le', iv.fin, 'equipement', e.code || ' ' || coalesce(e.libelle, ''),
        'probleme', i.symptome, 'description', left(coalesce(i.description, ''), 400),
        'diagnostic', left(iv.diagnostic, 600), 'actions', left(iv.actions_realisees, 800),
        'minutes', CASE WHEN iv.fin IS NOT NULL AND iv.fin - iv.debut < interval '24 hours'
                        THEN greatest(0, extract(epoch FROM (iv.fin - iv.debut)) / 60)::int END,
        'premier_coup', iv.resolu_premier_coup,
        'pieces', (SELECT jsonb_agg(pd.nom || ' x' || pu.quantite) FROM pieces_utilisees pu
                   JOIN pieces_detachees pd ON pd.id = pu.piece_id WHERE pu.intervention_id = iv.id)) AS t
      FROM interventions iv
      JOIN incidents i ON i.id = iv.incident_id
      JOIN equipements e ON e.id = i.equipement_id
      WHERE e.categorie_id = p_categorie AND NOT iv.est_formation AND NOT i.est_formation
        AND i.statut IN ('resolu', 'ferme')
        AND length(coalesce(iv.diagnostic, '')) > 10 AND length(coalesce(iv.actions_realisees, '')) > 10
      ORDER BY iv.fin DESC NULLS LAST LIMIT 120) x), '[]'::jsonb),
    'bons', coalesce((SELECT jsonb_agg(b ORDER BY b->>'le' DESC) FROM (
      SELECT jsonb_build_object('numero', bo.numero, 'le', bo.date_intervention, 'equipement', bo.equipement,
        'probleme', left(coalesce(bo.probleme, ''), 400), 'travaux', left(coalesce(bo.travaux, ''), 800),
        'pieces', bo.pieces, 'minutes', bo.duree_minutes) AS b
      FROM bons_intervention bo
      WHERE bo.actif AND NOT coalesce(bo.est_formation, false) AND v_cat.activite IS NOT NULL
        AND lower(coalesce(bo.activite, '')) = lower(v_cat.activite)
        AND length(coalesce(bo.travaux, '')) > 10
      ORDER BY bo.date_intervention DESC LIMIT 40) y), '[]'::jsonb),
    'fiches_existantes', coalesce((SELECT jsonb_agg(jsonb_build_object('cle', f.cle, 'titre', f.titre, 'probleme', f.probleme,
        'statut', f.statut, 'note_de_ryad', f.note, 'causes', f.causes, 'etapes', f.etapes, 'pieces', f.pieces, 'pieges', f.pieges))
      FROM fiches_reparation f WHERE f.categorie_id = p_categorie), '[]'::jsonb)
  );
END;
$function$;

-- Types d'équipement à (re)traiter : nouveaux cas depuis le dernier passage (hors arcade)
CREATE OR REPLACE FUNCTION public.categories_catalogue_a_traiter(p_limite integer DEFAULT 3)
RETURNS TABLE(categorie_id uuid, nom text, nb_cas bigint, dernier_cas_le timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $function$
  WITH cas AS (
    SELECT e.categorie_id, count(*) n, max(iv.fin) dernier
    FROM interventions iv JOIN incidents i ON i.id = iv.incident_id JOIN equipements e ON e.id = i.equipement_id
    WHERE NOT iv.est_formation AND NOT i.est_formation AND i.statut IN ('resolu', 'ferme')
      AND length(coalesce(iv.diagnostic, '')) > 10 AND length(coalesce(iv.actions_realisees, '')) > 10
    GROUP BY e.categorie_id
  )
  SELECT c.id, c.nom::text, cas.n, cas.dernier
  FROM cas JOIN categories_equipement c ON c.id = cas.categorie_id
  LEFT JOIN catalogue_reparation_suivi s ON s.categorie_id = c.id
  WHERE acces_catalogue_reparation() AND coalesce(c.activite, '') <> 'Arcade'
    AND (s.traite_le IS NULL OR cas.dernier > s.dernier_cas_le)
  ORDER BY s.traite_le NULLS FIRST, cas.n DESC
  LIMIT greatest(1, least(p_limite, 10));
$function$;

-- Fiches (Ryad) et validation
CREATE OR REPLACE FUNCTION public.fiches_reparation_liste()
RETURNS SETOF public.fiches_reparation LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $function$
BEGIN
  IF NOT acces_catalogue_reparation() THEN RAISE EXCEPTION 'Réservé' USING ERRCODE = '42501'; END IF;
  RETURN QUERY SELECT * FROM fiches_reparation ORDER BY activite, titre;
END;
$function$;

CREATE OR REPLACE FUNCTION public.decider_fiche_reparation(p_id uuid, p_statut text, p_note text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $function$
BEGIN
  IF NOT coalesce(acces_tableau_de_bord(), false) THEN RAISE EXCEPTION 'Réservé' USING ERRCODE = '42501'; END IF;
  IF p_statut NOT IN ('a_valider', 'valide', 'refuse') THEN RAISE EXCEPTION 'Statut invalide'; END IF;
  UPDATE fiches_reparation SET statut = p_statut, note = nullif(left(trim(coalesce(p_note, '')), 2000), ''),
    valide_le = CASE WHEN p_statut = 'valide' THEN now() END
  WHERE id = p_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.acces_catalogue_reparation() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.donnees_catalogue_reparation(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.categories_catalogue_a_traiter(integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fiches_reparation_liste() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.decider_fiche_reparation(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.acces_catalogue_reparation(), public.donnees_catalogue_reparation(uuid),
  public.categories_catalogue_a_traiter(integer), public.fiches_reparation_liste(),
  public.decider_fiche_reparation(uuid, text, text) TO authenticated, service_role;
