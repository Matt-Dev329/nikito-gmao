/*
  # Module blessé — fondations « dossier assurance »

  Prépare la constitution et l'envoi du dossier d'un blessé (décharge Roller +
  feuille d'accident + certifications de l'activité).

  1. Nouveaux champs sur `declarations_blesses` :
     - `roller_ref`            : référence de réservation Roller du blessé. Sert à
       récupérer la décharge signée via l'API Roller
       (/bookings/{ref} -> ticket.signedWaiverId -> /data/signedwaivers).
     - `piste_defectuosite` / `piste_detail` : état de l'installation au moment
       des faits (défectuosité, barrière de protection) — demandé par l'assureur.
     - `ref_sinistre`         : référence sinistre de l'assureur (ex. MMA), quand connue.
     - `dossier_envoye_le` / `dossier_envoye_par_id` / `dossier_pdf_url` :
       traçabilité de l'envoi du dossier (distinct de `mail_envoye_le`, qui est
       l'alerte interne de déclaration).

  2. `certifs_applicables(parc, activité)` : renvoie les justificatifs de
     conformité applicables à un couple (parc, activité), en unifiant deux sources :
     - `certifications` (par équipement du parc) — ex. karting : classement FFSA,
       homologation préfectorale ;
     - `documents_techniques` de type prestataire/réglementaire du parc —
       ex. trampoline / aires de jeux : contrôles périodiques Bataille & Renard.

  Script rejouable (ADD COLUMN IF NOT EXISTS, CREATE OR REPLACE).
*/

ALTER TABLE public.declarations_blesses
  ADD COLUMN IF NOT EXISTS roller_ref text,
  ADD COLUMN IF NOT EXISTS piste_defectuosite boolean,
  ADD COLUMN IF NOT EXISTS piste_detail text,
  ADD COLUMN IF NOT EXISTS ref_sinistre text,
  ADD COLUMN IF NOT EXISTS dossier_envoye_le timestamptz,
  ADD COLUMN IF NOT EXISTS dossier_envoye_par_id uuid REFERENCES public.utilisateurs(id),
  ADD COLUMN IF NOT EXISTS dossier_pdf_url text;

COMMENT ON COLUMN public.declarations_blesses.roller_ref IS 'Référence de réservation Roller du blessé (sert à récupérer la décharge signée via l''API : /bookings/{ref} -> signedWaiverId -> /data/signedwaivers)';
COMMENT ON COLUMN public.declarations_blesses.piste_defectuosite IS 'Une défectuosité de l''installation a-t-elle été constatée (demandé par l''assureur)';
COMMENT ON COLUMN public.declarations_blesses.piste_detail IS 'Détail de l''état de l''installation, notamment la barrière de protection';
COMMENT ON COLUMN public.declarations_blesses.ref_sinistre IS 'Référence sinistre de l''assureur (ex. MMA M0007P83668), renseignée quand connue';

CREATE OR REPLACE FUNCTION public.certifs_applicables(p_parc_id uuid, p_activite text DEFAULT NULL)
RETURNS TABLE(source text, titre text, reference text, organisme text, echeance date, activite text, document text, est_storage boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public','pg_temp'
AS $fn$
  SELECT 'certification'::text, coalesce(c.norme,'Certification'), c.numero_certificat,
         c.organisme_certificateur, c.prochaine_echeance::date, ce.activite,
         c.document_pdf_url, false
  FROM certifications c
  JOIN equipements e ON e.id = c.equipement_id
  JOIN categories_equipement ce ON ce.id = e.categorie_id
  WHERE e.parc_id = p_parc_id
    AND coalesce(c.est_formation, false) = false
    AND (p_activite IS NULL OR ce.activite = p_activite)
  UNION ALL
  SELECT 'document'::text, d.titre, NULL, d.prestataire,
         a.prochaine_echeance::date, d.activite, d.chemin, true
  FROM documents_techniques d
  LEFT JOIN analyses_rapports_prestataires a ON a.document_id = d.id
  WHERE d.parc_id = p_parc_id
    AND coalesce(d.actif, true) = true
    AND d.type IN ('prestataire','reglementaire','certification','homologation')
    AND (p_activite IS NULL
         OR d.activite ILIKE '%'||p_activite||'%'
         OR d.activite ILIKE '%loisir%'
         OR d.activite ILIKE '%jeux%');
$fn$;

REVOKE ALL ON FUNCTION public.certifs_applicables(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.certifs_applicables(uuid, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.certifs_applicables(uuid, text) TO authenticated;
