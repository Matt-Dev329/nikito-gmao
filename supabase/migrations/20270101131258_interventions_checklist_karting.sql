-- Clôture d'un ticket karting : vérifications Oui / Non (pression des pneus, freins, checking du kart, ventilateurs dépoussiérés)
ALTER TABLE public.interventions ADD COLUMN checklist_karting jsonb;
COMMENT ON COLUMN public.interventions.checklist_karting IS 'Karting : {pression_pneus, freins, checking_kart, ventilateurs} en true/false, saisi à la clôture';
