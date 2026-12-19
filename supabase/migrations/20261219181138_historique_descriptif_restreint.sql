-- Historique des modifications de descriptif : visible uniquement par
-- Ryad Neki, Matthieu Monnoir et Dina Carvalho.
CREATE OR REPLACE FUNCTION public.voit_historique_descriptif()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
SET row_security TO 'off'
AS $function$
  SELECT coalesce((SELECT current_utilisateur_id()) = ANY (ARRAY[
    '4d77ab9a-f56d-4180-89f5-511705f0a05f'::uuid,  -- Ryad Neki
    '18c05406-10c8-48af-bc84-42e25a889042'::uuid,  -- Matthieu Monnoir
    '707b202f-6f4a-47c8-8458-9bbbd23eacbb'::uuid   -- Dina Carvalho
  ]), false);
$function$;

REVOKE ALL ON FUNCTION public.voit_historique_descriptif() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.voit_historique_descriptif() TO authenticated;

CREATE OR REPLACE FUNCTION public.historique_ticket(p_incident_id uuid)
 RETURNS TABLE(le timestamp with time zone, action text, qui text, detail text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET row_security TO 'off'
AS $function$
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
    WHERE h.action <> 'descriptif_modifie' OR (SELECT voit_historique_descriptif())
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
