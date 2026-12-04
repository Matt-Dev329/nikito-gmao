-- Rapport du lundi : une seule fois par semaine (anti-doublon) ; stats_equipe utilisable par le service
CREATE TABLE public.rapports_stats_envoyes (
  semaine date PRIMARY KEY,
  envoye_le timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.rapports_stats_envoyes ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE def text := pg_get_functiondef('public.stats_equipe'::regproc);
BEGIN
  def := replace(def, 'IF NOT coalesce(acces_tableau_de_bord(), false) THEN',
                      'IF NOT (coalesce(acces_tableau_de_bord(), false) OR coalesce((SELECT auth.role()), '''') = ''service_role'') THEN');
  EXECUTE def;
END $$;
GRANT EXECUTE ON FUNCTION public.stats_equipe(timestamptz) TO service_role;
