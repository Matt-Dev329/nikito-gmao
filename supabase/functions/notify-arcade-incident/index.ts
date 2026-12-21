import "jsr:@supabase/functions-js/edge-runtime.d.ts";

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

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Authorization, X-Client-Info, Apikey",
};

interface ArcadeIncidentPayload {
  incident_id: string;
  numero_bt: string;
  titre: string;
  description: string | null;
  symptome: string | null;
  statut: string;
  priorite: string;
  equipement_code: string;
  equipement_libelle: string;
  numero_reader: string | null;
  numero_serie: string | null;
  categorie_nom: string | null;
  date_mise_service: string | null;
  date_fin_garantie: string | null;
  revenu_journalier_estime: number | null;
  parc_nom: string;
  parc_code: string;
  declare_le: string;
  declare_par_nom: string | null;
}

function buildHtml(p: ArcadeIncidentPayload): string {
  const prioriteColor =
    p.priorite === "Bloquant"
      ? "#FF4D6D"
      : p.priorite === "Majeur"
        ? "#FFB547"
        : "#5DE5FF";

  const dateStr = new Date(p.declare_le).toLocaleString("fr-FR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Paris",
  });

  return `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Incident Arcade — ${p.numero_bt}</title>
</head>
<body style="margin:0;padding:0;background-color:#0a0e27;font-family:Arial,Helvetica,sans-serif;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#0a0e27;">
  <tr>
    <td align="center" style="padding:40px 16px;">
      <table role="presentation" width="560" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;width:100%;">

        <!-- Header -->
        <tr>
          <td align="center" style="padding:0 0 32px 0;">
            <table role="presentation" cellpadding="0" cellspacing="0" border="0">
              <tr>
                <td style="font-size:24px;font-weight:700;letter-spacing:4px;color:#ffffff;text-align:center;">
                  <span style="color:#5DE5FF;">A</span>LBA <span style="color:#8b92b8;font-size:14px;font-weight:400;">by Nikito</span>
                </td>
              </tr>
            </table>
          </td>
        </tr>

        <!-- Card -->
        <tr>
          <td style="background-color:#131836;border-radius:16px;padding:36px 32px;">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">

              <!-- Alert badge -->
              <tr>
                <td align="center" style="padding-bottom:20px;">
                  <span style="display:inline-block;background-color:${prioriteColor};color:#0a0e27;font-size:12px;font-weight:700;text-transform:uppercase;padding:6px 16px;border-radius:20px;letter-spacing:1px;">
                    Incident ${p.priorite}
                  </span>
                </td>
              </tr>

              <tr>
                <td style="font-size:20px;color:#ffffff;font-weight:700;text-align:center;padding-bottom:24px;">
                  ${p.numero_bt} &mdash; ${p.titre}
                </td>
              </tr>

              <!-- Info table -->
              <tr>
                <td style="padding-bottom:24px;">
                  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid #1e2344;border-radius:10px;overflow:hidden;">
                    <tr>
                      <td style="padding:12px 16px;font-size:13px;color:#8b92b8;border-bottom:1px solid #1e2344;width:140px;">
                        &Eacute;quipement
                      </td>
                      <td style="padding:12px 16px;font-size:14px;color:#ffffff;border-bottom:1px solid #1e2344;font-weight:600;">
                        ${p.equipement_code} &mdash; ${p.equipement_libelle}
                      </td>
                    </tr>
                    ${
                p.numero_reader
                  ? `<tr>
                      <td style="padding:12px 16px;font-size:13px;color:#8b92b8;border-bottom:1px solid #1e2344;">
                        N&deg; Reader
                      </td>
                      <td style="padding:12px 16px;font-size:14px;color:#5DE5FF;border-bottom:1px solid #1e2344;font-weight:700;letter-spacing:0.5px;">
                        ${p.numero_reader}
                      </td>
                    </tr>`
                  : ""
              }
                    ${
                p.numero_serie
                  ? `<tr>
                      <td style="padding:12px 16px;font-size:13px;color:#8b92b8;border-bottom:1px solid #1e2344;">
                        N&deg; S&eacute;rie
                      </td>
                      <td style="padding:12px 16px;font-size:14px;color:#ffffff;border-bottom:1px solid #1e2344;">
                        ${p.numero_serie}
                      </td>
                    </tr>`
                  : ""
              }
                    ${
                p.categorie_nom
                  ? `<tr>
                      <td style="padding:12px 16px;font-size:13px;color:#8b92b8;border-bottom:1px solid #1e2344;">
                        Marque / Type
                      </td>
                      <td style="padding:12px 16px;font-size:14px;color:#ffffff;border-bottom:1px solid #1e2344;">
                        ${p.categorie_nom}
                      </td>
                    </tr>`
                  : ""
              }
                    ${
                p.date_mise_service
                  ? `<tr>
                      <td style="padding:12px 16px;font-size:13px;color:#8b92b8;border-bottom:1px solid #1e2344;">
                        Mise en service
                      </td>
                      <td style="padding:12px 16px;font-size:14px;color:#ffffff;border-bottom:1px solid #1e2344;">
                        ${new Date(p.date_mise_service).toLocaleDateString("fr-FR", { day: "2-digit", month: "long", year: "numeric" })}
                      </td>
                    </tr>`
                  : ""
              }
                    ${
                p.date_fin_garantie
                  ? `<tr>
                      <td style="padding:12px 16px;font-size:13px;color:#8b92b8;border-bottom:1px solid #1e2344;">
                        Fin de garantie
                      </td>
                      <td style="padding:12px 16px;font-size:14px;color:${new Date(p.date_fin_garantie) < new Date() ? "#FF4D6D" : "#ffffff"};border-bottom:1px solid #1e2344;${new Date(p.date_fin_garantie) < new Date() ? "font-weight:700;" : ""}">
                        ${new Date(p.date_fin_garantie).toLocaleDateString("fr-FR", { day: "2-digit", month: "long", year: "numeric" })}${new Date(p.date_fin_garantie) < new Date() ? " (expir&eacute;e)" : ""}
                      </td>
                    </tr>`
                  : ""
              }
                    <tr>
                      <td style="padding:12px 16px;font-size:13px;color:#8b92b8;border-bottom:1px solid #1e2344;">
                        Parc
                      </td>
                      <td style="padding:12px 16px;font-size:14px;color:#ffffff;border-bottom:1px solid #1e2344;">
                        ${p.parc_nom} (${p.parc_code})
                      </td>
                    </tr>
                    <tr>
                      <td style="padding:12px 16px;font-size:13px;color:#8b92b8;border-bottom:1px solid #1e2344;">
                        D&eacute;clar&eacute; le
                      </td>
                      <td style="padding:12px 16px;font-size:14px;color:#ffffff;border-bottom:1px solid #1e2344;">
                        ${dateStr}
                      </td>
                    </tr>
                    <tr>
                      <td style="padding:12px 16px;font-size:13px;color:#8b92b8;border-bottom:1px solid #1e2344;">
                        D&eacute;clar&eacute; par
                      </td>
                      <td style="padding:12px 16px;font-size:14px;color:#ffffff;border-bottom:1px solid #1e2344;">
                        ${p.declare_par_nom ?? "Syst&egrave;me"}
                      </td>
                    </tr>
                    <tr>
                      <td style="padding:12px 16px;font-size:13px;color:#8b92b8;">
                        Statut
                      </td>
                      <td style="padding:12px 16px;font-size:14px;color:#5DE5FF;font-weight:600;">
                        ${p.statut.toUpperCase()}
                      </td>
                    </tr>
                  </table>
                </td>
              </tr>

              ${
                p.revenu_journalier_estime
                  ? `<tr>
                <td style="padding-bottom:20px;">
                  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#FF4D6D15;border:1px solid #FF4D6D40;border-radius:10px;">
                    <tr>
                      <td style="padding:16px 20px;text-align:center;">
                        <div style="font-size:11px;color:#FF4D6D;text-transform:uppercase;letter-spacing:1.5px;font-weight:700;padding-bottom:6px;">Perte financi&egrave;re estim&eacute;e / jour</div>
                        <div style="font-size:28px;color:#FF4D6D;font-weight:800;">${Number(p.revenu_journalier_estime).toLocaleString("fr-FR", { minimumFractionDigits: 0, maximumFractionDigits: 0 })} &euro;</div>
                        <div style="font-size:11px;color:#8b92b8;padding-top:4px;">soit ~${(Number(p.revenu_journalier_estime) * 7).toLocaleString("fr-FR", { minimumFractionDigits: 0, maximumFractionDigits: 0 })} &euro; / semaine de panne</div>
                      </td>
                    </tr>
                  </table>
                </td>
              </tr>`
                  : ""
              }

              ${
                p.description
                  ? `<tr>
                <td style="padding-bottom:16px;">
                  <div style="font-size:13px;color:#8b92b8;padding-bottom:6px;">Description</div>
                  <div style="font-size:14px;color:#ffffff;line-height:22px;background-color:#0a0e27;border-radius:8px;padding:12px 16px;">
                    ${p.description}
                  </div>
                </td>
              </tr>`
                  : ""
              }

              ${
                p.symptome
                  ? `<tr>
                <td style="padding-bottom:16px;">
                  <div style="font-size:13px;color:#8b92b8;padding-bottom:6px;">Sympt&ocirc;me</div>
                  <div style="font-size:14px;color:#ffffff;line-height:22px;background-color:#0a0e27;border-radius:8px;padding:12px 16px;">
                    ${p.symptome}
                  </div>
                </td>
              </tr>`
                  : ""
              }

              <tr>
                <td style="font-size:13px;color:#8b92b8;text-align:center;padding-top:12px;line-height:20px;">
                  Cet &eacute;quipement n&eacute;cessite peut-&ecirc;tre une intervention du fournisseur arcade.
                </td>
              </tr>

            </table>
          </td>
        </tr>

        <!-- Footer -->
        <tr>
          <td style="padding:28px 0 0 0;">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
              <tr>
                <td style="font-size:11px;color:#8b92b8;text-align:center;line-height:20px;">
                  Cet email a &eacute;t&eacute; envoy&eacute; automatiquement par ALBA, ne pas r&eacute;pondre.
                </td>
              </tr>
              <tr>
                <td style="font-size:10px;color:#6E6E96;text-align:center;padding-top:16px;">
                  &copy; Nikito Group &middot; ALBA
                </td>
              </tr>
            </table>
          </td>
        </tr>

      </table>
    </td>
  </tr>
</table>
</body>
</html>`;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    const apiKey = Deno.env.get("RESEND_API_KEY");
    if (!apiKey) {
      return new Response(
        JSON.stringify({ success: false, error: "RESEND_API_KEY non configuree" }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const payload: ArcadeIncidentPayload = await req.json();

    const html = buildHtml(payload);
    const subject = `[ALBA] Incident Arcade ${payload.priorite} — ${payload.numero_bt} — ${payload.equipement_code} (${payload.parc_code})`;

    const resendRes = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: "ALBA by Nikito <noreply@nikito.tech>",
        to: ["joachim.miloche@ja-fg.com", "lilimarie.pellerin@ja-fg.com"],
        subject,
        html,
      }),
    });

    if (!resendRes.ok) {
      const errBody = await resendRes.text();
      console.error("[notify-arcade-incident] Resend error:", resendRes.status, errBody);
      return new Response(
        JSON.stringify({
          success: false,
          error: "Echec envoi email",
          resend_status: resendRes.status,
          resend_response: errBody,
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const resendData = await resendRes.json();
    console.log("[notify-arcade-incident] Email envoye:", resendData.id, "pour", payload.numero_bt);

    return new Response(
      JSON.stringify({ success: true, resend_id: resendData.id }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[notify-arcade-incident] Error:", message);
    return new Response(
      JSON.stringify({ success: false, error: "Erreur interne", detail: message }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }
});
