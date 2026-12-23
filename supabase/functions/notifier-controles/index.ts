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
const RECAP_DOMAINE = "Contrôles";
// Les contrôles d'ouverture (quotidiens) partent tout de suite, hors récap.
const RECAP_SI = (sujet: string) => !/contr[ôo]le quotidien/i.test(sujet);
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
 * Notifications (appli + mail) sur les contrôles, pour le chef d'équipe, les
 * directeurs de parc et les managers principaux du parc :
 *  - { mode: "fait", controle_id } : contrôle quotidien ou hebdo validé
 *    (appelé par le trigger trg_notifier_controle_fait) ; contrôle mensuel
 *    entièrement validé (toutes les activités) : chef d'équipe seulement, hors MAR ;
 *  - { mode: "verifier" } : contrôle quotidien toujours pas fait 30 min
 *    après l'ouverture du parc (appelé toutes les 10 min par pg_cron) ;
 *    contrôle hebdo de la semaine (mardi → lundi) pas encore validé : rappel
 *    le jeudi (ou le jour d'ouverture suivant) puis « dernier jour » le
 *    dernier jour d'ouverture de la semaine, 1 h après l'ouverture.
 * Chaque message n'est envoyé qu'une fois (table notifications_controles_envoyees).
 */

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};

const DELAI_APRES_OUVERTURE_MIN = 30;
const DELAI_RAPPEL_HEBDO_MIN = 60;
/** Semaine du contrôle hebdo : du mardi (génération) au lundi */
const SEMAINE_HEBDO = ["mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche", "lundi"];
/** Premier rappel : le jeudi (3e jour), ou le jour d'ouverture suivant */
const INDEX_RAPPEL_HEBDO = 2;

/** AAAA-MM-JJ décalée de n jours */
const decaler = (date: string, n: number) => {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const jjmm = (date: string) => `${date.slice(8, 10)}/${date.slice(5, 7)}`;
const LIBELLES: Record<string, string> = { quotidien: "quotidien", hebdo: "hebdomadaire", mensuel: "mensuel" };

type Evenement = "fait" | "non_fait";

interface Parc {
  id: string;
  code: string;
  nom: string;
  horaires: Record<string, { ouverture?: string | null; fermeture?: string | null; ferme?: boolean } | undefined> | null;
  meta: { est_vacances?: boolean } | null;
}

const repondre = (corps: unknown, status = 200) =>
  new Response(JSON.stringify(corps), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

const echapper = (t: string) =>
  t.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Date (AAAA-MM-JJ), jour de la semaine et minutes depuis minuit, heure de Paris */
function maintenantParis(d = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("fr-FR", {
      timeZone: "Europe/Paris",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
      weekday: "long",
    })
      .formatToParts(d)
      .map((p) => [p.type, p.value]),
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    jour: String(parts.weekday).toLowerCase(),
    minutes: Number(parts.hour) * 60 + Number(parts.minute),
  };
}

const enMinutes = (h: string) => {
  const [hh, mm] = h.split(":").map(Number);
  return hh * 60 + (mm || 0);
};

const heureParis = (iso: string) =>
  new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));

/** Horaires du jour (même logique que src/lib/horaires.ts, vacances comprises) */
function horairesDuJour(parc: Parc, jour: string): { ouverture: string; fermeture: string | null } | null {
  const h = parc.horaires;
  if (!h) return null;
  const vacances = parc.meta?.est_vacances ? h["vacances"] : undefined;
  const plage = vacances ?? h[jour];
  if (!plage || plage.ferme || !plage.ouverture) return null;
  return { ouverture: plage.ouverture, fermeture: plage.fermeture ?? null };
}

function corpsMail(titre: string, texte: string, couleur: string, siteUrl: string): string {
  return `<!DOCTYPE html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background-color:#0a0e27;font-family:Arial,Helvetica,sans-serif;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#0a0e27;">
  <tr><td align="center" style="padding:32px 16px;">
    <table role="presentation" width="560" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;width:100%;">
      <tr><td align="center" style="padding:0 0 24px 0;">
        <span style="font-size:22px;font-weight:700;letter-spacing:4px;color:#ffffff;"><span style="color:#5DE5FF;">A</span>LBA <span style="color:#8b92b8;font-size:13px;font-weight:400;">by Nikito</span></span>
      </td></tr>
      <tr><td style="background-color:#131836;border-radius:16px;padding:28px;border-left:4px solid ${couleur};">
        <div style="font-size:18px;color:#ffffff;font-weight:600;padding-bottom:12px;">${echapper(titre)}</div>
        <div style="font-size:15px;color:#8b92b8;line-height:23px;padding-bottom:20px;">${echapper(texte)}</div>
        <a href="${siteUrl}/gmao/controles" style="display:inline-block;background:#5DE5FF;color:#0a0e27;padding:12px 24px;border-radius:10px;text-decoration:none;font-size:14px;font-weight:700;">Voir les contrôles</a>
      </td></tr>
      <tr><td style="padding:20px 0 0 0;text-align:center;font-size:11px;color:#8b92b8;">Message automatique ALBA, ne pas répondre.</td></tr>
    </table>
  </td></tr>
</table></body></html>`;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 200, headers: corsHeaders });

  const service = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const resendApiKey = Deno.env.get("RESEND_API_KEY") ?? "";
  const siteUrl = Deno.env.get("SITE_URL") || "https://nikito.tech";

  /** Chef d'équipe (tous les parcs), directeurs et managers principaux du parc */
  async function destinataires(parcId: string, chefSeulement = false) {
    const { data: liens } = await service
      .from("parcs_utilisateurs")
      .select("utilisateur_id, est_manager")
      .eq("parc_id", parcId);
    const duParc = new Map((liens ?? []).map((l: { utilisateur_id: string; est_manager: boolean | null }) => [l.utilisateur_id, !!l.est_manager]));
    const { data: users } = await service
      .from("utilisateurs")
      .select("id, prenom, email, roles!inner(code)")
      .eq("actif", true)
      .in("roles.code", ["chef_maintenance", "directeur_parc", "manager_parc"]);
    return (users ?? []).filter((u: { id: string; roles: unknown }) => {
      const role = (u.roles as { code: string }).code;
      if (role === "chef_maintenance") return true;
      if (chefSeulement) return false;
      if (role === "directeur_parc") return duParc.has(u.id);
      return duParc.get(u.id) === true;
    }) as { id: string; prenom: string; email: string | null }[];
  }

  async function envoyer(
    parc: { id: string; nom: string },
    type: string,
    date: string,
    evenement: Evenement,
    titre: string,
    texte: string,
    chefSeulement = false,
  ) {
    // Une seule fois par parc, type, date et événement
    const { error: dejaEnvoye } = await service
      .from("notifications_controles_envoyees")
      .insert({ parc_id: parc.id, type, date_controle: date, evenement });
    if (dejaEnvoye) return 0;

    const liste = await destinataires(parc.id, chefSeulement);
    const couleur = evenement === "fait" ? "#22C55E" : "#FF4D6D";
    for (const u of liste) {
      await service.rpc("notifier_push", { p_utilisateur_id: u.id, p_titre: titre, p_corps: texte, p_url: "/gmao/controles" });
      if (resendApiKey && u.email) {
        const r = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: { Authorization: `Bearer ${resendApiKey}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            from: "ALBA by Nikito <noreply@nikito.tech>",
            to: [u.email],
            subject: titre,
            html: corpsMail(titre, texte, couleur, siteUrl),
          }),
        });
        if (!r.ok) console.error("notifier-controles: Resend", r.status, await r.text());
      }
    }
    return liste.length;
  }

  try {
    const corps = await req.json().catch(() => ({}));

    if (corps.mode === "fait") {
      const { data: c } = await service
        .from("controles")
        .select("id, parc_id, type, date_planifiee, statut, est_formation, realise_par_nom, date_validation, parcs(id, nom, code)")
        .eq("id", String(corps.controle_id ?? ""))
        .maybeSingle();
      if (!c || c.statut !== "valide" || c.est_formation || !["quotidien", "hebdo", "mensuel"].includes(c.type)) {
        return repondre({ success: true, envoye: 0 });
      }
      const parc = c.parcs as unknown as { id: string; nom: string; code: string };
      if (c.type === "mensuel") {
        // Marseille : aucune notification
        if (parc.code === "MAR") return repondre({ success: true, envoye: 0 });
        const mois = new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric", timeZone: "UTC" }).format(
          new Date(`${c.date_planifiee}T12:00:00Z`),
        );
        const dernier = c.realise_par_nom ? ` La dernière activité a été validée par ${c.realise_par_nom}.` : "";
        const n = await envoyer(
          parc,
          "mensuel",
          c.date_planifiee,
          "fait",
          `✅ Contrôle mensuel terminé · ${parc.nom}`,
          `Toutes les activités du contrôle mensuel de ${mois} de ${parc.nom} sont validées.${dernier}`,
          true,
        );
        return repondre({ success: true, envoye: n });
      }
      const heure = c.date_validation ? ` à ${heureParis(c.date_validation)}` : "";
      const par = c.realise_par_nom ? ` par ${c.realise_par_nom}` : "";
      const n = await envoyer(
        parc,
        c.type,
        c.date_planifiee,
        "fait",
        `✅ Contrôle ${LIBELLES[c.type]} fait · ${parc.nom}`,
        `Le contrôle ${LIBELLES[c.type]} de ${parc.nom} a été validé${heure}${par}.`,
      );
      return repondre({ success: true, envoye: n });
    }

    if (corps.mode === "verifier") {
      const now = maintenantParis();
      const { data: parcs } = await service
        .from("parcs")
        .select("id, code, nom, horaires, meta")
        .eq("actif", true)
        .eq("en_production", true)
        .neq("code", "ECO");
      let alertes = 0;
      for (const parc of (parcs ?? []) as Parc[]) {
        const h = horairesDuJour(parc, now.jour);
        if (!h) continue;
        const limite = enMinutes(h.ouverture) + DELAI_APRES_OUVERTURE_MIN;
        // Fermeture après minuit (ex. 01:00) : le parc reste ouvert jusqu'à la fin de la journée
        const fermeApresMinuit = !!h.fermeture && enMinutes(h.fermeture) <= enMinutes(h.ouverture);
        const apresFermeture = !!h.fermeture && !fermeApresMinuit && now.minutes > enMinutes(h.fermeture);
        if (now.minutes < limite || apresFermeture) continue;
        const { count } = await service
          .from("controles")
          .select("id", { count: "exact", head: true })
          .eq("parc_id", parc.id)
          .eq("type", "quotidien")
          .eq("date_planifiee", now.date)
          // Contrôle déjà fait ou en train d'être fait : pas de rappel
          .in("statut", ["valide", "en_cours"])
          .eq("est_formation", false);
        if ((count ?? 0) > 0) continue;
        const n = await envoyer(
          parc,
          "quotidien",
          now.date,
          "non_fait",
          `⚠️ Contrôle quotidien pas fait · ${parc.nom}`,
          `Le contrôle quotidien de ${parc.nom} n'est toujours pas validé, ${DELAI_APRES_OUVERTURE_MIN} minutes après l'ouverture (${h.ouverture.slice(0, 5)}).`,
        );
        if (n) alertes++;
      }

      // Contrôle hebdo pas encore fait cette semaine (mardi → lundi)
      const indexJour = SEMAINE_HEBDO.indexOf(now.jour);
      if (indexJour >= 0) {
        const debutSemaine = decaler(now.date, -indexJour);
        const finSemaine = decaler(debutSemaine, 6);
        for (const parc of (parcs ?? []) as Parc[]) {
          const h = horairesDuJour(parc, now.jour);
          if (!h) continue;
          if (now.minutes < enMinutes(h.ouverture) + DELAI_RAPPEL_HEBDO_MIN) continue;
          const ouverts = SEMAINE_HEBDO.map((j, i) => (horairesDuJour(parc, j) ? i : -1)).filter((i) => i >= 0);
          const dernierOuvert = ouverts[ouverts.length - 1];
          const premierRappel = ouverts.find((i) => i >= INDEX_RAPPEL_HEBDO);
          const dernierJour = indexJour === dernierOuvert;
          if (!dernierJour && indexJour !== premierRappel) continue;
          const { count } = await service
            .from("controles")
            .select("id", { count: "exact", head: true })
            .eq("parc_id", parc.id)
            .eq("type", "hebdo")
            .eq("statut", "valide")
            .eq("est_formation", false)
            .or(`and(date_planifiee.gte.${debutSemaine},date_planifiee.lte.${finSemaine}),date_validation.gte.${decaler(debutSemaine, -1)}T22:00:00Z`);
          if ((count ?? 0) > 0) continue;
          const derniereDate = decaler(debutSemaine, dernierOuvert);
          const n = await envoyer(
            parc,
            "hebdo",
            now.date,
            "non_fait",
            dernierJour
              ? `⚠️ Dernier jour : contrôle hebdo pas fait · ${parc.nom}`
              : `📋 Contrôle hebdo pas encore fait · ${parc.nom}`,
            dernierJour
              ? `Le contrôle hebdomadaire de ${parc.nom} (semaine du mardi ${jjmm(debutSemaine)}) n'est toujours pas validé. Il doit être fait aujourd'hui, avant la fermeture.`
              : `Le contrôle hebdomadaire de ${parc.nom} (semaine du mardi ${jjmm(debutSemaine)}) n'est pas encore validé. Il reste jusqu'au ${SEMAINE_HEBDO[dernierOuvert]} ${jjmm(derniereDate)} pour le faire.`,
          );
          if (n) alertes++;
        }
      }
      return repondre({ success: true, alertes });
    }

    return repondre({ success: false, error: "mode inconnu" }, 400);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("notifier-controles:", message);
    return repondre({ success: false, error: message }, 500);
  }
});
