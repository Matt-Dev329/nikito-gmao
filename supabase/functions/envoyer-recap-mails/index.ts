import { createClient } from "npm:@supabase/supabase-js@2.45.0";

/**
 * Récap du soir (18 h, pg_cron) : regroupe les mails mis en file par les autres
 * fonctions (table mails_recap) en UN mail par destinataire et par domaine
 * (Tickets, Contrôles, Blessés, Commandes…). Chaque ligne n'est envoyée qu'une
 * fois (envoye_le réservé avant l'envoi, remis à vide si Resend échoue).
 */

const BANDEAU_ALBA =
  '<table role="presentation" data-alba-bandeau="1" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#0A0B26;"><tr><td align="center" style="padding:0;">' +
  '<img src="https://nikito.tech/email-bandeau.jpg" width="600" alt="Nikito Maintenance" style="display:block;width:100%;max-width:600px;height:auto;border:0;" />' +
  "</td></tr></table>";

interface Ligne {
  id: number;
  email: string;
  domaine: string;
  sujet: string;
  html: string | null;
  cree_le: string;
}

const echapper = (t: string) =>
  t.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const heureParis = (iso: string) =>
  new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
const jourParis = (d = new Date()) =>
  new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", weekday: "long", day: "numeric", month: "long" }).format(d);

/** Texte lisible d'un mail HTML (sans le bandeau, les styles ni les boutons) */
function texte(html: string | null, sujet: string): string {
  if (!html) return "";
  const brut = html
    .replace(/<(style|head|script)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<a\b[^>]*>[\s\S]*?<\/a>/gi, " ")
    .replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, " ")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && l !== sujet && !/^ALBA( by Nikito)?$/i.test(l) && !/ne pas répondre/i.test(l))
    .join(" · ");
  return brut.length > 380 ? brut.slice(0, 377) + "…" : brut;
}

/** Premier lien vers ALBA présent dans le mail */
function lien(html: string | null): string | null {
  const m = html?.match(/href="(https:\/\/(?:www\.)?nikito\.tech[^"]*)"/i);
  return m ? m[1] : null;
}

function corpsRecap(domaine: string, lignes: Ligne[]): string {
  const items = lignes
    .map((l) => {
      const t = texte(l.html, l.sujet);
      const u = lien(l.html);
      return `<tr><td style="padding:14px 0;border-bottom:1px solid #232a4d;">
  <div style="font-size:12px;color:#5DE5FF;font-weight:700;">${heureParis(l.cree_le)}</div>
  <div style="font-size:15px;color:#ffffff;font-weight:600;padding:2px 0 4px 0;">${echapper(l.sujet)}</div>
  ${t ? `<div style="font-size:13px;color:#8b92b8;line-height:19px;">${echapper(t)}</div>` : ""}
  ${u ? `<a href="${echapper(u)}" style="font-size:13px;color:#5DE5FF;text-decoration:none;font-weight:600;">Ouvrir dans ALBA →</a>` : ""}
</td></tr>`;
    })
    .join("\n");
  return `<!DOCTYPE html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background-color:#0a0e27;font-family:Arial,Helvetica,sans-serif;">${BANDEAU_ALBA}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#0a0e27;">
  <tr><td align="center" style="padding:28px 16px;">
    <table role="presentation" width="560" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;width:100%;">
      <tr><td style="background-color:#131836;border-radius:16px;padding:24px 28px;">
        <div style="font-size:12px;letter-spacing:2px;color:#8b92b8;text-transform:uppercase;">Récap du ${echapper(jourParis())}</div>
        <div style="font-size:20px;color:#ffffff;font-weight:700;padding:4px 0 6px 0;">${echapper(domaine)} · ${lignes.length} message${lignes.length > 1 ? "s" : ""}</div>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${items}</table>
      </td></tr>
      <tr><td style="padding:18px 0 0 0;text-align:center;font-size:11px;color:#8b92b8;">Récap automatique ALBA (un mail par domaine, chaque soir). Ne pas répondre.</td></tr>
    </table>
  </td></tr>
</table></body></html>`;
}

Deno.serve(async () => {
  const service = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const resendApiKey = Deno.env.get("RESEND_API_KEY") ?? "";
  if (!resendApiKey) return new Response(JSON.stringify({ success: false, error: "RESEND_API_KEY manquante" }), { status: 500 });

  const { data, error } = await service
    .from("mails_recap")
    .select("id, email, domaine, sujet, html, cree_le")
    .is("envoye_le", null)
    .order("cree_le")
    .limit(3000);
  if (error) return new Response(JSON.stringify({ success: false, error: error.message }), { status: 500 });

  const groupes = new Map<string, Ligne[]>();
  for (const l of (data ?? []) as Ligne[]) {
    const k = `${l.email}\u0000${l.domaine}`;
    groupes.set(k, [...(groupes.get(k) ?? []), l]);
  }

  let envoyes = 0;
  const erreurs: string[] = [];
  for (const lignes of groupes.values()) {
    const ids = lignes.map((l) => l.id);
    // Réserve les lignes : un appel en double ne renvoie rien
    const { data: reservees } = await service
      .from("mails_recap")
      .update({ envoye_le: new Date().toISOString() })
      .in("id", ids)
      .is("envoye_le", null)
      .select("id");
    const ok = new Set((reservees ?? []).map((r: { id: number }) => r.id));
    const aEnvoyer = lignes.filter((l) => ok.has(l.id));
    if (!aEnvoyer.length) continue;
    const { email, domaine } = aEnvoyer[0];
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${resendApiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: "ALBA by Nikito <noreply@nikito.tech>",
        to: [email],
        subject: `📬 Récap ${domaine} · ${aEnvoyer.length} message${aEnvoyer.length > 1 ? "s" : ""}`,
        html: corpsRecap(domaine, aEnvoyer),
      }),
    });
    if (r.ok) {
      envoyes++;
    } else {
      erreurs.push(`${domaine}: ${r.status}`);
      await service.from("mails_recap").update({ envoye_le: null }).in("id", [...ok]);
    }
    // Limite Resend : 2 envois par seconde
    await new Promise((res) => setTimeout(res, 600));
  }
  return new Response(JSON.stringify({ success: true, envoyes, erreurs }), { headers: { "Content-Type": "application/json" } });
});
