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
const RECAP_DOMAINE = "Tickets";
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
 * Ticket résolu : notification dans l'appli + mail au chef d'équipe, à la
 * direction (Matthieu), aux directeurs de parc et aux managers (principaux ou
 * non) du parc du ticket.
 * Appelé par le trigger trg_notifier_ticket_resolu : POST { incident_id }.
 * Un seul envoi par ticket (table notifications_tickets_envoyees).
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

function corpsMail(titre: string, lignes: [string, string][], lien: string): string {
  const details = lignes
    .map(([l, v]) => `<tr><td style="padding:4px 12px 4px 0;color:#8b92b8;font-size:13px;vertical-align:top;white-space:nowrap;">${echapper(l)}</td><td style="padding:4px 0;color:#ffffff;font-size:14px;">${echapper(v)}</td></tr>`)
    .join("");
  return `<!DOCTYPE html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background-color:#0a0e27;font-family:Arial,Helvetica,sans-serif;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#0a0e27;">
  <tr><td align="center" style="padding:32px 16px;">
    <table role="presentation" width="560" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;width:100%;">
      <tr><td align="center" style="padding:0 0 24px 0;">
        <span style="font-size:22px;font-weight:700;letter-spacing:4px;color:#ffffff;"><span style="color:#5DE5FF;">A</span>LBA <span style="color:#8b92b8;font-size:13px;font-weight:400;">by Nikito</span></span>
      </td></tr>
      <tr><td style="background-color:#131836;border-radius:16px;padding:28px;border-left:4px solid #22C55E;">
        <div style="font-size:18px;color:#ffffff;font-weight:600;padding-bottom:16px;">${echapper(titre)}</div>
        <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="padding-bottom:20px;">${details}</table>
        <a href="${lien}" style="display:inline-block;background:#5DE5FF;color:#0a0e27;padding:12px 24px;border-radius:10px;text-decoration:none;font-size:14px;font-weight:700;">Voir le ticket</a>
      </td></tr>
      <tr><td style="padding:20px 0 0 0;text-align:center;font-size:11px;color:#8b92b8;">Message automatique ALBA, ne pas répondre.</td></tr>
    </table>
  </td></tr>
</table></body></html>`;
}

const nomComplet = (u: { prenom?: string | null; nom?: string | null } | null) =>
  u ? `${u.prenom ?? ""} ${u.nom ?? ""}`.trim() : "";

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 200, headers: corsHeaders });

  try {
    const corps = await req.json().catch(() => ({}));
    const incidentId = typeof corps.incident_id === "string" ? corps.incident_id : null;
    if (!incidentId) return repondre({ success: false, error: "incident_id requis" }, 400);

    const service = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const resendApiKey = Deno.env.get("RESEND_API_KEY") ?? "";
    const siteUrl = Deno.env.get("SITE_URL") || "https://nikito.tech";

    const { data: inc } = await service
      .from("incidents")
      .select("id, numero_bt, titre, statut, est_formation, declare_le, resolu_le, resolu_par_id, equipements(code, libelle, parc_id)")
      .eq("id", incidentId)
      .maybeSingle();
    // Seulement un vrai ticket résolu (l'appel ne fait confiance qu'à la base)
    if (!inc || inc.statut !== "resolu" || inc.est_formation) return repondre({ success: true, envoyes: 0 });
    // Pas de rattrapage des anciens tickets : résolu il y a moins d'une heure
    if (inc.resolu_le && Date.now() - new Date(inc.resolu_le).getTime() > 3600_000) return repondre({ success: true, envoyes: 0 });

    const { error: dejaEnvoye } = await service
      .from("notifications_tickets_envoyees")
      .insert({ incident_id: inc.id, evenement: "resolu" });
    if (dejaEnvoye) return repondre({ success: true, envoyes: 0, deja: true });

    const equip = inc.equipements as { code?: string; libelle?: string; parc_id?: string } | null;
    const { data: parcsTicket } = await service.rpc("parcs_du_ticket", { p_incident_id: inc.id });
    const parcIds: string[] = equip?.parc_id ? [equip.parc_id] : ((parcsTicket as string[] | null) ?? []);
    if (parcIds.length === 0) return repondre({ success: true, envoyes: 0 });

    const [{ data: parcs }, { data: liens }, { data: tech }, { data: interv }] = await Promise.all([
      service.from("parcs").select("id, nom").in("id", parcIds),
      service.from("parcs_utilisateurs").select("utilisateur_id").in("parc_id", parcIds),
      inc.resolu_par_id
        ? service.from("utilisateurs").select("prenom, nom").eq("id", inc.resolu_par_id).maybeSingle()
        : Promise.resolve({ data: null }),
      service.from("interventions").select("diagnostic, actions_realisees, debut").eq("incident_id", inc.id)
        .order("debut", { ascending: false }).limit(1).maybeSingle(),
    ]);

    const ids = [...new Set((liens ?? []).map((l: { utilisateur_id: string }) => l.utilisateur_id))];
    const [{ data: equipeParc }, { data: chefs }] = await Promise.all([
      ids.length
        ? service.from("utilisateurs").select("id, roles!inner(code)").eq("actif", true)
          .in("id", ids).in("roles.code", ["directeur_parc", "manager_parc"])
        : Promise.resolve({ data: [] }),
      // Chef d'équipe et direction : tous les parcs
      service.from("utilisateurs").select("id, roles!inner(code)").eq("actif", true)
        .in("roles.code", ["chef_maintenance", "direction"]),
    ]);
    const users = [...new Map([...(equipeParc ?? []), ...(chefs ?? [])].map((u: { id: string }) => [u.id, u])).values()];

    const nomParc = (parcs ?? []).map((p: { nom: string }) => p.nom).join(", ");
    const equipement = [equip?.code, equip?.libelle].filter(Boolean).join(" · ");
    const technicien = nomComplet(tech as { prenom?: string; nom?: string } | null) || "Technicien";
    const duree = inc.declare_le && inc.resolu_le
      ? Math.round((new Date(inc.resolu_le).getTime() - new Date(inc.declare_le).getTime()) / 60000)
      : null;
    const dureeTexte = duree === null ? "" : duree < 60 ? `${duree} min` : duree < 1440 ? `${Math.floor(duree / 60)} h ${String(duree % 60).padStart(2, "0")}` : `${Math.floor(duree / 1440)} j ${Math.floor((duree % 1440) / 60)} h`;

    const titre = `Ticket résolu · ${inc.numero_bt} · ${nomParc}`;
    const texte = `${technicien} a résolu « ${inc.titre} »${equipement ? ` (${equipement})` : ""}${dureeTexte ? ` en ${dureeTexte}` : ""}.`;
    const url = `/gmao/operations/${inc.numero_bt}`;
    const iv = interv as { diagnostic?: string | null; actions_realisees?: string | null } | null;
    const lignes: [string, string][] = [
      ["Parc", nomParc],
      ["Ticket", `${inc.numero_bt} · ${inc.titre}`],
      ...(equipement ? [["Équipement", equipement] as [string, string]] : []),
      ["Résolu par", technicien],
      ...(dureeTexte ? [["Durée", dureeTexte] as [string, string]] : []),
      ...(iv?.diagnostic ? [["Diagnostic", iv.diagnostic] as [string, string]] : []),
      ...(iv?.actions_realisees ? [["Actions", iv.actions_realisees] as [string, string]] : []),
    ];

    // Notification sur le téléphone : équipe du parc, chef d'équipe et direction (inchangé)
    let envoyes = 0;
    for (const u of users as { id: string }[]) {
      await service.rpc("notifier_push", { p_utilisateur_id: u.id, p_titre: titre, p_corps: texte, p_url: url });
      envoyes++;
    }
    // Mail (rapport de réparation) : adresse générique du parc + Ryad, Matthieu, Dina
    const listes = await Promise.all(parcIds.map((p) => service.rpc("emails_documents_parc", { p_parc: p })));
    const emails = [...new Set(
      listes.flatMap((l) => ((l.data ?? []) as { email: string | null }[]).map((x) => x.email?.trim().toLowerCase()))
        .filter(Boolean),
    )] as string[];
    for (const email of resendApiKey ? emails : []) {
      const r = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${resendApiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          from: "ALBA by Nikito <noreply@nikito.tech>",
          to: [email],
          subject: titre,
          html: corpsMail(titre, lignes, `${siteUrl}${url}`),
        }),
      });
      if (!r.ok) console.error("notifier-ticket-resolu: Resend", r.status, await r.text());
    }
    return repondre({ success: true, envoyes, mails: emails.length });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("notifier-ticket-resolu:", message);
    return repondre({ success: false, error: message }, 500);
  }
});
