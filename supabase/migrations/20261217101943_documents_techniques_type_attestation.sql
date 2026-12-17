-- Nouvelle rubrique « Attestations & documents importants » (attestations de
-- conformité, certificats, assurances…). Mêmes droits que plans et manuels.
ALTER TABLE public.documents_techniques DROP CONSTRAINT documents_techniques_type_check;
ALTER TABLE public.documents_techniques ADD CONSTRAINT documents_techniques_type_check
  CHECK (type = ANY (ARRAY['plan'::text, 'manuel'::text, 'prestataire'::text, 'contrat'::text, 'attestation'::text]));
