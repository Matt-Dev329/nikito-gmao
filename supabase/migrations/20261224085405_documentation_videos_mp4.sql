-- Documentation : les vidéos (mp4) sont acceptées dans le stockage des
-- documents techniques, pour ranger les vidéos d'explication d'ALBA.
UPDATE storage.buckets
   SET allowed_mime_types = (
     SELECT array_agg(DISTINCT m) FROM unnest(coalesce(allowed_mime_types, '{}') || ARRAY['video/mp4']) m
   )
 WHERE id = 'alba-techniques';
