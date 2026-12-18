-- Analyse karting (à part) : Ryad et comptes Stats (acces_stats), la direction et le
-- technicien karting. La maintenance Nikito exclut désormais l'arcade ET le karting.
CREATE OR REPLACE FUNCTION public.acces_analyse_karting()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT acces_stats()
      OR coalesce(current_role_code()::text = 'direction', false)
      OR est_technicien_karting();
$function$;
REVOKE ALL ON FUNCTION public.acces_analyse_karting() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.acces_analyse_karting() TO authenticated;

CREATE OR REPLACE FUNCTION public.maintenance_tickets_resolus()
 RETURNS TABLE(id uuid, numero_bt text, titre text, symptome text, description text, parc_code text,
               equipement_id uuid, equipement_code text, equipement_libelle text,
               declare_le timestamp with time zone, resolu_le timestamp with time zone,
               diagnostics text, actions text, intervenants text, premier_coup boolean,
               nb_interventions integer, minutes_intervention integer,
               activite text, categorie text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_ses_parcs boolean;
BEGIN
  IF NOT acces_analyse_maintenance() THEN
    RAISE EXCEPTION 'Accès refusé' USING ERRCODE = '42501';
  END IF;
  -- Les techniciens voient leurs parcs ; Ryad, comptes Stats et direction voient tout.
  v_ses_parcs := NOT (acces_stats() OR coalesce(current_role_code()::text = 'direction', false));
  RETURN QUERY
  SELECT i.id, i.numero_bt::text, i.titre::text, i.symptome::text, i.description::text, p.code::text,
         e.id, e.code::text, trim(e.libelle)::text,
         i.declare_le, coalesce(i.resolu_le, i.ferme_le),
         string_agg(NULLIF(trim(iv.diagnostic), ''), ' | ' ORDER BY iv.debut),
         string_agg(NULLIF(trim(iv.actions_realisees), ''), ' | ' ORDER BY iv.debut),
         string_agg(DISTINCT trim(coalesce(u.prenom, '') || ' ' || coalesce(u.nom, '')), ', '),
         coalesce(bool_or(iv.resolu_premier_coup), false),
         count(iv.id)::integer,
         coalesce(sum(GREATEST(EXTRACT(epoch FROM (iv.fin - iv.debut)) / 60, 0)) FILTER (WHERE iv.fin IS NOT NULL AND iv.fin - iv.debut < interval '24 hours'), 0)::integer,
         coalesce(nullif(trim(c.activite), ''), 'Autre')::text, c.nom::text
  FROM incidents i
  JOIN equipements e ON e.id = i.equipement_id
  JOIN categories_equipement c ON c.id = e.categorie_id
  JOIN parcs p ON p.id = e.parc_id
  LEFT JOIN interventions iv ON iv.incident_id = i.id AND NOT coalesce(iv.est_formation, false)
  LEFT JOIN utilisateurs u ON u.id = iv.technicien_id
  WHERE lower(trim(coalesce(c.activite, ''))) NOT IN ('arcade', 'karting')
    AND i.statut::text IN ('resolu', 'ferme')
    AND NOT coalesce(i.est_formation, false)
    AND NOT coalesce(i.est_brouillon, false)
    AND i.supprime_le IS NULL
    AND (NOT v_ses_parcs OR e.parc_id = ANY (current_parc_ids()))
  GROUP BY i.id, p.code, e.id, c.activite, c.nom
  ORDER BY coalesce(i.resolu_le, i.ferme_le) DESC NULLS LAST;
END;
$function$;
REVOKE ALL ON FUNCTION public.maintenance_tickets_resolus() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.maintenance_tickets_resolus() TO authenticated;

CREATE OR REPLACE FUNCTION public.karting_tickets_resolus()
 RETURNS TABLE(id uuid, numero_bt text, titre text, symptome text, description text, parc_code text,
               equipement_id uuid, equipement_code text, equipement_libelle text,
               declare_le timestamp with time zone, resolu_le timestamp with time zone,
               diagnostics text, actions text, intervenants text, premier_coup boolean,
               nb_interventions integer, minutes_intervention integer,
               activite text, categorie text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_ses_parcs boolean;
BEGIN
  IF NOT acces_analyse_karting() THEN
    RAISE EXCEPTION 'Accès refusé' USING ERRCODE = '42501';
  END IF;
  -- Le technicien karting voit ses parcs ; Ryad, comptes Stats et direction voient tout.
  v_ses_parcs := NOT (acces_stats() OR coalesce(current_role_code()::text = 'direction', false));
  RETURN QUERY
  SELECT i.id, i.numero_bt::text, i.titre::text, i.symptome::text, i.description::text, p.code::text,
         e.id, e.code::text, trim(e.libelle)::text,
         i.declare_le, coalesce(i.resolu_le, i.ferme_le),
         string_agg(NULLIF(trim(iv.diagnostic), ''), ' | ' ORDER BY iv.debut),
         string_agg(NULLIF(trim(iv.actions_realisees), ''), ' | ' ORDER BY iv.debut),
         string_agg(DISTINCT trim(coalesce(u.prenom, '') || ' ' || coalesce(u.nom, '')), ', '),
         coalesce(bool_or(iv.resolu_premier_coup), false),
         count(iv.id)::integer,
         coalesce(sum(GREATEST(EXTRACT(epoch FROM (iv.fin - iv.debut)) / 60, 0)) FILTER (WHERE iv.fin IS NOT NULL AND iv.fin - iv.debut < interval '24 hours'), 0)::integer,
         coalesce(nullif(trim(c.activite), ''), 'Autre')::text, c.nom::text
  FROM incidents i
  JOIN equipements e ON e.id = i.equipement_id
  JOIN categories_equipement c ON c.id = e.categorie_id
  JOIN parcs p ON p.id = e.parc_id
  LEFT JOIN interventions iv ON iv.incident_id = i.id AND NOT coalesce(iv.est_formation, false)
  LEFT JOIN utilisateurs u ON u.id = iv.technicien_id
  WHERE lower(trim(coalesce(c.activite, ''))) = 'karting'
    AND i.statut::text IN ('resolu', 'ferme')
    AND NOT coalesce(i.est_formation, false)
    AND NOT coalesce(i.est_brouillon, false)
    AND i.supprime_le IS NULL
    AND (NOT v_ses_parcs OR e.parc_id = ANY (current_parc_ids()))
  GROUP BY i.id, p.code, e.id, c.activite, c.nom
  ORDER BY coalesce(i.resolu_le, i.ferme_le) DESC NULLS LAST;
END;
$function$;
REVOKE ALL ON FUNCTION public.karting_tickets_resolus() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.karting_tickets_resolus() TO authenticated;

CREATE OR REPLACE FUNCTION public.fiches_karting_liste()
 RETURNS SETOF fiches_reparation
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF NOT acces_analyse_karting() THEN
    RAISE EXCEPTION 'Accès refusé' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT * FROM fiches_reparation
    WHERE lower(trim(coalesce(activite, ''))) = 'karting' AND statut <> 'refuse'
    ORDER BY nb_cas DESC, titre;
END;
$function$;
REVOKE ALL ON FUNCTION public.fiches_karting_liste() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fiches_karting_liste() TO authenticated;