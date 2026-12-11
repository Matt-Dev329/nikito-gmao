-- Catalogue de réparation : mise à jour chaque nuit de dimanche à lundi (un type d'équipement par passage)
SELECT cron.schedule('gmao_catalogue_reparation', '23 0-6 * * 1', $$SELECT net.http_post(
      url := 'https://xhpykmhbahiikqbzwfkc.supabase.co/functions/v1/generer-catalogue-reparation',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InhocHlrbWhiYWhpaWtxYnp3ZmtjIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzYyNTMzNzEsImV4cCI6MjA5MTgyOTM3MX0.w4oRRpCBC3KUUcmH00Af7nRgrz0RnuO5T1iXT36-bTo'),
      body := '{"mode":"lot"}'::jsonb,
      timeout_milliseconds := 150000)$$);
