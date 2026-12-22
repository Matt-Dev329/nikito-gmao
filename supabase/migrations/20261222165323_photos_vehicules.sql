-- Photos avant / après des emprunts de véhicules (déposées via la fonction photo-vehicule,
-- avec le code secret du QR). Lecture réservée aux gestionnaires (acces_vehicules).

CREATE TABLE IF NOT EXISTS public.voitures_photos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  emprunt_id uuid NOT NULL REFERENCES public.voitures_emprunts(id) ON DELETE CASCADE,
  moment text NOT NULL CHECK (moment IN ('avant', 'apres')),
  chemin text NOT NULL,
  cree_le timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_voitures_photos_emprunt ON public.voitures_photos (emprunt_id, moment);
ALTER TABLE public.voitures_photos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.voitures_photos FROM anon;
CREATE POLICY voitures_photos_lecture ON public.voitures_photos FOR SELECT TO authenticated
  USING ((SELECT acces_vehicules()));

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('alba-vehicules', 'alba-vehicules', false, 8388608, ARRAY['image/jpeg', 'image/png', 'image/webp'])
ON CONFLICT (id) DO NOTHING;

CREATE POLICY alba_vehicules_lecture ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'alba-vehicules' AND (SELECT public.acces_vehicules()));
