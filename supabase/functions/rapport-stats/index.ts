import Anthropic from "npm:@anthropic-ai/sdk@0.135.0";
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
 * Rapport Stats (Ryad uniquement) : chiffres (stats_rapport, stats_equipe) +
 * compte rendu écrit par Claude.
 * - POST { mode: "direct", jours?, parc? } : appelé depuis l'onglet Stats
 *   (jeton de Ryad ou d'un compte autorisé aux Stats, contrôlé par acces_stats) → { rapport, equipe, compte_rendu }.
 * - POST { mode: "mail" } : appelé le lundi matin par pg_cron → mail à Ryad
 *   (semaine écoulée + tendance sur 8 semaines), une seule fois par semaine.
 */

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};
const repondre = (corps: unknown, status = 200) =>
  new Response(JSON.stringify(corps), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

const MODELE = "claude-opus-5-5";
const EMAIL_RAPPORT = "ryad.neki@nikito.com";

const CONSIGNES = `Tu es l'analyste maintenance des parcs de loisirs Nikito (GMAO ALBA). Tu écris un compte rendu pour Ryad, chef du service maintenance.
On te donne les chiffres en JSON : séries par semaine (tickets ouverts, clôturés, bloquants, tickets en cours en fin de semaine, délai moyen de résolution en heures, contrôles faits et manqués, blessés, connexions), répartition par parc, par activité, par niveau (bloquant / majeur / mineur), machines qui reviennent le plus, tickets en cours, et l'activité par personne.
Parcs : ALF = Alfortville, DOM = Rosny Domus, FRA = Franconville, SGB = Sainte-Geneviève-des-Bois.
Règles :
- Français simple et direct, phrases courtes, tutoiement (tu écris à Ryad).
- Appuie chaque constat sur un chiffre précis tiré des données ; n'invente rien. Si une donnée manque ou est trop faible pour conclure, dis-le.
- Compare la dernière semaine aux précédentes (hausse, baisse, stable) quand c'est possible.
- Alertes : seulement ce qui demande une action (bloquants qui s'accumulent, machine qui revient souvent, contrôles manqués, tickets ouverts depuis longtemps, blessés de niveau 3).
- Recommandations : concrètes, réalisables cette semaine, au plus 5.
- Pas de formule de politesse, pas de titre markdown, pas d'astérisques.`;

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["titre", "resume", "points_cles", "alertes", "recommandations"],
  properties: {
    titre: { type: "string" },
    resume: { type: "string" },
    points_cles: { type: "array", items: { type: "string" } },
    alertes: { type: "array", items: { type: "string" } },
    recommandations: { type: "array", items: { type: "string" } },
  },
};

interface CompteRendu {
  titre: string;
  resume: string;
  points_cles: string[];
  alertes: string[];
  recommandations: string[];
}

async function compteRendu(donnees: unknown, periode: string): Promise<CompteRendu> {
  const apiKey = Deno.env.get("ANTHROPIC_API_KEY");
  if (!apiKey) throw new Error("Clé ANTHROPIC_API_KEY non configurée");
  const client = new Anthropic({ apiKey });
  const reponse = await client.beta.messages.create({
    model: MODELE,
    max_tokens: 8000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "medium", format: { type: "json_schema", schema: SCHEMA } },
    system: CONSIGNES,
    messages: [{
      role: "user",
      content: `Période : ${periode}.\nChiffres :\n<donnees>\n${JSON.stringify(donnees)}\n</donnees>\nÉcris le compte rendu : un titre court, un résumé de 3 à 4 phrases, 4 à 6 points clés chiffrés, les alertes (liste vide s'il n'y en a pas) et les recommandations.`,
    }],
  });
  if (reponse.stop_reason === "refusal") throw new Error("Compte rendu refusé");
  const bloc = reponse.content.find((b) => b.type === "text");
  if (!bloc || bloc.type !== "text") throw new Error("Réponse vide");
  return JSON.parse(bloc.text) as CompteRendu;
}

const echapper = (t: string) =>
  String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

interface Semaine {
  semaine: string;
  ouverts: number;
  clotures: number;
  bloquants: number;
  en_cours_fin: number;
  delai_moyen_h: number | null;
  controles_faits: number;
  controles_manques: number;
  blesses: number;
}

/** Courbe en barres HTML (compatible mails) : ouverts / clôturés par semaine */
function barresHtml(semaines: Semaine[]): string {
  const max = Math.max(1, ...semaines.flatMap((s) => [s.ouverts, s.clotures]));
  const barre = (n: number, couleur: string) =>
    `<div style="height:${Math.max(2, Math.round((n / max) * 90))}px;width:14px;background:${couleur};border-radius:3px 3px 0 0;display:inline-block;vertical-align:bottom;margin:0 1px;"></div>`;
  const colonnes = semaines.map((s) => {
    const d = new Date(`${s.semaine}T12:00:00`);
    const lib = d.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit" });
    return `<td align="center" valign="bottom" style="padding:0 4px;">
      <div style="font-size:10px;color:#8b92b8;">${s.ouverts}/${s.clotures}</div>
      <div style="height:94px;vertical-align:bottom;">${barre(s.ouverts, "#E85A9B")}${barre(s.clotures, "#5DE5FF")}</div>
      <div style="font-size:10px;color:#8b92b8;padding-top:4px;">${lib}</div></td>`;
  }).join("");
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 4px;"><tr>${colonnes}</tr></table>
    <div style="font-size:11px;color:#8b92b8;"><span style="color:#E85A9B;">■</span> ouverts &nbsp; <span style="color:#5DE5FF;">■</span> clôturés (par semaine)</div>`;
}

function mailHtml(cr: CompteRendu, r: { semaines: Semaine[]; en_cours: Record<string, number> }, periode: string, lien: string): string {
  const derniere = r.semaines[r.semaines.length - 1];
  const kpi = (lib: string, val: string, couleur = "#ffffff") =>
    `<td style="background:#0a0e27;border-radius:10px;padding:10px 12px;"><div style="font-size:10px;color:#8b92b8;text-transform:uppercase;letter-spacing:1px;">${lib}</div><div style="font-size:20px;font-weight:700;color:${couleur};">${val}</div></td>`;
  const liste = (titre: string, items: string[], couleur: string) =>
    items.length
      ? `<div style="font-size:12px;color:${couleur};text-transform:uppercase;letter-spacing:1px;font-weight:700;padding:14px 0 6px;">${titre}</div><ul style="margin:0;padding-left:18px;color:#ffffff;font-size:14px;line-height:21px;">${items.map((i) => `<li style="padding-bottom:4px;">${echapper(i)}</li>`).join("")}</ul>`
      : "";
  return `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background-color:#0a0e27;font-family:Arial,Helvetica,sans-serif;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#0a0e27;"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;width:100%;">
<tr><td style="background-color:#131836;border-radius:16px;padding:24px;">
  <div style="font-size:11px;color:#8b92b8;text-transform:uppercase;letter-spacing:1.5px;">Rapport du lundi · ${echapper(periode)}</div>
  <div style="font-size:20px;color:#ffffff;font-weight:700;padding:6px 0 12px;">${echapper(cr.titre)}</div>
  <div style="font-size:14px;color:#c9cde6;line-height:21px;">${echapper(cr.resume)}</div>
  <table role="presentation" cellpadding="0" cellspacing="6" border="0" style="margin:16px 0 4px;width:100%;"><tr>
    ${kpi("Ouverts", String(derniere?.ouverts ?? 0), "#E85A9B")}
    ${kpi("Clôturés", String(derniere?.clotures ?? 0), "#5DE5FF")}
    ${kpi("En cours", String(r.en_cours?.total ?? 0))}
    ${kpi("Bloquants", String(r.en_cours?.bloquants ?? 0), "#FF4D6D")}
  </tr></table>
  ${barresHtml(r.semaines)}
  ${liste("Points clés", cr.points_cles, "#5DE5FF")}
  ${liste("Alertes", cr.alertes, "#FF4D6D")}
  ${liste("Recommandations", cr.recommandations, "#4DD09E")}
  <div style="padding-top:20px;"><a href="${lien}" style="display:inline-block;background:#5DE5FF;color:#0a0e27;padding:12px 22px;border-radius:10px;text-decoration:none;font-size:14px;font-weight:700;">Voir les courbes dans ALBA</a></div>
</td></tr>
<tr><td style="padding:14px 0 0;text-align:center;font-size:11px;color:#8b92b8;">Rapport automatique ALBA, envoyé à toi seul chaque lundi.</td></tr>
</table></td></tr></table></body></html>`;
}

const dateFr = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit" });

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 200, headers: corsHeaders });
  try {
    const corps = await req.json().catch(() => ({}));
    const url = Deno.env.get("SUPABASE_URL")!;
    const service = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

    if (corps.mode === "mail") {
      // Lundi : semaine écoulée (lundi → dimanche) + 8 semaines de tendance, une fois par semaine
      const maintenantParis = new Date(new Date().toLocaleString("en-US", { timeZone: "Europe/Paris" }));
      const lundi = new Date(maintenantParis);
      lundi.setDate(lundi.getDate() - ((lundi.getDay() + 6) % 7));
      lundi.setHours(0, 0, 0, 0);
      const semaineEcoulee = new Date(lundi);
      semaineEcoulee.setDate(lundi.getDate() - 7);
      const cle = semaineEcoulee.toISOString().slice(0, 10);
      const { error: deja } = await service.from("rapports_stats_envoyes").insert({ semaine: cle });
      if (deja) return repondre({ success: true, deja_envoye: cle });
      const depuis = new Date(semaineEcoulee);
      depuis.setDate(depuis.getDate() - 49);
      const [{ data: rapport, error: e1 }, { data: equipe }] = await Promise.all([
        service.rpc("stats_rapport", { p_depuis: depuis.toISOString(), p_parc: null }),
        service.rpc("stats_equipe", { p_depuis: semaineEcoulee.toISOString() }),
      ]);
      if (e1) throw e1;
      // La semaine en cours (incomplète) n'entre pas dans le rapport du lundi
      const r = rapport as { semaines: Semaine[]; en_cours: Record<string, number> };
      r.semaines = r.semaines.filter((s) => s.semaine <= cle);
      const fin = new Date(semaineEcoulee);
      fin.setDate(fin.getDate() + 6);
      const periode = `semaine du ${dateFr(cle)} au ${dateFr(fin.toISOString().slice(0, 10))}`;
      const actifs = ((equipe ?? []) as Record<string, unknown>[]).filter(
        (u) => Number(u.tickets_clotures) + Number(u.interventions) + Number(u.controles) + Number(u.bons) + Number(u.tickets_ouverts) > 0,
      );
      const cr = await compteRendu({ ...r, activite_par_personne_semaine_ecoulee: actifs }, `${periode} (tendance sur 8 semaines)`);
      const cleResend = Deno.env.get("RESEND_API_KEY");
      if (!cleResend) throw new Error("RESEND_API_KEY manquante");
      const envoi = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${cleResend}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          from: "ALBA by Nikito <noreply@nikito.tech>",
          to: [EMAIL_RAPPORT],
          subject: `Rapport ALBA · ${periode} · ${cr.titre}`.slice(0, 180),
          html: mailHtml(cr, r, periode, `${Deno.env.get("SITE_URL") || "https://nikito.tech"}/gmao/stats`),
        }),
      });
      if (!envoi.ok) {
        await service.from("rapports_stats_envoyes").delete().eq("semaine", cle);
        throw new Error(`Envoi impossible (${envoi.status}) : ${await envoi.text()}`);
      }
      return repondre({ success: true, envoye: cle });
    }

    // Mode direct : bouton de l'onglet Stats (Ryad uniquement)
    const jeton = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const db = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: `Bearer ${jeton}` } } });
    const { data: auth } = await db.auth.getUser(jeton);
    if (!auth?.user) return repondre({ success: false, error: "Non authentifié" }, 401);
    const { data: autorise } = await db.rpc("acces_stats");
    if (autorise !== true) return repondre({ success: false, error: "Accès refusé" }, 403);

    const jours = Math.min(365, Math.max(7, Number(corps.jours) || 30));
    const parc = typeof corps.parc === "string" && corps.parc !== "tous" ? corps.parc : null;
    const depuis = new Date(Date.now() - jours * 86_400_000).toISOString();
    const [{ data: rapport, error: e1 }, { data: equipe }] = await Promise.all([
      db.rpc("stats_rapport", { p_depuis: depuis, p_parc: parc }),
      db.rpc("stats_equipe", { p_depuis: depuis }),
    ]);
    if (e1) throw e1;
    const actifs = ((equipe ?? []) as Record<string, unknown>[]).filter(
      (u) => Number(u.tickets_clotures) + Number(u.interventions) + Number(u.controles) + Number(u.bons) + Number(u.tickets_ouverts) > 0,
    );
    const periode = `${jours} derniers jours${parc ? `, parc ${parc}` : ", tous les parcs"}`;
    const cr = await compteRendu({ ...(rapport as object), activite_par_personne: actifs }, periode);
    return repondre({ success: true, compte_rendu: cr, periode });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("rapport-stats:", message);
    return repondre({ success: false, error: "Rapport impossible pour le moment" }, 500);
  }
});
