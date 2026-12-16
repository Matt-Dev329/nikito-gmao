import { createClient } from "npm:@supabase/supabase-js@2.45.0";
import { PDFDocument, StandardFonts, rgb } from "npm:pdf-lib@1.17.1";

/**
 * Dossier assurance d'un blessé : assemble un PDF unique
 *   feuille d'accident + décharge Roller (si réf) + certifications de l'activité
 * et l'envoie par mail à Hugo (destinataire interne, jamais l'assureur en v1).
 *
 * Entrée POST { id: uuid, dryRun?: boolean }.
 *  - dryRun = true : assemble le PDF et renvoie des méta (pages, taille), sans
 *    envoi ni écriture. Sert aux tests.
 *  - sinon : envoie à Hugo (Resend) avec le PDF en pièce jointe, puis note
 *    dossier_envoye_le / dossier_envoye_par_id.
 */

const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const JSONH = { "Content-Type": "application/json" };
const repondre = (c: unknown, s = 200) => new Response(JSON.stringify(c), { status: s, headers: { ...JSONH, ...CORS } });

const VENUE: Record<string, string> = { ALF: "ALF", FRA: "FRA", SGB: "SGB", DOM: "ROSNY" };
// Envoi du dossier (données de santé) réservé aux directeurs ; admin_it conservé pour l'administration technique.
const ROLES_OK = ["direction", "directeur_parc", "admin_it"];
// « En attendant » (validation par Matthieu) : destinataire = Matthieu. Repasser à hugo@nikito.com ensuite.
const DEST = (Deno.env.get("DOSSIER_BLESSE_DEST") || "matthieu@nikito.com").split(",").map((s) => s.trim()).filter(Boolean);

const fdate = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "long", timeStyle: "short" }) : "—";
const fday = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("fr-FR") : "—");
const on = (b: boolean | null) => (b === null || b === undefined ? "—" : b ? "Oui" : "Non");

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return repondre({ success: false }, 405);
  try {
    const body = await req.json().catch(() => ({}));
    const id = typeof body.id === "string" ? body.id : null;
    const dryRun = body.dryRun === true;
    if (!id) return repondre({ success: false, error: "id manquant" }, 400);

    const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
    const service = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

    // ── Contrôle d'accès (sauf dry-run) : directeurs uniquement (cf ROLES_OK) ─
    let envoyeurId: string | null = null;
    if (!dryRun) {
      const auth = req.headers.get("Authorization") || "";
      const authClient = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_ANON_KEY")!, {
        global: { headers: { Authorization: auth } },
      });
      const { data: u } = await authClient.auth.getUser();
      if (!u?.user) return repondre({ success: false, error: "Non authentifié" }, 401);
      const { data: moi } = await service
        .from("utilisateurs")
        .select("id, roles(code)")
        .eq("auth_user_id", u.user.id)
        .maybeSingle();
      const role = (moi?.roles as { code?: string } | null)?.code;
      if (!moi || !role || !ROLES_OK.includes(role)) return repondre({ success: false, error: "Accès refusé" }, 403);
      envoyeurId = moi.id;
    }

    // ── Déclaration ────────────────────────────────────────────────────────
    const { data: d, error: errD } = await service
      .from("declarations_blesses")
      .select("*, parcs(nom, code)")
      .eq("id", id)
      .is("supprime_le", null)
      .maybeSingle();
    if (errD) throw errD;
    if (!d) return repondre({ success: false, error: "Déclaration introuvable" }, 404);
    const parcNom = (d.parcs as { nom?: string } | null)?.nom ?? "";
    const parcCode = (d.parcs as { code?: string } | null)?.code ?? "";

    // ── PDF ────────────────────────────────────────────────────────────────
    const pdf = await PDFDocument.create();
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
    const A4: [number, number] = [595.28, 841.89];
    const M = 48;
    let page = pdf.addPage(A4);
    let y = A4[1] - M;
    const notes: string[] = [];

    const wrap = (t: string, f = font, size = 11, maxW = A4[0] - 2 * M) => {
      const out: string[] = [];
      for (const raw of String(t ?? "").split("\n")) {
        let line = "";
        for (const w of raw.split(" ")) {
          const test = line ? line + " " + w : w;
          if (f.widthOfTextAtSize(test, size) > maxW && line) { out.push(line); line = w; } else line = test;
        }
        out.push(line);
      }
      return out;
    };
    const space = (h: number) => { if (y - h < M) { page = pdf.addPage(A4); y = A4[1] - M; } };
    const text = (t: string, { f = font, size = 11, color = rgb(0.1, 0.1, 0.15), gap = 4 } = {}) => {
      for (const line of wrap(t, f, size)) { space(size + gap); page.drawText(line, { x: M, y: y - size, size, font: f, color }); y -= size + gap; }
    };
    const h1 = (t: string) => { space(26); page.drawText(t, { x: M, y: y - 18, size: 18, font: bold, color: rgb(0.04, 0.04, 0.18) }); y -= 30; };
    const h2 = (t: string) => { space(20); page.drawText(t, { x: M, y: y - 13, size: 13, font: bold, color: rgb(0.15, 0.55, 0.6) }); y -= 22; };
    const row = (k: string, v: string) => {
      space(16);
      page.drawText(k, { x: M, y: y - 11, size: 10, font: bold, color: rgb(0.4, 0.4, 0.45) });
      for (const line of wrap(v, font, 11, A4[0] - M - 210)) { page.drawText(line, { x: M + 165, y: y - 11, size: 11, font }); y -= 15; }
      y -= 3;
    };

    // Feuille d'accident
    h1("Dossier accident — " + (d.numero ?? ""));
    text(`${parcNom} · ${d.activite ?? ""} · déclaré le ${fdate(d.declare_le)}`, { color: rgb(0.45, 0.45, 0.5) });
    y -= 6;
    h2("Victime");
    row("Nom", `${d.victime_prenom ?? ""} ${d.victime_nom ?? ""}${d.est_mineur ? " (mineur)" : ""}`);
    row("Né(e) le", fday(d.victime_date_naissance));
    row("Adresse", [d.victime_adresse, d.victime_cp_ville].filter(Boolean).join(", ") || "—");
    row("Téléphone", d.contact_telephone ?? "—");
    h2("Accident");
    row("Date et heure", fdate(d.survenu_le));
    row("Lieu / emplacement", [d.lieu, d.emplacement].filter(Boolean).join(" · ") || "—");
    row("Activité", d.activite ?? "—");
    row("Circonstances", d.circonstances ?? "—");
    row("Nature des blessures", [d.blessure, d.natures].filter(Boolean).join(" · ") || "—");
    row("Parties du corps", d.parties_corps ?? "—");
    row("Gravité / niveau", `${d.gravite ?? "—"} · niveau ${d.niveau ?? "?"}`);
    h2("Prise en charge");
    row("Soins", d.soins ?? "—");
    row("Secouristes", d.secouristes ? `Oui${d.secouristes_heure ? ` (à ${String(d.secouristes_heure).slice(0, 5)})` : ""}` : on(d.secouristes));
    row("Évacuation hôpital", on(d.evacuation_hopital));
    row("Peut se déplacer", on(d.peut_se_deplacer));
    row("Activité arrêtée", on(d.activite_arretee));
    h2("Installation (demandé par l'assureur)");
    row("Défectuosité constatée", on(d.piste_defectuosite));
    row("État / barrière de protection", d.piste_detail ?? "—");
    h2("Témoins, déclarant, suivi");
    row("Témoins", d.temoins ?? "—");
    row("Staff référent", d.staff_referent ?? "—");
    row("Manager informé", d.manager_informe ? `Oui · ${d.manager_prenom ?? ""}` : on(d.manager_informe));
    row("Déclaré par", `${d.declare_par_nom ?? "—"}${d.declare_par_role ? ` (${d.declare_par_role})` : ""}`);
    row("Référence sinistre", d.ref_sinistre ?? "— (à compléter quand connue)");

    // ── Décharge Roller ──────────────────────────────────────────────────
    h2("Décharge Roller");
    if (d.roller_ref) {
      try {
        const venue = VENUE[parcCode] ?? parcCode;
        const cid = Deno.env.get(`ROLLER_${venue}_CLIENT_ID`);
        const csec = Deno.env.get(`ROLLER_${venue}_CLIENT_SECRET`);
        const apiUrl = Deno.env.get("ROLLER_API_URL") || "https://api.roller.app";
        if (!cid || !csec) throw new Error(`secrets Roller ${venue} absents`);
        const tr = await fetch(`${apiUrl}/token`, { method: "POST", headers: JSONH, body: JSON.stringify({ client_id: cid, client_secret: csec }) });
        if (!tr.ok) throw new Error(`auth Roller ${tr.status}`);
        const token = (await tr.json()).access_token;
        const H = { Authorization: `Bearer ${token}` };
        const br = await fetch(`${apiUrl}/bookings/${encodeURIComponent(d.roller_ref)}`, { headers: H });
        if (!br.ok) throw new Error(`booking ${br.status}`);
        const bk = await br.json();
        row("Réservation", `${bk.bookingReference ?? d.roller_ref} · ${bk.name ?? ""} · ${bk.status ?? ""}`);
        const wids = new Set<number>();
        for (const it of bk.items ?? []) for (const t of it.tickets ?? []) if (t.signedWaiverId) wids.add(Number(t.signedWaiverId));
        // fenêtre autour de la visite pour retrouver les décharges signées
        const base = d.survenu_le ? new Date(d.survenu_le) : new Date(bk.createdDate ?? Date.now());
        const dd = (o: number) => new Date(base.getTime() + o * 86400000).toISOString().slice(0, 10);
        const signed: Record<string, unknown>[] = [];
        for (let off = -7; off <= 2 && wids.size; off++) {
          const wr = await fetch(`${apiUrl}/data/signedwaivers?startDate=${dd(off)}T00:00:00Z&endDate=${dd(off)}T23:59:59Z&pageSize=500`, { headers: H });
          if (!wr.ok) continue;
          const wd = await wr.json();
          for (const it of wd.items ?? []) if (wids.has(Number(it.signedWaiverId))) signed.push(it);
        }
        if (signed.length) {
          for (const s of signed) {
            row("Signataire", `${s.firstName ?? ""} ${s.lastName ?? ""}${s.isForMinor ? " (mineur)" : ""}`);
            row("  Né(e) le / signé le", `${fday(s.dateOfBirth as string)} · ${fday(s.createdDate as string)}`);
            row("  Décharge valide", `${s.isValid ? "Oui" : "Non"}${s.expiryDate ? ` (exp. ${fday(s.expiryDate as string)})` : ""} · n° ${s.signedWaiverId}`);
          }
        } else {
          row("Décharges signées", `${wids.size} liée(s) à la réservation (n° ${[...wids].join(", ") || "—"}) — non retrouvées sur la fenêtre de dates`);
          notes.push("Décharge Roller : waivers liés au booking mais non retrouvés par date — à vérifier dans Roller.");
        }
      } catch (e) {
        row("Décharge", `non récupérée automatiquement (${e instanceof Error ? e.message : String(e)})`);
        notes.push("Décharge Roller non récupérée : à joindre manuellement.");
      }
    } else if (d.roller_decharge) {
      const w = d.roller_decharge as Record<string, unknown>;
      row("Décharge (rapprochée)", `${w.firstName ?? ""} ${w.lastName ?? ""}${w.isForMinor ? " (mineur)" : ""} · n° ${w.signedWaiverId ?? "—"}`);
      row("  Né(e) le / signé le", `${fday(w.dateOfBirth as string)} · ${fday(w.createdDate as string)}`);
      row("  Rapprochement", `${w.matched_on ?? ""} · confiance ${w.confiance ?? "?"}`);
      if (w.confiance !== "fort") notes.push(`Décharge Roller rapprochée automatiquement (confiance ${w.confiance}) — à confirmer dans le tableau de bord Roller.`);
    } else {
      row("Décharge", "aucune référence Roller saisie — à joindre manuellement");
      notes.push("Pas de réf Roller sur la déclaration : décharge à joindre manuellement.");
    }

    // ── Certifications de l'activité ─────────────────────────────────────
    h2("Justificatifs de conformité joints");
    const { data: certs } = await service.rpc("certifs_applicables", { p_parc_id: d.parc_id, p_activite: d.activite });
    const liste = (certs ?? []) as Record<string, unknown>[];
    if (!liste.length) {
      text("Aucune certification trouvée pour cette activité dans ALBA (à charger / à joindre manuellement).", { color: rgb(0.6, 0.3, 0.1) });
      notes.push("Aucune certification en base pour l'activité : à charger.");
    }
    const aFusionner: { titre: string; bytes: Uint8Array }[] = [];
    for (const c of liste) {
      row(String(c.organisme ?? c.source ?? "Certif"), `${c.titre ?? ""}${c.echeance ? ` · échéance ${fday(c.echeance as string)}` : ""}`);
      try {
        let bytes: Uint8Array | null = null;
        if (c.est_storage && c.document) {
          const dl = await service.storage.from("alba-techniques").download(String(c.document));
          if (dl.data) bytes = new Uint8Array(await dl.data.arrayBuffer());
        } else if (c.document) {
          const r = await fetch(String(c.document));
          if (r.ok) bytes = new Uint8Array(await r.arrayBuffer());
        }
        if (bytes) aFusionner.push({ titre: String(c.titre ?? ""), bytes });
      } catch (e) {
        notes.push(`Certif « ${c.titre} » non jointe : ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    if (notes.length) { h2("Remarques"); for (const n of notes) text("• " + n, { color: rgb(0.6, 0.3, 0.1), size: 10 }); }

    // Fusion des PDF de certifs
    let fusionnes = 0;
    for (const f of aFusionner) {
      try {
        const ext = await PDFDocument.load(f.bytes, { ignoreEncryption: true });
        const cover = pdf.addPage(A4); cover.drawText("Pièce jointe : " + f.titre, { x: M, y: A4[1] - M - 14, size: 13, font: bold });
        const pages = await pdf.copyPages(ext, ext.getPageIndices());
        for (const p of pages) pdf.addPage(p);
        fusionnes++;
      } catch (e) {
        notes.push(`Fusion « ${f.titre} » impossible (${e instanceof Error ? e.message : String(e)})`);
      }
    }

    const bytes = await pdf.save();
    // encodage base64 par blocs (évite le dépassement d'arguments)
    let bin = ""; const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
    const base64 = btoa(bin);

    const meta = {
      numero: d.numero, parc: parcNom, activite: d.activite,
      pages: pdf.getPageCount(), taille_ko: Math.round(bytes.length / 1024),
      certifs_trouvees: liste.length, certifs_fusionnees: fusionnes, notes,
    };
    if (dryRun) return repondre({ success: true, dryRun: true, ...meta, base64_len: base64.length });

    // ── Envoi à Hugo ─────────────────────────────────────────────────────
    const cle = Deno.env.get("RESEND_API_KEY");
    if (!cle) return repondre({ success: false, error: "RESEND_API_KEY manquante" }, 500);
    const sujet = `Dossier blessé · ${parcNom} · ${d.activite ?? ""} · ${d.numero}${d.ref_sinistre ? ` · réf ${d.ref_sinistre}` : ""}`;
    const html = `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"></head>
<body style="margin:0;padding:24px;background:#fff;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.55;color:#1a1a2e;">
<p><strong>Dossier accident à transmettre à l'assureur</strong> — ${parcNom} · ${d.activite ?? ""} · ${d.numero}.</p>
<p>Le PDF ci-joint regroupe : la feuille d'accident (déclaration, témoins, état de l'installation / barrière de protection), la décharge Roller et les justificatifs de conformité de l'activité.</p>
<p>Victime : ${d.victime_prenom ?? ""} ${d.victime_nom ?? ""} · accident du ${fdate(d.survenu_le)}.${d.ref_sinistre ? ` Réf sinistre : ${d.ref_sinistre}.` : " (Référence sinistre à compléter.)"}</p>
${notes.length ? `<p style="color:#9a4a10;">À vérifier : ${notes.map((n) => n).join(" ")}</p>` : ""}
<p style="font-size:12px;color:#888;margin-top:20px;">Données personnelles et de santé — à ne pas rediffuser.</p>
</body></html>`;
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${cle}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: "ALBA by Nikito <noreply@nikito.tech>",
        to: DEST,
        subject: sujet,
        html,
        attachments: [{ filename: `Dossier-${d.numero}.pdf`, content: base64 }],
      }),
    });
    if (!r.ok) {
      console.error("dossier-blesse: Resend", r.status, await r.text());
      return repondre({ success: false, error: `Envoi impossible (${r.status})` }, 502);
    }
    await service.from("declarations_blesses").update({ dossier_envoye_le: new Date().toISOString(), dossier_envoye_par_id: envoyeurId }).eq("id", id);
    return repondre({ success: true, destinataires: DEST, ...meta });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("dossier-blesse:", message);
    return repondre({ success: false, error: message }, 500);
  }
});
