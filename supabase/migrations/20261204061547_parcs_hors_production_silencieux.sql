-- Parcs pas encore en production (Marseille) : pas de contrôles générés, pas de mails de documents
CREATE OR REPLACE FUNCTION public.generer_tous_controles_quotidiens(p_date date DEFAULT CURRENT_DATE)
 RETURNS TABLE(parc_code text, controle_id uuid, nb_points bigint)
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE r RECORD; v_ctrl_id UUID; v_nb BIGINT;
BEGIN
  FOR r IN SELECT id, code FROM parcs WHERE actif = true AND en_production = true LOOP
    v_ctrl_id := generer_controle_par_type(r.id, 'quotidien'::type_controle, p_date);
    SELECT COUNT(*) INTO v_nb FROM controle_items ci WHERE ci.controle_id = v_ctrl_id;
    parc_code := r.code; controle_id := v_ctrl_id; nb_points := v_nb;
    RETURN NEXT;
  END LOOP;
END $function$;

CREATE OR REPLACE FUNCTION public.generer_tous_controles_hebdo(p_date date DEFAULT CURRENT_DATE)
 RETURNS TABLE(parc_code text, controle_id uuid, nb_points bigint)
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE r RECORD; v_ctrl_id UUID; v_nb BIGINT;
BEGIN
  FOR r IN SELECT id, code FROM parcs WHERE actif = true AND en_production = true LOOP
    v_ctrl_id := generer_controle_par_type(r.id, 'hebdo'::type_controle, p_date);
    SELECT COUNT(*) INTO v_nb FROM controle_items ci WHERE ci.controle_id = v_ctrl_id;
    parc_code := r.code; controle_id := v_ctrl_id; nb_points := v_nb;
    RETURN NEXT;
  END LOOP;
END $function$;

CREATE OR REPLACE FUNCTION public.generer_tous_controles_mensuel(p_date date DEFAULT CURRENT_DATE)
 RETURNS TABLE(parc_code text, controle_id uuid, nb_points bigint)
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE r RECORD; v_ctrl_id UUID; v_nb BIGINT;
BEGIN
  FOR r IN SELECT id, code FROM parcs WHERE actif = true AND en_production = true LOOP
    v_ctrl_id := generer_controle_par_type(r.id, 'mensuel'::type_controle, p_date);
    SELECT COUNT(*) INTO v_nb FROM controle_items ci WHERE ci.controle_id = v_ctrl_id;
    parc_code := r.code; controle_id := v_ctrl_id; nb_points := v_nb;
    RETURN NEXT;
  END LOOP;
END $function$;

CREATE OR REPLACE FUNCTION public.emails_documents_parc(p_parc uuid)
RETURNS TABLE(email text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp' SET row_security TO 'off' AS $function$
  SELECT DISTINCT lower(trim(x.email)) FROM (
    SELECT p.email_documents AS email FROM parcs p WHERE p.id = p_parc
    UNION ALL
    SELECT u.email FROM destinataires_documents_fixes d JOIN utilisateurs u ON u.id = d.utilisateur_id WHERE u.actif
  ) x
  WHERE x.email IS NOT NULL AND trim(x.email) <> ''
    AND EXISTS (SELECT 1 FROM parcs p WHERE p.id = p_parc AND p.en_production);
$function$;
