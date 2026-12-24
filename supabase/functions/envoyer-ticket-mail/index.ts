import { createClient } from "npm:@supabase/supabase-js@2.45.0";

// Bandeau Nikito Maintenance en tête de chaque mail ALBA : ajouté au HTML de
// tout envoi Resend de cette fonction (même bloc dans toutes les fonctions).
const BANDEAU_ALBA =
  '<table role="presentation" data-alba-bandeau="1" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#0A0B26;"><tr><td align="center" style="padding:0;">' +
  '<img src="https://nikito.tech/email-bandeau.jpg" width="600" alt="Nikito Maintenance" style="display:block;width:100%;max-width:600px;height:auto;border:0;" />' +
  "</td></tr></table>";
const avecBandeauAlba = (html: unknown) =>
  typeof html !== "string" || html.includes("data-alba-bandeau")
    ? html
    : /<body[^>]*>/i.test(html)
      ? html.replace(/<body[^>]*>/i, (b) => b + BANDEAU_ALBA)
      : BANDEAU_ALBA + html;
const fetchSansBandeau = globalThis.fetch;
globalThis.fetch = (entree: Request | URL | string, init?: RequestInit) => {
  try {
    const url = typeof entree === "string" ? entree : entree instanceof URL ? entree.href : entree.url;
    if (url.startsWith("https://api.resend.com/emails") && typeof init?.body === "string") {
      const corps = JSON.parse(init.body);
      const maj = (m: { html?: unknown }) => (m && typeof m === "object" ? { ...m, html: avecBandeauAlba(m.html) } : m);
      init = { ...init, body: JSON.stringify(Array.isArray(corps) ? corps.map(maj) : maj(corps)) };
    }
  } catch {
    // corps non JSON : envoyé tel quel
  }
  return fetchSansBandeau(entree, init);
};

/**
 * Envoie un ticket par mail à une ou plusieurs personnes (prestataire,
 * collègue…) : numéro, parc, équipement, gravité, statut, description,
 * interventions déjà faites et liens vers les photos (valables 7 jours).
 *
 * Le ticket est lu avec le jeton de l'appelant : on ne peut envoyer que les
 * tickets qu'on a le droit de voir. L'appelant est en copie et en « répondre à ».
 * Chaque envoi est tracé dans le ticket (meta.envois_mail).
 *
 * Si l'appelant a connecté sa boîte Outlook (profil → outlook-connexion), le
 * mail part de SA vraie adresse via Microsoft Graph, photos en pièces jointes,
 * et il est rangé dans ses éléments envoyés. Sinon : envoi ALBA (Resend).
 *
 * Mode « brouillon » : rien n'est envoyé. La fonction renvoie un fichier .eml
 * (mail non envoyé, photos jointes) qu'Outlook ouvre comme un nouveau mail prêt
 * à partir de la boîte de l'utilisateur. Destinataires facultatifs.
 *
 * Appel : POST { incident_id, destinataires: string[], message?: string, mode?: "brouillon" }
 */

const MS_CLIENT = Deno.env.get("MS_CLIENT_ID") ?? "";
const MS_SECRET = Deno.env.get("MS_CLIENT_SECRET") ?? "";
const MS_TENANT = Deno.env.get("MS_TENANT_ID") || "organizations";
/** Pièces jointes : images seulement, 2,8 Mo au total (limite d'un envoi Graph) */
const PJ_MAX_TOTAL = 2_800_000;
const IMAGE = /\.(jpe?g|png|webp|heic|heif)$/i;

const base64 = (octets: Uint8Array) => {
  let bin = "";
  for (let i = 0; i < octets.length; i += 0x8000) bin += String.fromCharCode(...octets.subarray(i, i + 0x8000));
  return btoa(bin);
};

type Service = ReturnType<typeof createClient>;

/**
 * Envoi depuis la boîte Outlook de l'utilisateur. null = pas de connexion
 * Outlook (on passera par ALBA) ; sinon le résultat de l'envoi.
 */
async function envoyerViaOutlook(
  service: Service,
  utilisateurId: string,
  mail: { a: string[]; sujet: string; html: string; fichiers: { bucket: string; chemin: string; nom: string }[] },
): Promise<{ ok: boolean; erreur?: string; email?: string } | null> {
  if (!MS_CLIENT || !MS_SECRET) return null;
  const { data: cx } = await service.from("outlook_connexions").select("refresh_token, email").eq("utilisateur_id", utilisateurId).maybeSingle();
  if (!cx?.refresh_token) return null;

  const r = await fetch(`https://login.microsoftonline.com/${MS_TENANT}/oauth2/v2.0/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: MS_CLIENT,
      client_secret: MS_SECRET,
      grant_type: "refresh_token",
      refresh_token: cx.refresh_token as string,
      scope: "offline_access Mail.Send",
    }),
  });
  const t = await r.json().catch(() => ({}));
  if (!r.ok || !t.access_token) {
    console.error("envoyer-ticket-mail: jeton Outlook", r.status, t.error);
    // Connexion expirée ou retirée : on l'oublie, l'utilisateur la refera
    if (t.error === "invalid_grant") await service.from("outlook_connexions").delete().eq("utilisateur_id", utilisateurId);
    return { ok: false, erreur: "Connexion Outlook expirée : reconnecte ta boîte dans ton profil." };
  }
  if (t.refresh_token && t.refresh_token !== cx.refresh_token) {
    await service.from("outlook_connexions").update({ refresh_token: t.refresh_token, maj_le: new Date().toISOString() }).eq("utilisateur_id", utilisateurId);
  }

  // Photos en pièces jointes (les vidéos et le surplus restent en liens)
  const pj: Record<string, string>[] = [];
  let total = 0;
  for (const f of mail.fichiers.filter((x) => IMAGE.test(x.chemin))) {
    const { data } = await service.storage.from(f.bucket).download(f.chemin);
    if (!data) continue;
    const octets = new Uint8Array(await data.arrayBuffer());
    if (total + octets.length > PJ_MAX_TOTAL) continue;
    total += octets.length;
    const ext = (f.chemin.match(/\.([a-z0-9]+)$/i)?.[1] ?? "jpg").toLowerCase();
    pj.push({
      "@odata.type": "#microsoft.graph.fileAttachment",
      name: `${f.nom.replace(/[^\wÀ-ÿ -]+/g, "").trim() || "photo"}.${ext}`,
      contentType: data.type || (ext === "png" ? "image/png" : "image/jpeg"),
      contentBytes: base64(octets),
    });
  }

  const envoi = await fetch("https://graph.microsoft.com/v1.0/me/sendMail", {
    method: "POST",
    headers: { Authorization: `Bearer ${t.access_token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      message: {
        subject: mail.sujet,
        body: { contentType: "HTML", content: mail.html },
        toRecipients: mail.a.map((address) => ({ emailAddress: { address } })),
        attachments: pj,
      },
      saveToSentItems: true,
    }),
  });
  if (!envoi.ok) {
    console.error("envoyer-ticket-mail: Graph", envoi.status, await envoi.text());
    return { ok: false, erreur: `Envoi depuis Outlook impossible (${envoi.status})` };
  }
  return { ok: true, email: (cx.email as string) ?? undefined };
}

/** Trace dans le ticket (meta.envois_mail) */
async function tracer(service: Service, inc: { meta: unknown }, incidentId: string, envoi: Record<string, unknown>) {
  const meta = (inc.meta ?? {}) as Record<string, unknown>;
  const envois = Array.isArray(meta.envois_mail) ? meta.envois_mail : [];
  await service.from("incidents").update({ meta: { ...meta, envois_mail: [...envois, envoi] } }).eq("id", incidentId);
}

/** Photos jointes au brouillon : 10 Mo au total, le reste reste en liens dans le mail */
const EML_PJ_MAX = 10_000_000;
const b64Lignes = (octets: Uint8Array) => base64(octets).replace(/.{76}/g, "$&\r\n");
const enteteUtf8 = (t: string) => `=?UTF-8?B?${base64(new TextEncoder().encode(t))}?=`;
const nomAscii = (t: string) =>
  t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\w .()-]+/g, "").trim() || "photo";

/** Mail non envoyé (X-Unsent) au format .eml : Outlook l'ouvre comme un nouveau mail */
async function creerEml(
  service: Service,
  mail: { a: string[]; sujet: string; html: string; fichiers: { bucket: string; chemin: string; nom: string }[] },
): Promise<string> {
  const bord = `ALBA-${crypto.randomUUID()}`;
  const parties: string[] = [
    `--${bord}\r\nContent-Type: text/html; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64Lignes(new TextEncoder().encode(mail.html))}\r\n`,
  ];
  let total = 0;
  for (const f of mail.fichiers.filter((x) => IMAGE.test(x.chemin))) {
    const { data } = await service.storage.from(f.bucket).download(f.chemin);
    if (!data) continue;
    const octets = new Uint8Array(await data.arrayBuffer());
    if (total + octets.length > EML_PJ_MAX) continue;
    total += octets.length;
    const ext = (f.chemin.match(/\.([a-z0-9]+)$/i)?.[1] ?? "jpg").toLowerCase();
    const type = data.type || (ext === "png" ? "image/png" : "image/jpeg");
    const nom = `${nomAscii(f.nom)}.${ext}`;
    parties.push(
      `--${bord}\r\nContent-Type: ${type}; name="${nom}"\r\nContent-Disposition: attachment; filename="${nom}"\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64Lignes(octets)}\r\n`,
    );
  }
  const entetes = [
    "X-Unsent: 1",
    ...(mail.a.length ? [`To: ${mail.a.join(", ")}`] : []),
    `Subject: ${enteteUtf8(mail.sujet)}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/mixed; boundary="${bord}"`,
  ];
  return `${entetes.join("\r\n")}\r\n\r\n${parties.join("")}--${bord}--\r\n`;
}

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};

const MAX_DESTINATAIRES = 5;
const DUREE_LIEN_PHOTO = 7 * 24 * 3600;
const EMAIL = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]{2,}$/;

const repondre = (corps: unknown, status = 200) =>
  new Response(JSON.stringify(corps), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

const echapper = (t: string) =>
  t.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const texte = (t: string) => echapper(t).replace(/\n/g, "<br/>");

const STATUTS: Record<string, string> = {
  ouvert: "À faire",
  assigne: "Assigné",
  en_cours: "En cours",
  en_pause: "En pause",
  resolu: "Résolu",
  ferme: "Fermé",
  annule: "Supprimé",
};

const dateFr = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" })
    : "—";

type Ligne = [string, string | null | undefined];

function corpsMail(p: {
  expediteur: string;
  message: string;
  numero: string;
  titre: string;
  lignes: Ligne[];
  description: string | null;
  interventions: { tech: string; debut: string | null; fin: string | null; diagnostic: string | null; actions: string | null }[];
  photos: { nom: string; url: string }[];
}): string {
  const lignes = p.lignes
    .filter(([, v]) => v)
    .map(
      ([k, v]) =>
        `<tr><td style="padding:4px 12px 4px 0;color:#666;white-space:nowrap;vertical-align:top;">${echapper(k)}</td><td style="padding:4px 0;color:#1a1a2e;">${texte(String(v))}</td></tr>`
    )
    .join("");
  const interventions = p.interventions
    .map(
      (iv) => `<div style="border-left:3px solid #5DE5FF;padding:6px 12px;margin:8px 0;background:#f5f7fb;">
<div style="font-size:13px;color:#666;">${echapper(iv.tech)} · ${dateFr(iv.debut)}${iv.fin ? ` → ${dateFr(iv.fin)}` : " (en cours)"}</div>
${iv.diagnostic ? `<div><strong>Diagnostic :</strong> ${texte(iv.diagnostic)}</div>` : ""}
${iv.actions ? `<div><strong>Actions :</strong> ${texte(iv.actions)}</div>` : ""}
</div>`
    )
    .join("");
  const photos = p.photos
    .map((ph) => `<li><a href="${echapper(ph.url)}" style="color:#0a7ea4;">${echapper(ph.nom)}</a></li>`)
    .join("");

  return `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"></head>
<body style="margin:0;padding:24px;background:#ffffff;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.55;color:#1a1a2e;">
<p>Bonjour,</p>
<p>${echapper(p.expediteur)} vous transmet le ticket de maintenance <strong>${echapper(p.numero)}</strong>.</p>
${p.message ? `<p style="background:#f5f7fb;border-left:4px solid #5DE5FF;padding:10px 14px;">${texte(p.message)}</p>` : ""}
<h2 style="font-size:17px;margin:20px 0 8px;">${echapper(p.numero)} — ${echapper(p.titre)}</h2>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="font-size:14px;">${lignes}</table>
${p.description ? `<h3 style="font-size:15px;margin:18px 0 6px;">Description</h3><p>${texte(p.description)}</p>` : ""}
${interventions ? `<h3 style="font-size:15px;margin:18px 0 6px;">Interventions</h3>${interventions}` : ""}
${photos ? `<h3 style="font-size:15px;margin:18px 0 6px;">Photos / vidéos</h3><ul>${photos}</ul><p style="font-size:12px;color:#666;">Liens valables 7 jours.</p>` : ""}
<p style="margin-top:24px;">Pour toute question, répondez simplement à ce mail.</p>
<p style="font-size:12px;color:#888;margin-top:28px;">Envoyé depuis ALBA by Nikito (GMAO).</p>
</body></html>`;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 200, headers: corsHeaders });
  if (req.method !== "POST") return repondre({ success: false, error: "Méthode non autorisée" }, 405);

  try {
    const corps = await req.json().catch(() => ({}));
    const incidentId = typeof corps.incident_id === "string" ? corps.incident_id : null;
    const message = typeof corps.message === "string" ? corps.message.trim().slice(0, 2000) : "";
    const destinataires: string[] = Array.isArray(corps.destinataires)
      ? [...new Set(corps.destinataires.filter((d: unknown) => typeof d === "string").map((d: string) => d.trim().toLowerCase()))]
      : [];
    if (!incidentId) return repondre({ success: false, error: "Ticket manquant" }, 400);
    const brouillon = corps.mode === "brouillon";
    if (destinataires.length === 0 && !brouillon) return repondre({ success: false, error: "Indique au moins une adresse mail" }, 400);
    if (destinataires.length > MAX_DESTINATAIRES)
      return repondre({ success: false, error: `${MAX_DESTINATAIRES} destinataires maximum` }, 400);
    const invalide = destinataires.find((d) => !EMAIL.test(d) || d.length > 200);
    if (invalide) return repondre({ success: false, error: `Adresse invalide : ${invalide}` }, 400);

    const resendApiKey = Deno.env.get("RESEND_API_KEY");
    if (!resendApiKey) return repondre({ success: false, error: "Envoi de mails non configuré" }, 500);

    // Appelant : compte interne connecté (le staff PIN n'a pas de session)
    const jeton = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const appelant = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: `Bearer ${jeton}` } },
    });
    const { data: auth } = await appelant.auth.getUser(jeton);
    if (!auth?.user) return repondre({ success: false, error: "Connecte-toi pour envoyer un ticket" }, 401);

    const service = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const { data: moi } = await service
      .from("utilisateurs")
      .select("id, prenom, nom, email, actif")
      .eq("auth_user_id", auth.user.id)
      .maybeSingle();
    if (!moi?.actif) return repondre({ success: false, error: "Compte introuvable ou désactivé" }, 403);

    // Le ticket est lu avec les droits de l'appelant
    const { data: inc, error: errInc } = await appelant
      .from("incidents")
      .select(
        "id, numero_bt, titre, description, statut, declare_le, declare_par_nom, declare_par_id, photos_urls, pause_motif, attente_piece, attente_piece_detail, externe, externe_nom, externe_date_prevue, meta, equipement_id, niveaux_priorite(nom), equipements(code, libelle)"
      )
      .eq("id", incidentId)
      .maybeSingle();
    if (errInc || !inc) return repondre({ success: false, error: "Ticket introuvable ou non accessible" }, 404);

    const { data: parcId } = await appelant.rpc("parc_de_ticket", {
      p_equipement_id: inc.equipement_id,
      p_meta: inc.meta,
      p_declare_par_id: inc.declare_par_id,
    });
    const { data: parc } = parcId
      ? await service.from("parcs").select("nom").eq("id", parcId).maybeSingle()
      : { data: null };

    const { data: ivs } = await service
      .from("interventions")
      .select("debut, fin, diagnostic, actions_realisees, photos_avant, photos_apres, technicien_id")
      .eq("incident_id", incidentId)
      .order("debut");
    const techIds = [...new Set((ivs ?? []).map((iv) => iv.technicien_id).filter(Boolean))];
    const { data: techs } = techIds.length
      ? await service.from("utilisateurs").select("id, prenom, nom").in("id", techIds)
      : { data: [] as { id: string; prenom: string; nom: string }[] };
    const nomTech = new Map((techs ?? []).map((t) => [t.id, `${t.prenom ?? ""} ${t.nom ?? ""}`.trim()]));

    // Liens temporaires vers les photos / vidéos
    const photos: { nom: string; url: string }[] = [];
    const fichiers: { bucket: string; chemin: string; nom: string }[] = [];
    const signer = async (bucket: string, chemins: string[] | null | undefined, libelle: string) => {
      for (const [i, chemin] of (chemins ?? []).filter(Boolean).entries()) {
        const nom = `${libelle} ${i + 1}${/\.(mov|mp4|webm)$/i.test(chemin) ? " (vidéo)" : ""}`;
        fichiers.push({ bucket, chemin, nom });
        const { data } = await service.storage.from(bucket).createSignedUrl(chemin, DUREE_LIEN_PHOTO);
        if (data?.signedUrl) photos.push({ nom, url: data.signedUrl });
      }
    };
    await signer("alba-incidents", inc.photos_urls as string[] | null, "Signalement");
    for (const iv of ivs ?? []) {
      await signer("alba-interventions", iv.photos_avant as string[] | null, "Avant intervention");
      await signer("alba-interventions", iv.photos_apres as string[] | null, "Après intervention");
    }

    const equip = inc.equipements as unknown as { code: string; libelle: string } | null;
    const gravite = (inc.niveaux_priorite as unknown as { nom: string } | null)?.nom ?? null;
    const expediteur = `${moi.prenom ?? ""} ${moi.nom ?? ""}`.trim();
    const etat = [
      inc.pause_motif ? `En pause : ${inc.pause_motif}` : null,
      inc.attente_piece ? `En attente de pièce${inc.attente_piece_detail ? ` : ${inc.attente_piece_detail}` : ""}` : null,
      inc.externe ? `Confié à ${inc.externe_nom ?? "un intervenant extérieur"}${inc.externe_date_prevue ? ` (prévu le ${inc.externe_date_prevue})` : ""}` : null,
    ]
      .filter(Boolean)
      .join("\n");

    const html = corpsMail({
      expediteur,
      message,
      numero: inc.numero_bt,
      titre: inc.titre ?? "",
      lignes: [
        ["Parc", parc?.nom],
        ["Équipement", equip ? `${equip.libelle} (${equip.code})` : null],
        ["Gravité", gravite],
        ["Statut", STATUTS[inc.statut] ?? inc.statut],
        ["Suivi", etat || null],
        ["Déclaré le", dateFr(inc.declare_le)],
        ["Déclaré par", inc.declare_par_nom],
      ],
      description: inc.description,
      interventions: (ivs ?? []).map((iv) => {
        return {
          tech: nomTech.get(iv.technicien_id) || "Technicien",
          debut: iv.debut,
          fin: iv.fin,
          diagnostic: iv.diagnostic,
          actions: iv.actions_realisees,
        };
      }),
      photos,
    });

    const sujet = `Ticket ${inc.numero_bt}${parc?.nom ? ` — ${parc.nom}` : ""} — ${inc.titre ?? ""}`.slice(0, 200);

    // Brouillon : fichier .eml à ouvrir dans Outlook, rien n'est envoyé
    if (brouillon) {
      const eml = await creerEml(service, { a: destinataires, sujet, html: avecBandeauAlba(html) as string, fichiers });
      await tracer(service, inc, incidentId, { le: new Date().toISOString(), par_id: moi.id, par_nom: expediteur, a: destinataires, message: message || null, via: "brouillon" });
      return repondre({ success: true, via: "brouillon", eml, nom_fichier: `Ticket ${inc.numero_bt}.eml` });
    }

    // 1) Depuis la vraie boîte Outlook de l'appelant, s'il l'a connectée
    const outlook = await envoyerViaOutlook(service, moi.id, { a: destinataires, sujet, html, fichiers });
    if (outlook && !outlook.ok) return repondre({ success: false, error: outlook.erreur }, 502);
    const via = outlook?.ok ? "outlook" : "alba";

    // 2) Sinon, envoi ALBA (noreply), l'appelant en copie et en « répondre à »
    if (!outlook) {
      const envoi = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${resendApiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          from: "ALBA by Nikito <noreply@nikito.tech>",
          to: destinataires,
          ...(moi.email ? { cc: [moi.email], reply_to: moi.email } : {}),
          subject: sujet,
          html,
        }),
      });
      if (!envoi.ok) {
        console.error("envoyer-ticket-mail: Resend", envoi.status, await envoi.text());
        return repondre({ success: false, error: `Envoi du mail impossible (${envoi.status})` }, 502);
      }
    }

    await tracer(service, inc, incidentId, { le: new Date().toISOString(), par_id: moi.id, par_nom: expediteur, a: destinataires, message: message || null, via });

    return repondre({ success: true, destinataires, via, depuis: outlook?.email ?? null });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("envoyer-ticket-mail:", message);
    return repondre({ success: false, error: message }, 500);
  }
});
