-- Documents envoyés aux parcs (bons d'intervention, rapports de réparation) :
-- adresse générique du parc + liste fixe (Ryad, Matthieu, Dina), à la place des comptes un par un
ALTER TABLE public.parcs ADD COLUMN IF NOT EXISTS email_documents text;
UPDATE public.parcs SET email_documents = v.email
FROM (VALUES ('DOM', 'domus_ALL@nikito.com'), ('SGB', 'sgdb_ALL@nikito.com'),
             ('ALF', 'alfortville_all@nikito.com'), ('FRA', 'franconville_all@nikito.com')) v(code, email)
WHERE parcs.code = v.code;

CREATE TABLE public.destinataires_documents_fixes (
  utilisateur_id uuid PRIMARY KEY REFERENCES public.utilisateurs(id) ON DELETE CASCADE,
  ajoute_le timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.destinataires_documents_fixes ENABLE ROW LEVEL SECURITY;
INSERT INTO public.destinataires_documents_fixes (utilisateur_id)
SELECT u.id FROM public.utilisateurs u JOIN public.roles r ON r.id = u.role_id
WHERE u.actif AND (
  (lower(u.prenom) = 'ryad' AND lower(u.nom) = 'neki' AND r.code = 'chef_maintenance')
  OR (lower(u.prenom) = 'matthieu' AND lower(u.nom) = 'monnoir' AND r.code = 'direction')
  OR (lower(u.prenom) = 'dina' AND lower(u.nom) = 'carvalho' AND r.code = 'directeur_parc'))
ON CONFLICT DO NOTHING;

-- Adresses mail des documents d'un parc
CREATE OR REPLACE FUNCTION public.emails_documents_parc(p_parc uuid)
RETURNS TABLE(email text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp' SET row_security TO 'off' AS $function$
  SELECT DISTINCT lower(trim(x.email)) FROM (
    SELECT p.email_documents AS email FROM parcs p WHERE p.id = p_parc
    UNION ALL
    SELECT u.email FROM destinataires_documents_fixes d JOIN utilisateurs u ON u.id = d.utilisateur_id WHERE u.actif
  ) x
  WHERE x.email IS NOT NULL AND trim(x.email) <> '';
$function$;
REVOKE ALL ON FUNCTION public.emails_documents_parc(uuid) FROM PUBLIC, anon, authenticated;
