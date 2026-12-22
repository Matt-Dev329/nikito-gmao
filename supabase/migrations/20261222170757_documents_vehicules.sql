-- Dossier documentaire par véhicule (réservé aux personnes ayant acces_vehicules)
ALTER TABLE public.voitures
  ADD COLUMN IF NOT EXISTS vin text,
  ADD COLUMN IF NOT EXISTS mise_en_circulation date,
  ADD COLUMN IF NOT EXISTS date_achat date,
  ADD COLUMN IF NOT EXISTS prix_achat numeric(10,2),
  ADD COLUMN IF NOT EXISTS assureur text,
  ADD COLUMN IF NOT EXISTS contrat_assurance text,
  ADD COLUMN IF NOT EXISTS traceur_imei text;

CREATE TABLE IF NOT EXISTS public.voitures_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicule_id uuid NOT NULL REFERENCES public.voitures(id) ON DELETE CASCADE,
  categorie text NOT NULL DEFAULT 'autre'
    CHECK (categorie IN ('achat','carte_grise','assurance','entretien','reparation','sinistre','amende','controle_technique','traceur','autre')),
  titre text NOT NULL CHECK (length(titre) BETWEEN 1 AND 200),
  date_document date,
  resume text,
  chemin text,
  nom_fichier text,
  mime text,
  cree_par_id uuid REFERENCES public.utilisateurs(id) ON DELETE SET NULL,
  cree_le timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS voitures_documents_vehicule_idx ON public.voitures_documents (vehicule_id, date_document DESC);
CREATE INDEX IF NOT EXISTS voitures_documents_cree_par_idx ON public.voitures_documents (cree_par_id);

ALTER TABLE public.voitures_documents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.voitures_documents FROM anon;
CREATE POLICY voitures_documents_gestion ON public.voitures_documents
  FOR ALL TO authenticated
  USING ((SELECT public.acces_vehicules()))
  WITH CHECK ((SELECT public.acces_vehicules()));

-- Fichiers : alba-vehicules/docs/<vehicule>/... ; lecture déjà couverte par alba_vehicules_lecture
CREATE POLICY alba_vehicules_docs_ajout ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'alba-vehicules' AND (storage.foldername(name))[1] = 'docs' AND (SELECT public.acces_vehicules()));
CREATE POLICY alba_vehicules_docs_suppression ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'alba-vehicules' AND (storage.foldername(name))[1] = 'docs' AND (SELECT public.acces_vehicules()));

-- Le dossier accepte aussi les PDF
UPDATE storage.buckets
   SET allowed_mime_types = ARRAY['image/jpeg','image/png','image/webp','application/pdf'],
       file_size_limit = 20971520
 WHERE id = 'alba-vehicules';
