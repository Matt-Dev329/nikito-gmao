-- Index de couverture des FK de arcade_resolutions_niveau1 (invariant « 0 FK sans index »).
CREATE INDEX IF NOT EXISTS idx_arcade_resol_n1_fiche ON public.arcade_resolutions_niveau1 (fiche_arcade_id);
CREATE INDEX IF NOT EXISTS idx_arcade_resol_n1_resolu_par ON public.arcade_resolutions_niveau1 (resolu_par_id);
