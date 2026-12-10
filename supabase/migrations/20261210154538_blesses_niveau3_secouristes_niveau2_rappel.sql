-- Blessés : niveau 3 uniquement avec intervention des secouristes ; niveau 2 avec case « client à rappeler »
ALTER TABLE public.declarations_blesses ADD COLUMN IF NOT EXISTS a_rappeler boolean NOT NULL DEFAULT false;

DO $$
DECLARE def text; avant text;
BEGIN
  -- declarer_blesse : contrôle niveau 3 + enregistrement de « à rappeler »
  def := pg_get_functiondef('public.declarer_blesse(uuid, jsonb, uuid)'::regprocedure);
  avant := def;
  def := regexp_replace(def,
    '(RAISE EXCEPTION ''Choisis le niveau de blessure \(1, 2 ou 3\)'';\s*END IF;)',
    E'\\1\n  IF v_niveau = 3 AND NOT v_secouristes THEN\n    RAISE EXCEPTION ''Le niveau 3 est réservé aux blessures avec intervention des secouristes'';\n  END IF;');
  def := regexp_replace(def, 'manager_prenom,(\s*)declare_par_id,', 'manager_prenom, a_rappeler,\1declare_par_id,');
  def := regexp_replace(def,
    '(nullif\(left\(trim\(coalesce\(p_donnees->>''manager_prenom'', ''''\)\), 100\), ''''\),)(\s*)(v_auteur\.id,)',
    E'\\1\\2v_niveau = 3 OR (v_niveau = 2 AND coalesce((p_donnees->>''a_rappeler'')::boolean, false)),\\2\\3');
  IF def = avant OR position('réservé aux blessures' in def) = 0
     OR position('manager_prenom, a_rappeler,' in def) = 0
     OR position('(p_donnees->>''a_rappeler'')::boolean' in def) = 0 THEN
    RAISE EXCEPTION 'declarer_blesse : modification non appliquée';
  END IF;
  EXECUTE def;

  -- Rappels « appeler le client » : niveau 3 ou niveau 2 coché
  def := pg_get_functiondef('public.rappels_appel_client_blesses()'::regprocedure);
  avant := def;
  def := replace(def, 'WHERE d.niveau = 3 AND', 'WHERE (d.niveau = 3 OR d.a_rappeler) AND');
  def := replace(def, '(blessé niveau 3, il y a', '(blessé niveau '' || v_d.niveau || '', il y a');
  IF def = avant OR position('d.a_rappeler' in def) = 0 THEN RAISE EXCEPTION 'rappels_appel_client_blesses : modification non appliquée'; END IF;
  EXECUTE def;

  def := pg_get_functiondef('public.reserver_mail_rappel_appel(uuid)'::regprocedure);
  avant := def;
  def := replace(def, 'AND d.niveau = 3 AND', 'AND (d.niveau = 3 OR d.a_rappeler) AND');
  IF def = avant THEN RAISE EXCEPTION 'reserver_mail_rappel_appel : modification non appliquée'; END IF;
  EXECUTE def;

  def := pg_get_functiondef('public.stats_blesses(timestamptz)'::regprocedure);
  avant := def;
  def := replace(def, 'd.client_appele_le IS NULL AND d.niveau::text = ''3''', 'd.client_appele_le IS NULL AND (d.niveau::text = ''3'' OR d.a_rappeler)');
  IF def = avant THEN RAISE EXCEPTION 'stats_blesses : modification non appliquée'; END IF;
  EXECUTE def;
END $$;
