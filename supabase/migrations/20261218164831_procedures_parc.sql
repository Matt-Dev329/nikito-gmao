-- Procédures de parc remplissables dans ALBA (1re : évacuation Airspace SGB en cas de
-- coupure de courant). Le texte de la procédure est dans l'appli ; la base garde les
-- parties à remplir : champs « à compléter », registre des exercices, émargements.
-- Lecture : tous les profils du parc (globaux : tous les parcs) + staff PIN via RPC.
-- Saisie : tout le monde sauf techniciens, staff et consultation arcade.
CREATE TABLE public.procedures_parc (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  parc_id uuid NOT NULL REFERENCES public.parcs(id),
  code text NOT NULL,
  titre text NOT NULL,
  infos jsonb NOT NULL DEFAULT '{}'::jsonb,
  maj_par_id uuid REFERENCES public.utilisateurs(id),
  maj_le timestamptz NOT NULL DEFAULT now(),
  cree_le timestamptz NOT NULL DEFAULT now(),
  UNIQUE (parc_id, code)
);
CREATE INDEX procedures_parc_maj_par_idx ON public.procedures_parc(maj_par_id);

CREATE TABLE public.procedure_exercices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  procedure_id uuid NOT NULL REFERENCES public.procedures_parc(id),
  date_exercice date NOT NULL,
  participants text,
  temps_evacuation text,
  remarques text,
  saisi_par_id uuid REFERENCES public.utilisateurs(id),
  cree_le timestamptz NOT NULL DEFAULT now(),
  supprime_le timestamptz
);
CREATE INDEX procedure_exercices_procedure_idx ON public.procedure_exercices(procedure_id);
CREATE INDEX procedure_exercices_saisi_par_idx ON public.procedure_exercices(saisi_par_id);

CREATE TABLE public.procedure_emargements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  procedure_id uuid NOT NULL REFERENCES public.procedures_parc(id),
  nom text NOT NULL,
  poste text,
  date_formation date NOT NULL,
  formateur text,
  signature_path text,
  saisi_par_id uuid REFERENCES public.utilisateurs(id),
  cree_le timestamptz NOT NULL DEFAULT now(),
  supprime_le timestamptz
);
CREATE INDEX procedure_emargements_procedure_idx ON public.procedure_emargements(procedure_id);
CREATE INDEX procedure_emargements_saisi_par_idx ON public.procedure_emargements(saisi_par_id);

-- Lecture d'une procédure : rôle global ou parc de l'utilisateur
CREATE OR REPLACE FUNCTION public.procedure_lisible(p_procedure uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM procedures_parc p
    WHERE p.id = p_procedure
      AND (coalesce(current_role_code()::text IN ('direction', 'chef_maintenance', 'admin_it'), false)
           OR p.parc_id = ANY (current_parc_ids())));
$function$;

-- Saisie : lecture + rôle autorisé à remplir
CREATE OR REPLACE FUNCTION public.procedure_modifiable(p_procedure uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT procedure_lisible(p_procedure)
     AND coalesce(current_role_code()::text NOT IN ('technicien', 'staff_operationnel', 'consultation_arcade'), false);
$function$;
REVOKE ALL ON FUNCTION public.procedure_lisible(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.procedure_modifiable(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.procedure_lisible(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.procedure_modifiable(uuid) TO authenticated;

ALTER TABLE public.procedures_parc ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.procedure_exercices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.procedure_emargements ENABLE ROW LEVEL SECURITY;

CREATE POLICY procedures_parc_lecture ON public.procedures_parc FOR SELECT TO authenticated
  USING (procedure_lisible(id));
CREATE POLICY procedures_parc_maj ON public.procedures_parc FOR UPDATE TO authenticated
  USING (procedure_modifiable(id)) WITH CHECK (procedure_modifiable(id));

CREATE POLICY procedure_exercices_lecture ON public.procedure_exercices FOR SELECT TO authenticated
  USING (procedure_lisible(procedure_id));
CREATE POLICY procedure_exercices_ajout ON public.procedure_exercices FOR INSERT TO authenticated
  WITH CHECK (procedure_modifiable(procedure_id));
CREATE POLICY procedure_exercices_maj ON public.procedure_exercices FOR UPDATE TO authenticated
  USING (procedure_modifiable(procedure_id)) WITH CHECK (procedure_modifiable(procedure_id));

CREATE POLICY procedure_emargements_lecture ON public.procedure_emargements FOR SELECT TO authenticated
  USING (procedure_lisible(procedure_id));
CREATE POLICY procedure_emargements_ajout ON public.procedure_emargements FOR INSERT TO authenticated
  WITH CHECK (procedure_modifiable(procedure_id));
CREATE POLICY procedure_emargements_maj ON public.procedure_emargements FOR UPDATE TO authenticated
  USING (procedure_modifiable(procedure_id)) WITH CHECK (procedure_modifiable(procedure_id));

GRANT SELECT, UPDATE ON public.procedures_parc TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.procedure_exercices TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.procedure_emargements TO authenticated;

-- Staff PIN (pas d'auth.uid) : lecture seule des procédures de son parc
CREATE OR REPLACE FUNCTION public.procedures_staff(p_utilisateur uuid, p_parc uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'id', p.id, 'parc_id', p.parc_id, 'code', p.code, 'titre', p.titre, 'infos', p.infos, 'maj_le', p.maj_le,
           'exercices', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'date_exercice', x.date_exercice,
                 'participants', x.participants, 'temps_evacuation', x.temps_evacuation, 'remarques', x.remarques)
                 ORDER BY x.date_exercice DESC)
               FROM procedure_exercices x WHERE x.procedure_id = p.id AND x.supprime_le IS NULL), '[]'::jsonb),
           'emargements', coalesce((SELECT jsonb_agg(jsonb_build_object('id', m.id, 'nom', m.nom, 'poste', m.poste,
                 'date_formation', m.date_formation, 'formateur', m.formateur, 'signe', m.signature_path IS NOT NULL)
                 ORDER BY m.date_formation DESC, m.nom)
               FROM procedure_emargements m WHERE m.procedure_id = p.id AND m.supprime_le IS NULL), '[]'::jsonb)
         ) ORDER BY p.titre), '[]'::jsonb)
  FROM procedures_parc p
  WHERE p.parc_id = p_parc
    AND EXISTS (SELECT 1 FROM utilisateurs u JOIN parcs_utilisateurs pu ON pu.utilisateur_id = u.id
                WHERE u.id = p_utilisateur AND u.actif AND pu.parc_id = p_parc);
$function$;
REVOKE ALL ON FUNCTION public.procedures_staff(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.procedures_staff(uuid, uuid) TO anon, authenticated;

INSERT INTO public.procedures_parc (parc_id, code, titre, infos)
SELECT id, 'evacuation_airspace_coupure', 'Procédure d’évacuation Airspace – coupure de courant',
       jsonb_build_object('capacite_max', null, 'tableau_amont', null)
FROM public.parcs WHERE code = 'SGB';