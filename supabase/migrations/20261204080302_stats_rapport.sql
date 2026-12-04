-- Rapport Stats (courbes + compte rendu IA + mail du lundi) : chiffres semaine par semaine,
-- par parc, par activité, par niveau, machines récurrentes. Réservé au tableau de bord (Ryad) ou au service.
CREATE OR REPLACE FUNCTION public.stats_rapport(p_depuis timestamptz, p_parc text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $function$
DECLARE
  v_parc uuid := (SELECT id FROM parcs WHERE code = p_parc);
  v_debut date := date_trunc('week', p_depuis AT TIME ZONE 'Europe/Paris')::date;
BEGIN
  IF NOT (coalesce(acces_tableau_de_bord(), false) OR coalesce((SELECT auth.role()), '') = 'service_role') THEN
    RAISE EXCEPTION 'Réservé' USING ERRCODE = '42501';
  END IF;

  RETURN (
  WITH parcs_ok AS (
    SELECT id, code FROM parcs WHERE actif AND en_production AND (v_parc IS NULL OR id = v_parc)
  ),
  inc AS (
    SELECT i.id, i.declare_le, i.resolu_le, i.statut::text AS statut, np.code AS niveau,
           p.code AS parc, coalesce(c.activite, 'Autre') AS activite, e.id AS equip_id, e.code AS equip_code, e.libelle AS equip_lib
    FROM incidents i
    JOIN equipements e ON e.id = i.equipement_id
    JOIN parcs_ok p ON p.id = e.parc_id
    LEFT JOIN categories_equipement c ON c.id = e.categorie_id
    LEFT JOIN niveaux_priorite np ON np.id = i.priorite_id
    WHERE i.supprime_le IS NULL AND NOT i.est_formation AND NOT coalesce(i.est_brouillon, false)
      AND coalesce(i.validation_manager, 'auto') <> 'refuse'
  ),
  semaines AS (
    SELECT generate_series(v_debut, (now() AT TIME ZONE 'Europe/Paris')::date, interval '7 days')::date AS s
  ),
  ctrl AS (
    SELECT c.date_validation, p.code AS parc FROM controles c JOIN parcs_ok p ON p.id = c.parc_id
    WHERE c.date_validation IS NOT NULL AND NOT coalesce(c.est_formation, false) AND c.date_validation >= v_debut
  ),
  manq AS (
    SELECT DISTINCT n.parc_id, n.date_controle, p.code AS parc FROM notifications_controle_manquant n
    JOIN parcs_ok p ON p.id = n.parc_id WHERE n.date_controle >= v_debut
  ),
  bl AS (
    SELECT d.declare_le, d.niveau::text AS niveau, d.activite, d.evacuation_hopital, p.code AS parc
    FROM declarations_blesses d JOIN parcs_ok p ON p.id = d.parc_id
    WHERE d.supprime_le IS NULL AND d.declare_le >= v_debut
  )
  SELECT jsonb_build_object(
    'depuis', v_debut,
    'parc', p_parc,
    'semaines', (SELECT coalesce(jsonb_agg(jsonb_build_object(
        'semaine', s.s,
        'ouverts', (SELECT count(*) FROM inc WHERE (declare_le AT TIME ZONE 'Europe/Paris')::date >= s.s AND (declare_le AT TIME ZONE 'Europe/Paris')::date < s.s + 7),
        'bloquants', (SELECT count(*) FROM inc WHERE niveau = 'bloquant' AND (declare_le AT TIME ZONE 'Europe/Paris')::date >= s.s AND (declare_le AT TIME ZONE 'Europe/Paris')::date < s.s + 7),
        'clotures', (SELECT count(*) FROM inc WHERE resolu_le IS NOT NULL AND (resolu_le AT TIME ZONE 'Europe/Paris')::date >= s.s AND (resolu_le AT TIME ZONE 'Europe/Paris')::date < s.s + 7),
        'en_cours_fin', (SELECT count(*) FROM inc WHERE (declare_le AT TIME ZONE 'Europe/Paris')::date < s.s + 7
                           AND statut NOT IN ('annule') AND (resolu_le IS NULL OR (resolu_le AT TIME ZONE 'Europe/Paris')::date >= s.s + 7)
                           AND NOT (statut IN ('resolu', 'ferme') AND resolu_le IS NULL)),
        'delai_moyen_h', (SELECT round(avg(extract(epoch FROM resolu_le - declare_le) / 3600)::numeric, 1) FROM inc
                           WHERE resolu_le IS NOT NULL AND (resolu_le AT TIME ZONE 'Europe/Paris')::date >= s.s AND (resolu_le AT TIME ZONE 'Europe/Paris')::date < s.s + 7),
        'controles_faits', (SELECT count(*) FROM ctrl WHERE (date_validation AT TIME ZONE 'Europe/Paris')::date >= s.s AND (date_validation AT TIME ZONE 'Europe/Paris')::date < s.s + 7),
        'controles_manques', (SELECT count(*) FROM manq WHERE date_controle >= s.s AND date_controle < s.s + 7),
        'blesses', (SELECT count(*) FROM bl WHERE (declare_le AT TIME ZONE 'Europe/Paris')::date >= s.s AND (declare_le AT TIME ZONE 'Europe/Paris')::date < s.s + 7),
        'connexions', (SELECT count(*) FROM journal_connexions j WHERE (j.le AT TIME ZONE 'Europe/Paris')::date >= s.s AND (j.le AT TIME ZONE 'Europe/Paris')::date < s.s + 7)
      ) ORDER BY s.s), '[]'::jsonb) FROM semaines s),
    'en_cours', (SELECT jsonb_build_object(
        'total', count(*),
        'bloquants', count(*) FILTER (WHERE niveau = 'bloquant'),
        'majeurs', count(*) FILTER (WHERE niveau = 'majeur'),
        'mineurs', count(*) FILTER (WHERE niveau = 'mineur'),
        'plus_de_7_jours', count(*) FILTER (WHERE declare_le < now() - interval '7 days'))
      FROM inc WHERE statut IN ('ouvert', 'assigne', 'en_cours', 'en_pause')),
    'par_parc', (SELECT coalesce(jsonb_agg(x ORDER BY x->>'parc'), '[]'::jsonb) FROM (
      SELECT jsonb_build_object('parc', p.code,
        'ouverts', (SELECT count(*) FROM inc WHERE parc = p.code AND declare_le >= v_debut),
        'clotures', (SELECT count(*) FROM inc WHERE parc = p.code AND resolu_le >= v_debut),
        'en_cours', (SELECT count(*) FROM inc WHERE parc = p.code AND statut IN ('ouvert', 'assigne', 'en_cours', 'en_pause')),
        'delai_moyen_h', (SELECT round(avg(extract(epoch FROM resolu_le - declare_le) / 3600)::numeric, 1) FROM inc WHERE parc = p.code AND resolu_le >= v_debut),
        'controles_faits', (SELECT count(*) FROM ctrl WHERE parc = p.code),
        'controles_manques', (SELECT count(*) FROM manq WHERE parc = p.code),
        'blesses', (SELECT count(*) FROM bl WHERE parc = p.code)) AS x
      FROM parcs_ok p) t),
    'par_activite', (SELECT coalesce(jsonb_agg(jsonb_build_object('activite', activite, 'ouverts', n, 'bloquants', b) ORDER BY n DESC), '[]'::jsonb) FROM (
      SELECT activite, count(*) n, count(*) FILTER (WHERE niveau = 'bloquant') b FROM inc WHERE declare_le >= v_debut GROUP BY activite) t),
    'par_niveau', (SELECT coalesce(jsonb_agg(jsonb_build_object('niveau', niveau, 'ouverts', n, 'delai_moyen_h', d) ORDER BY niveau), '[]'::jsonb) FROM (
      SELECT coalesce(niveau, 'inconnu') niveau, count(*) n,
             round(avg(extract(epoch FROM resolu_le - declare_le) / 3600) FILTER (WHERE resolu_le IS NOT NULL)::numeric, 1) d
      FROM inc WHERE declare_le >= v_debut GROUP BY 1) t),
    'machines_recurrentes', (SELECT coalesce(jsonb_agg(jsonb_build_object('code', equip_code, 'libelle', equip_lib, 'parc', parc, 'activite', activite, 'tickets', n) ORDER BY n DESC, equip_code), '[]'::jsonb) FROM (
      SELECT equip_code, equip_lib, parc, activite, count(*) n FROM inc WHERE declare_le >= v_debut
      GROUP BY equip_code, equip_lib, parc, activite HAVING count(*) >= 2 ORDER BY count(*) DESC, equip_code LIMIT 10) t),
    'blesses', (SELECT jsonb_build_object('total', count(*), 'hopital', count(*) FILTER (WHERE evacuation_hopital),
        'niveau_3', count(*) FILTER (WHERE niveau = '3')) FROM bl)
  ));
END;
$function$;
REVOKE ALL ON FUNCTION public.stats_rapport(timestamptz, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.stats_rapport(timestamptz, text) TO authenticated, service_role;
