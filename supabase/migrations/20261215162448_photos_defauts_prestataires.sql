-- Photos des défauts tirées des rapports prestataires (ce qui est à corriger),
-- affichées sous chaque défaut dans Analyses prestataires.
CREATE TABLE public.photos_defauts_prestataires (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL REFERENCES public.documents_techniques(id) ON DELETE CASCADE,
  point_intitule text NOT NULL,
  observation integer,
  ordre integer NOT NULL DEFAULT 1,
  image text NOT NULL CHECK (image LIKE 'data:image/jpeg;base64,%'),
  cree_le timestamptz NOT NULL DEFAULT now(),
  UNIQUE (document_id, point_intitule, observation, ordre)
);
CREATE INDEX photos_defauts_prestataires_document_idx ON public.photos_defauts_prestataires (document_id);
ALTER TABLE public.photos_defauts_prestataires ENABLE ROW LEVEL SECURITY;
-- Lecture : mêmes personnes que l'analyse du rapport
CREATE POLICY photos_defauts_lecture ON public.photos_defauts_prestataires
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.documents_techniques d
                 WHERE d.id = photos_defauts_prestataires.document_id AND acces_rapports_prestataires(d.parc_id)));
GRANT SELECT ON public.photos_defauts_prestataires TO authenticated;
