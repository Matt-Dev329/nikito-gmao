-- Blocage « contrôle mensuel » : à partir du 15 du mois, pour les comptes marqués,
-- chaque parc reste bloqué tant que ses activités principales (Trampoline, SoftPlay,
-- Château gonflable s'il y en a un) ne sont pas validées au contrôle mensuel du mois.
ALTER TABLE public.utilisateurs
  ADD COLUMN IF NOT EXISTS blocage_controle_mensuel boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.utilisateurs.blocage_controle_mensuel IS
  'Si vrai : à partir du 15 du mois, les parcs dont le contrôle mensuel (activités principales) n''est pas fait sont bloqués dans ALBA.';

CREATE OR REPLACE FUNCTION public.parcs_bloques_controle_mensuel()
RETURNS TABLE (parc_id uuid, parc_code text, parc_nom text, activites_manquantes text[])
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH moi AS (
    SELECT u.id
    FROM utilisateurs u
    WHERE u.id = (SELECT current_utilisateur_id()) AND u.actif AND u.blocage_controle_mensuel
      AND extract(day FROM (now() AT TIME ZONE 'Europe/Paris'))::int >= 15
  ),
  debut AS (SELECT date_trunc('month', (now() AT TIME ZONE 'Europe/Paris'))::date AS d),
  principales AS (
    SELECT DISTINCT v.parc_id, v.categorie_id, v.categorie_nom
    FROM v_points_applicables_par_parc v
    JOIN parcs_utilisateurs pu ON pu.parc_id = v.parc_id
    JOIN moi ON moi.id = pu.utilisateur_id
    WHERE v.type_controle = 'mensuel' AND v.actif_pour_parc
      AND lower(translate(v.categorie_nom, 'âàéèêîïôûç -', 'aaeeeiiouc')) IN ('trampoline', 'softplay', 'chateaugonflable')
  ),
  faits AS (
    SELECT c.parc_id, c.statut, coalesce(c.meta -> 'zones_validees', '{}'::jsonb) AS zones
    FROM controles c, debut
    WHERE c.type = 'mensuel' AND NOT c.est_formation
      AND c.date_planifiee >= debut.d AND c.date_planifiee < (debut.d + interval '1 month')
      AND c.statut IN ('en_cours', 'valide')
  )
  SELECT p.id, p.code, p.nom,
         array_agg(pr.categorie_nom ORDER BY pr.categorie_nom)
  FROM principales pr
  JOIN parcs p ON p.id = pr.parc_id AND p.actif AND p.code <> 'MAR'
  WHERE NOT EXISTS (
    SELECT 1 FROM faits f
    WHERE f.parc_id = pr.parc_id
      AND (f.statut = 'valide' OR f.zones ? pr.categorie_id::text)
  )
  GROUP BY p.id, p.code, p.nom
  ORDER BY p.code;
$function$;

REVOKE ALL ON FUNCTION public.parcs_bloques_controle_mensuel() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.parcs_bloques_controle_mensuel() TO authenticated;
