import { createClient } from "npm:@supabase/supabase-js@2.45.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Authorization, X-Client-Info, Apikey",
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

interface ModeExpert {
  priorite_override: string | null;
  technicien_assigne_id: string | null;
  echeance_souhaitee: string | null;
}

interface Payload {
  parc_id: string;
  equipement_id: string | null;
  categorie_id: string;
  symptome_id: string | null;
  symptome_libre: string | null;
  /** Photo ou vidéo du problème (au moins un média obligatoire, ici ou dans medias) */
  photo_url?: string | null;
  /** Plusieurs médias (photos / vidéos) */
  medias?: string[] | null;
  priorite_escaladee: boolean;
  /** Niveau choisi par le déclarant : bloquant (activité arrêtée), majeur (fonctionne avec des problèmes),
   *  mineur (fonctionne, souci de réglage ou visuel) */
  priorite_choisie?: string | null;
  equipement_manquant_label: string | null;
  declare_par_id: string;
  via?: string;
  role_signaleur?: string;
  mode_expert?: ModeExpert | null;
  est_brouillon?: boolean;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabase = createClient(supabaseUrl, serviceKey);

    const body: Payload = await req.json();

    if (!body.parc_id || !body.categorie_id || !body.declare_par_id) {
      return jsonResponse({ success: false, error: "Champs requis manquants (parc_id, categorie_id, declare_par_id)" }, 400);
    }
    // Description du problème obligatoire
    if (!body.symptome_libre || !body.symptome_libre.trim()) {
      return jsonResponse({ success: false, error: "Décris le problème : la description est obligatoire" }, 400);
    }
    // Photo / vidéo obligatoire
    const medias = [...(body.medias ?? []), ...(body.photo_url ? [body.photo_url] : [])].filter(
      (m, i, arr) => typeof m === "string" && m.trim() !== "" && arr.indexOf(m) === i,
    );
    if (medias.length === 0) {
      return jsonResponse({ success: false, error: "Photo obligatoire : prends une photo ou une vidéo du problème" }, 400);
    }

    // 1. Verify user has access to this parc
    const { data: access } = await supabase
      .from("parcs_utilisateurs")
      .select("id")
      .eq("utilisateur_id", body.declare_par_id)
      .eq("parc_id", body.parc_id)
      .maybeSingle();

    if (!access) {
      return jsonResponse({ success: false, error: "Acces au parc non autorise" }, 403);
    }

    // 2. Get user role to determine validation_manager
    const { data: user } = await supabase
      .from("utilisateurs")
      .select("id, prenom, nom, actif, signalement_karting, signalement_avec_validation, role_id, roles:role_id(code)")
      .eq("id", body.declare_par_id)
      .maybeSingle();

    const roleCode = (user?.roles as any)?.code ?? "staff_operationnel";

    // 3. Determine priorite_id from categorie criticite_defaut
    const { data: categorie } = await supabase
      .from("categories_equipement")
      .select("criticite_defaut, activite")
      .eq("id", body.categorie_id)
      .maybeSingle();

    // Le staff fait les contrôles mais ne crée pas de tickets, sauf :
    // - les staff autorisés au karting (signalement_karting), pour le karting : envoyé directement
    // - les staff autorisés avec validation (signalement_avec_validation), tout leur parc :
    //   ticket « À valider » par le directeur ou le manager principal du parc
    let needsManagerApproval = false;
    if (!user || roleCode === "staff_operationnel") {
      const actif = !!user && user.actif === true;
      const kartingAutorise = actif && user!.signalement_karting === true;
      const avecValidation = actif && (user as { signalement_avec_validation?: boolean }).signalement_avec_validation === true;
      if (!kartingAutorise && !avecValidation) {
        return jsonResponse({ success: false, error: "Le staff ne peut pas créer de ticket : préviens ton manager" }, 403);
      }
      // L'équipement doit être celui de la catégorie et du parc déclarés
      let equipementOk = true;
      if (body.equipement_id) {
        const { data: eq } = await supabase
          .from("equipements")
          .select("categorie_id, parc_id")
          .eq("id", body.equipement_id)
          .maybeSingle();
        equipementOk = eq?.categorie_id === body.categorie_id && eq?.parc_id === body.parc_id;
      }
      const estKarting = categorie?.activite === "Karting" && equipementOk;
      if (kartingAutorise && estKarting) {
        needsManagerApproval = false;
      } else if (avecValidation && equipementOk) {
        needsManagerApproval = true;
      } else {
        return jsonResponse({
          success: false,
          error: avecValidation ? "Équipement introuvable dans ce parc" : "Tu peux signaler uniquement des pannes du karting",
        }, 403);
      }
      body.mode_expert = null;
    }

    const prioriteChoisie = ["bloquant", "majeur", "mineur"].includes(body.priorite_choisie ?? "") ? body.priorite_choisie! : null;
    const criticiteCode = body.mode_expert?.priorite_override
      ?? prioriteChoisie
      ?? (body.priorite_escaladee ? "bloquant" : (categorie?.criticite_defaut ?? "mineur"));

    const { data: priorite } = await supabase
      .from("niveaux_priorite")
      .select("id, code")
      .eq("code", criticiteCode)
      .maybeSingle();

    if (!priorite) {
      return jsonResponse({ success: false, error: "Priorite introuvable" }, 500);
    }

    // 4. Get symptome label (sans problème de la liste : début de la description,
    // jamais « Autre »)
    let symptomeLabel = (body.symptome_libre ?? "").replace(/\s+/g, " ").trim().slice(0, 60) || "Problème signalé";
    if (body.symptome_id) {
      const { data: symptome } = await supabase
        .from("symptomes")
        .select("libelle")
        .eq("id", body.symptome_id)
        .maybeSingle();
      if (symptome) symptomeLabel = symptome.libelle;
    }

    // 5. Build titre
    let titre: string;
    if (body.equipement_id) {
      const { data: equip } = await supabase
        .from("equipements")
        .select("code")
        .eq("id", body.equipement_id)
        .maybeSingle();
      titre = `${equip?.code ?? "?"} — ${symptomeLabel}`;
    } else {
      titre = `${body.equipement_manquant_label ?? "Equipement inconnu"} — ${symptomeLabel}`;
    }

    // 6. Même machine, ticket encore en cours : le nouveau problème est ajouté à ce
    // ticket (description, photos, niveau le plus grave) au lieu d'en créer un autre
    if (body.equipement_id && body.est_brouillon !== true) {
      const { data: existant } = await supabase
        .from("incidents")
        .select("id, numero_bt, description, photos_urls, meta, assigne_a_id, validation_manager, niveaux_priorite:priorite_id(code, ordre)")
        .eq("equipement_id", body.equipement_id)
        .in("statut", ["ouvert", "assigne", "en_cours", "en_pause"])
        .eq("est_brouillon", false)
        .eq("est_formation", false)
        .is("supprime_le", null)
        .or("validation_manager.is.null,validation_manager.neq.refuse")
        .order("declare_le", { ascending: true })
        .limit(1)
        .maybeSingle();
      if (existant) {
        const prioExistante = existant.niveaux_priorite as { code: string; ordre: number } | null;
        const { data: prioNouvelle } = await supabase
          .from("niveaux_priorite")
          .select("id, code, ordre")
          .eq("id", priorite.id)
          .maybeSingle();
        const plusGrave = !!prioNouvelle && (!prioExistante || prioNouvelle.ordre < prioExistante.ordre);
        const declarant = [user?.prenom, user?.nom].filter(Boolean).join(" ") || "Quelqu'un";
        const quand = new Date().toLocaleString("fr-FR", {
          timeZone: "Europe/Paris", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit",
        });
        const ajout = `➕ Autre problème signalé le ${quand} par ${declarant} : ${symptomeLabel}` +
          (body.symptome_libre && body.symptome_libre.trim() !== symptomeLabel ? ` — ${body.symptome_libre.trim()}` : "");
        const meta = (existant.meta ?? {}) as Record<string, unknown>;
        const problemes = Array.isArray(meta.problemes_ajoutes) ? meta.problemes_ajoutes : [];
        const photos = [...new Set([...((existant.photos_urls as string[] | null) ?? []), ...medias])];
        const { error: majErr } = await supabase
          .from("incidents")
          .update({
            description: [existant.description, ajout].filter(Boolean).join("\n\n"),
            photos_urls: photos,
            ...(plusGrave ? { priorite_id: priorite.id } : {}),
            meta: {
              ...meta,
              problemes_ajoutes: [...problemes, {
                le: new Date().toISOString(),
                par_id: body.declare_par_id,
                par_nom: declarant,
                symptome_id: body.symptome_id,
                symptome: symptomeLabel,
                description: body.symptome_libre,
                priorite: priorite.code,
                medias,
                via: body.via ?? "tablette_signalement",
              }],
            },
          })
          .eq("id", existant.id);
        if (majErr) {
          console.error("Regroupement ticket error:", majErr);
          return jsonResponse({ success: false, error: majErr.message }, 500);
        }
        // Technicien déjà sur le ticket : prévenu du nouveau problème
        if (existant.assigne_a_id) {
          await supabase.rpc("notifier_push", {
            p_utilisateur_id: existant.assigne_a_id,
            p_titre: `Nouveau problème · ${existant.numero_bt}`,
            p_corps: `${symptomeLabel} (signalé par ${declarant})`,
            p_url: `/gmao/operations/${existant.numero_bt}`,
          }).then(() => undefined, () => undefined);
        }
        return jsonResponse({
          success: true,
          incident_id: existant.id,
          numero_bt: existant.numero_bt,
          priorite_code: plusGrave ? priorite.code : (prioExistante?.code ?? priorite.code),
          validation_manager: existant.validation_manager,
          regroupe: true,
        });
      }
    }

    // 7. INSERT incident — triggers handle numero_bt, notif, recurrence, 5P
    const { data: incident, error: insertErr } = await supabase
      .from("incidents")
      .insert({
        equipement_id: body.equipement_id,
        priorite_id: priorite.id,
        type_maintenance: "correctif_curatif",
        titre,
        description: body.symptome_libre,
        symptome: symptomeLabel,
        source: "staff_caisse",
        declare_par_id: body.declare_par_id,
        photos_urls: medias,
        est_brouillon: body.est_brouillon === true,
        validation_manager: needsManagerApproval ? "en_attente" : "auto",
        meta: {
          via: body.via ?? "tablette_signalement",
          role_signaleur: body.role_signaleur ?? roleCode,
          categorie_id: body.categorie_id,
          symptome_id: body.symptome_id,
          priorite_escaladee: body.priorite_escaladee,
          priorite_choisie: prioriteChoisie,
          priorite_initiale: categorie?.criticite_defaut ?? "mineur",
          equipement_manquant_saisi: !!body.equipement_manquant_label,
          declarant_role: roleCode,
          ...(body.mode_expert ? {
            mode_expert_utilise: true,
            priorite_override: body.mode_expert.priorite_override,
            technicien_assigne_id: body.mode_expert.technicien_assigne_id,
            echeance_souhaitee: body.mode_expert.echeance_souhaitee,
          } : { mode_expert_utilise: false }),
        },
      })
      .select("id, numero_bt, validation_manager")
      .single();

    if (insertErr) {
      console.error("Insert incident error:", insertErr);
      return jsonResponse({ success: false, error: insertErr.message }, 500);
    }

    return jsonResponse({
      success: true,
      incident_id: incident.id,
      numero_bt: incident.numero_bt,
      priorite_code: priorite.code,
      validation_manager: incident.validation_manager,
    });
  } catch (err) {
    console.error("creer-incident-signalement error:", err);
    return jsonResponse({ success: false, error: String(err) }, 500);
  }
});
