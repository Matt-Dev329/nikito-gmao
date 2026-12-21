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

// Récap du soir : un mail destiné uniquement à des comptes ALBA n'est pas envoyé
// tout de suite, il est mis en file (table mails_recap) puis regroupé par domaine
// dans un seul mail à 18 h (fonction envoyer-recap-mails). Même bloc partout.
const RECAP_DOMAINE = "Contrats";
const RECAP_SI = (_sujet: string) => true;
async function mettreEnRecap(m: Record<string, unknown>): Promise<boolean> {
  try {
    const liste = (v: unknown) =>
      (Array.isArray(v) ? v : v ? [v] : [])
        .map((x) => String(x).match(/<([^>]+)>/)?.[1] ?? String(x))
        .map((x) => x.trim().toLowerCase())
        .filter(Boolean);
    const dest = [...new Set([...liste(m.to), ...liste(m.cc), ...liste(m.bcc)])];
    const sujet = String(m.subject ?? "");
    if (!dest.length || m.attachments || !RECAP_SI(sujet)) return false;
    const base = Deno.env.get("SUPABASE_URL");
    const cle = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!base || !cle) return false;
    const h = { apikey: cle, Authorization: `Bearer ${cle}`, "Content-Type": "application/json" };
    const internes = await fetchSansBandeau(`${base}/rest/v1/rpc/mails_recap_internes`, {
      method: "POST",
      headers: h,
      body: JSON.stringify({ p_emails: dest }),
    });
    if (!internes.ok || (await internes.json()) !== true) return false;
    const html = typeof m.html === "string" ? m.html : null;
    const ajout = await fetchSansBandeau(`${base}/rest/v1/mails_recap`, {
      method: "POST",
      headers: { ...h, Prefer: "return=minimal" },
      body: JSON.stringify(dest.map((email) => ({ email, domaine: RECAP_DOMAINE, sujet, html }))),
    });
    return ajout.ok;
  } catch {
    return false;
  }
}

globalThis.fetch = async (entree: Request | URL | string, init?: RequestInit) => {
  try {
    const url = typeof entree === "string" ? entree : entree instanceof URL ? entree.href : entree.url;
    if (url.startsWith("https://api.resend.com/emails") && typeof init?.body === "string") {
      const corps = JSON.parse(init.body);
      if (!Array.isArray(corps) && corps && typeof corps === "object" && (await mettreEnRecap(corps))) {
        return new Response(JSON.stringify({ id: "recap" }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      const maj = (m: { html?: unknown }) => (m && typeof m === "object" ? { ...m, html: avecBandeauAlba(m.html) } : m);
      init = { ...init, body: JSON.stringify(Array.isArray(corps) ? corps.map(maj) : maj(corps)) };
    }
  } catch {
    // corps non JSON : envoyé tel quel
  }
  return fetchSansBandeau(entree, init);
};

/**
 * Alerte de fin de contrat prestataire : mail (et notification appli) 60 puis
 * 30 jours avant la date de fin, au chef d'équipe et aux directeurs du parc.
 * Appelé chaque jour par pg_cron (gmao_alertes_fin_contrats) ; un seul envoi
 * par contrat et par palier (alertes_contrats_envoyees).
 */

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};

const repondre = (corps: unknown, status = 200) =>
  new Response(JSON.stringify(corps), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

const esc = (t: string | null | undefined) =>
  (t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const dateFr = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("fr-FR");
const PALIERS = [60, 30];

type Contrat = {
  id: string;
  titre: string;
  prestataire: string | null;
  activite: string | null;
  parc_id: string | null;
  prochaine_echeance: string | null;
  parc: { code: string; nom: string } | null;
  analyse:
    | { resume: string | null; date_fin: string | null; preavis: string | null; date_limite_resiliation: string | null; reconduction: string | null; montant: string | null }
    | { resume: string | null; date_fin: string | null; preavis: string | null; date_limite_resiliation: string | null; reconduction: string | null; montant: string | null }[]
    | null;
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 200, headers: corsHeaders });

  const service = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  try {
    const resendApiKey = Deno.env.get("RESEND_API_KEY") ?? "";
    if (!resendApiKey) throw new Error("RESEND_API_KEY manquante");
    const siteUrl = Deno.env.get("SITE_URL") || "https://nikito.tech";

    // Date du jour à Paris
    const aujourdhui = new Date(new Date().toLocaleString("en-US", { timeZone: "Europe/Paris" }));
    aujourdhui.setHours(12, 0, 0, 0);

    const { data, error } = await service
      .from("documents_techniques")
      .select(
        "id, titre, prestataire, activite, parc_id, prochaine_echeance, parc:parcs(code, nom), analyse:analyses_contrats(resume, date_fin, preavis, date_limite_resiliation, reconduction, montant)",
      )
      .eq("type", "contrat")
      .eq("actif", true);
    if (error) throw error;

    const [{ data: equipe }, { data: liens }] = await Promise.all([
      service.from("utilisateurs").select("id, email, roles!inner(code)").eq("actif", true).in("roles.code", ["chef_maintenance", "directeur_parc"]),
      service.from("parcs_utilisateurs").select("utilisateur_id, parc_id"),
    ]);
    const membres = (equipe ?? []) as unknown as { id: string; email: string | null; roles: { code: string } }[];
    const parcsDe = new Map<string, Set<string>>();
    ((liens ?? []) as { utilisateur_id: string; parc_id: string }[]).forEach((l) => {
      if (!parcsDe.has(l.utilisateur_id)) parcsDe.set(l.utilisateur_id, new Set());
      parcsDe.get(l.utilisateur_id)!.add(l.parc_id);
    });

    let envoyes = 0;
    for (const c of (data ?? []) as unknown as Contrat[]) {
      const a = Array.isArray(c.analyse) ? c.analyse[0] ?? null : c.analyse;
      const fin = c.prochaine_echeance ?? a?.date_fin ?? null;
      if (!fin) continue;
      const jours = Math.round((new Date(`${fin}T12:00:00`).getTime() - aujourdhui.getTime()) / 86_400_000);
      // Palier atteint le plus proche (30 si moins de 30 jours, sinon 60) : un contrat
      // déposé tard ou un jour sans cron reçoit quand même son alerte
      const palier = [...PALIERS].sort((x, y) => x - y).find((p) => jours >= 0 && jours <= p);
      if (!palier) continue;

      const { error: deja } = await service.from("alertes_contrats_envoyees").insert({ document_id: c.id, palier });
      if (deja) continue;

      const destinataires = membres.filter(
        (u) => u.roles.code === "chef_maintenance" || !c.parc_id || parcsDe.get(u.id)?.has(c.parc_id),
      );
      const emails = [...new Set(destinataires.map((u) => u.email).filter((e): e is string => !!e))];
      const parc = c.parc ? `${c.parc.code} · ${c.parc.nom}` : "Tous les parcs";
      const titre = `Fin de contrat dans ${jours} jours · ${c.titre}${c.parc ? ` · ${c.parc.code}` : ""}`;
      const lignes: [string, string | null][] = [
        ["Parc", parc],
        ["Prestataire", c.prestataire],
        ["Domaine", c.activite],
        ["Fin du contrat", dateFr(fin)],
        ["Reconduction", a?.reconduction ?? null],
        ["Préavis", a?.preavis ?? null],
        ["Résilier avant le", a?.date_limite_resiliation ? dateFr(a.date_limite_resiliation) : null],
        ["Prix", a?.montant ?? null],
      ];
      const html = `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background-color:#0a0e27;font-family:Arial,Helvetica,sans-serif;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#0a0e27;"><tr><td align="center" style="padding:32px 16px;">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;width:100%;">
  <tr><td align="center" style="padding:0 0 20px 0;"><span style="font-size:22px;font-weight:700;letter-spacing:4px;color:#ffffff;"><span style="color:#5DE5FF;">A</span>LBA <span style="color:#8b92b8;font-size:13px;font-weight:400;">by Nikito</span></span></td></tr>
  <tr><td style="background-color:#131836;border-radius:14px;padding:22px;border-left:4px solid ${jours <= 30 ? "#FF4D6D" : "#FFB547"};">
    <div style="font-size:18px;color:#ffffff;font-weight:600;padding-bottom:4px;">Ce contrat se termine dans ${jours} jours</div>
    <div style="font-size:15px;color:#5DE5FF;padding-bottom:14px;">${esc(c.titre)}</div>
    ${a?.resume ? `<div style="font-size:13px;color:#d6d9ec;line-height:1.5;padding-bottom:14px;">${esc(a.resume)}</div>` : ""}
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="font-size:13px;">
      ${lignes.filter(([, v]) => v).map(([l, v]) => `<tr><td style="padding:3px 12px 3px 0;color:#8b92b8;white-space:nowrap;vertical-align:top;">${esc(l)}</td><td style="padding:3px 0;color:#ffffff;">${esc(v)}</td></tr>`).join("")}
    </table>
    <div style="font-size:13px;color:#FFB547;padding-top:14px;">À décider maintenant : renouveler, renégocier ou résilier${a?.preavis ? " (attention au préavis)" : ""}.</div>
    <div style="padding-top:16px;"><a href="${siteUrl}/gmao/contrats" style="display:inline-block;background:#5DE5FF;color:#0a0e27;padding:10px 20px;border-radius:10px;text-decoration:none;font-size:13px;font-weight:700;">Voir le contrat</a></div>
  </td></tr>
  <tr><td style="padding:16px 0 0 0;text-align:center;font-size:11px;color:#8b92b8;">Alerte automatique ALBA (60 et 30 jours avant la fin). Ne pas répondre.</td></tr>
</table></td></tr></table></body></html>`;

      if (emails.length) {
        const r = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: { Authorization: `Bearer ${resendApiKey}`, "Content-Type": "application/json" },
          body: JSON.stringify({ from: "ALBA by Nikito <noreply@nikito.tech>", to: emails, subject: titre, html }),
        });
        if (!r.ok) {
          // Palier libéré pour un nouvel essai demain
          await service.from("alertes_contrats_envoyees").delete().eq("document_id", c.id).eq("palier", palier);
          console.error("alertes-fin-contrats: Resend", r.status, await r.text());
          continue;
        }
      }
      for (const u of destinataires) {
        await service.rpc("notifier_push", {
          p_utilisateur_id: u.id,
          p_titre: `Fin de contrat dans ${jours} j`,
          p_corps: `${c.titre}${c.parc ? ` · ${c.parc.code}` : ""}`,
          p_url: "/gmao/contrats",
        });
      }
      envoyes++;
    }
    return repondre({ success: true, alertes: envoyes });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("alertes-fin-contrats:", message);
    return repondre({ success: false, error: message }, 500);
  }
});
