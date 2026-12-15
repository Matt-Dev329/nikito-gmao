import "jsr:@supabase/functions-js/edge-runtime.d.ts";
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
 * Demande de rapport mis à jour au prestataire (levée de réserves) : liste des
 * défauts corrigés, regroupés par rapport, avec les photos des corrections
 * (dans le mail et en pièces jointes). Copie et réponse à la personne qui demande.
 * Appelée par trg_envoyer_demande_levee (POST { demande_id }). On ne fait
 * confiance qu'à la base : seule une demande « a_envoyer » part, une seule fois.
 */

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};

const repondre = (corps: unknown, status = 200) =>
  new Response(JSON.stringify(corps), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

const echapper = (t: string) =>
  t.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const dateFr = (d: string | null) => (d ? new Date(d).toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" }) : "—");
const estImage = (chemin: string) => /\.(jpe?g|png|webp|heic|heif)$/i.test(chemin);
const nomFichier = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^\w.-]+/g, "_").replace(/_+/g, "_").slice(0, 60);

type Point = { document_id: string; intitule: string };
type Doc = { id: string; titre: string; activite: string | null; date_document: string | null; parc: { code: string; nom: string } | null };
type Levee = { document_id: string; point_intitule: string; attestation_chemin: string | null; attestation_nom: string | null; leve_le: string };

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 200, headers: corsHeaders });

  const service = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  let demandeId: string | null = null;
  try {
    const corps = await req.json().catch(() => ({}));
    demandeId = typeof corps.demande_id === "string" ? corps.demande_id : null;
    if (!demandeId) return repondre({ success: false, error: "demande_id requis" }, 400);

    // Prise de la demande (une seule fois)
    const { data: demande } = await service
      .from("demandes_levee_prestataires")
      .update({ statut: "en_cours" })
      .eq("id", demandeId)
      .eq("statut", "a_envoyer")
      .select("id, prestataire, email_destinataire, points, message, demande_par_id")
      .maybeSingle();
    if (!demande) return repondre({ success: true, deja: true });

    const resendApiKey = Deno.env.get("RESEND_API_KEY") ?? "";
    if (!resendApiKey) throw new Error("RESEND_API_KEY manquante");

    const points = (demande.points ?? []) as Point[];
    const docIds = [...new Set(points.map((p) => p.document_id))];
    const [{ data: docs, error: errDocs }, { data: levees, error: errLev }, { data: auteur }] = await Promise.all([
      service.from("documents_techniques").select("id, titre, activite, date_document, parc:parcs(code, nom)").in("id", docIds),
      service
        .from("levees_defauts_prestataires")
        .select("document_id, point_intitule, attestation_chemin, attestation_nom, leve_le")
        .in("document_id", docIds)
        .eq("statut", "levee"),
      demande.demande_par_id
        ? service.from("utilisateurs").select("prenom, nom, email").eq("id", demande.demande_par_id).maybeSingle()
        : Promise.resolve({ data: null }),
    ]);
    if (errDocs) throw errDocs;
    if (errLev) throw errLev;
    const documents = ((docs ?? []) as unknown as Doc[]).sort(
      (a, b) => (a.parc?.code ?? "~").localeCompare(b.parc?.code ?? "~") || a.titre.localeCompare(b.titre),
    );
    const leveeDe = (p: Point) =>
      ((levees ?? []) as Levee[]).find((l) => l.document_id === p.document_id && l.point_intitule.trim() === p.intitule.trim()) ?? null;

    const a = auteur as { prenom: string | null; nom: string | null; email: string | null } | null;
    const nomAuteur = a ? `${a.prenom ?? ""} ${a.nom ?? ""}`.trim() : "L'équipe maintenance Nikito";
    const emailAuteur = a?.email?.trim() || null;

    // Photos / attestations : liens signés 30 jours (affichage dans le mail + pièces jointes)
    const liens = new Map<string, string>();
    const chemins = [...new Set(points.map((p) => leveeDe(p)?.attestation_chemin).filter(Boolean))] as string[];
    await Promise.all(
      chemins.map(async (c) => {
        const { data } = await service.storage.from("alba-techniques").createSignedUrl(c, 30 * 86400);
        if (data?.signedUrl) liens.set(c, data.signedUrl);
      }),
    );

    const attachments: { filename: string; path: string }[] = [];
    const dejaJoint = new Set<string>();
    let nbPoints = 0;
    const blocs = documents
      .map((d) => {
        const pts = points.filter((p) => p.document_id === d.id);
        if (!pts.length) return "";
        const lignes = pts
          .map((p) => {
            nbPoints++;
            const l = leveeDe(p);
            const c = l?.attestation_chemin ?? null;
            const lien = c ? liens.get(c) : undefined;
            if (c && lien && !dejaJoint.has(c)) {
              dejaJoint.add(c);
              const ext = (c.match(/\.[a-z0-9]+$/i)?.[0] ?? ".jpg").toLowerCase();
              attachments.push({ filename: `${d.parc?.code ?? "Nikito"}_${nomFichier(p.intitule)}${ext}`, path: lien });
            }
            const photo = c && lien && estImage(c)
              ? `<div style="padding-top:8px;"><a href="${lien}"><img src="${lien}" alt="Photo de la correction" width="260" style="width:260px;max-width:100%;height:auto;border-radius:8px;border:1px solid #d9dde6;" /></a></div>`
              : c && lien
                ? `<div style="padding-top:6px;font-size:13px;"><a href="${lien}" style="color:#0b6e99;">📎 ${echapper(l?.attestation_nom ?? "Justificatif")}</a></div>`
                : "";
            return `<tr><td style="padding:12px 0;border-top:1px solid #e6e9f0;vertical-align:top;">
              <div style="font-size:14px;color:#1b2033;font-weight:600;">✓ ${echapper(p.intitule)}</div>
              <div style="font-size:12px;color:#5b6475;padding-top:2px;">Corrigé le ${dateFr(l?.leve_le ?? null)}</div>
              ${photo}
            </td></tr>`;
          })
          .join("");
        return `<tr><td style="padding:18px 0 4px 0;">
          <div style="font-size:12px;color:#0b6e99;font-weight:700;letter-spacing:.5px;text-transform:uppercase;">${echapper(d.parc ? `Nikito ${d.parc.nom.replace(/^Nikito\s*/i, "")}` : "Nikito")}${d.activite ? ` — ${echapper(d.activite)}` : ""}</div>
          <div style="font-size:15px;color:#1b2033;font-weight:600;padding-top:2px;">${echapper(d.titre)}</div>
          <div style="font-size:12px;color:#5b6475;">Rapport du ${dateFr(d.date_document)}</div>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:6px;">${lignes}</table>
        </td></tr>`;
      })
      .join("");
    if (!nbPoints) throw new Error("Aucun défaut à envoyer");

    const message = (demande.message ?? "").trim();
    const parcs = [...new Set(documents.map((d) => d.parc?.code).filter(Boolean))].join(", ");
    const objet = `Nikito${parcs ? ` ${parcs}` : ""} – Levée de réserves : demande de rapport mis à jour (${nbPoints} point${nbPoints > 1 ? "s" : ""} corrigé${nbPoints > 1 ? "s" : ""})`;

    const html = `<!DOCTYPE html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background-color:#f4f6fa;font-family:Arial,Helvetica,sans-serif;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f4f6fa;">
  <tr><td align="center" style="padding:24px 12px;">
    <table role="presentation" width="640" cellpadding="0" cellspacing="0" border="0" style="max-width:640px;width:100%;background:#ffffff;border-radius:12px;">
      <tr><td style="padding:24px 24px 8px 24px;font-size:14px;color:#1b2033;line-height:1.6;white-space:pre-wrap;">${echapper(message || "Bonjour,\n\nSuite à votre contrôle, voici les points que nous avons corrigés. Pourriez-vous nous envoyer un rapport mis à jour sans ces défauts ?\n\nMerci d'avance.")}</td></tr>
      <tr><td style="padding:8px 24px 0 24px;font-size:13px;color:#5b6475;">Points corrigés (${nbPoints}) — photos des corrections ci-dessous et en pièces jointes :</td></tr>
      <tr><td style="padding:0 24px 16px 24px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${blocs}</table></td></tr>
      <tr><td style="padding:16px 24px 24px 24px;border-top:1px solid #e6e9f0;font-size:13px;color:#1b2033;">
        ${echapper(nomAuteur)}<br><span style="color:#5b6475;">Maintenance — Nikito</span>${emailAuteur ? `<br><a href="mailto:${echapper(emailAuteur)}" style="color:#0b6e99;">${echapper(emailAuteur)}</a>` : ""}
      </td></tr>
    </table>
    <div style="font-size:11px;color:#8a93a6;padding-top:10px;">Envoyé depuis ALBA, l'outil de maintenance de Nikito. Répondez directement à ce mail pour joindre ${echapper(nomAuteur)}.</div>
  </td></tr>
</table></body></html>`;

    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${resendApiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: "Nikito Maintenance <noreply@nikito.tech>",
        to: [demande.email_destinataire],
        ...(emailAuteur ? { cc: [emailAuteur], reply_to: emailAuteur } : {}),
        subject: objet,
        html,
        attachments,
      }),
    });
    if (!r.ok) throw new Error(`Resend ${r.status} : ${await r.text()}`);

    await service.from("demandes_levee_prestataires").update({ statut: "envoye", envoye_le: new Date().toISOString(), erreur: null }).eq("id", demandeId);
    return repondre({ success: true, points: nbPoints, pieces_jointes: attachments.length });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("demander-rapport-levee:", message);
    if (demandeId) await service.from("demandes_levee_prestataires").update({ statut: "erreur", erreur: message.slice(0, 1000) }).eq("id", demandeId);
    return repondre({ success: false, error: message }, 500);
  }
});
