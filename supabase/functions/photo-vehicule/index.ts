// Dépôt des photos avant / après d'un emprunt de véhicule.
// Accessible sans compte avec le code secret du QR (voitures_parametres.qr_jeton),
// ou par un compte connecté (emprunteur ou gestionnaire des véhicules).
import { createClient } from "npm:@supabase/supabase-js@2.45.0";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const MAX_PHOTOS = 6;
const MAX_OCTETS = 8 * 1024 * 1024;
const DELAI_MS = 6 * 3600 * 1000;
const TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

function repondre(corps: unknown, status = 200) {
  return new Response(JSON.stringify(corps), { status, headers: { ...CORS, "Content-Type": "application/json" } });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return repondre({ error: "Méthode non autorisée" }, 405);

  const service = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return repondre({ error: "Requête invalide" }, 400);
  }
  const jeton = String(form.get("jeton") ?? "");
  const empruntId = String(form.get("emprunt_id") ?? "");
  const moment = String(form.get("moment") ?? "");
  const fichiers = form.getAll("photos").filter((f): f is File => f instanceof File);

  if (!/^[0-9a-f-]{36}$/i.test(empruntId) || !["avant", "apres"].includes(moment)) {
    return repondre({ error: "Requête invalide" }, 400);
  }
  if (fichiers.length === 0) return repondre({ error: "Aucune photo" }, 400);

  const { data: emp } = await service
    .from("voitures_emprunts")
    .select("id, utilisateur_id, cree_le, rendu_le")
    .eq("id", empruntId)
    .maybeSingle();
  if (!emp) return repondre({ error: "Emprunt introuvable" }, 404);

  // Droit : code du QR valide, sinon compte connecté autorisé
  let autorise = false;
  if (jeton.length >= 16) {
    const { data: p } = await service.from("voitures_parametres").select("qr_jeton").eq("id", true).maybeSingle();
    autorise = !!p && p.qr_jeton === jeton;
  }
  if (!autorise) {
    const auth = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "") ?? "";
    const { data: u } = await service.auth.getUser(auth);
    if (u?.user) {
      const { data: moi } = await service
        .from("utilisateurs")
        .select("id, acces_vehicules")
        .eq("auth_user_id", u.user.id)
        .eq("actif", true)
        .maybeSingle();
      autorise = !!moi && (moi.acces_vehicules === true || moi.id === emp.utilisateur_id);
    }
  }
  if (!autorise) return repondre({ error: "Lien invalide : scanne le QR code collé dans le véhicule" }, 403);

  // Fenêtre : photos « avant » juste après la prise, « après » juste après le retour
  const maintenant = Date.now();
  if (moment === "avant" && (emp.rendu_le || maintenant - new Date(emp.cree_le).getTime() > DELAI_MS)) {
    return repondre({ error: "Les photos de départ ne peuvent plus être ajoutées" }, 409);
  }
  if (moment === "apres" && (!emp.rendu_le || maintenant - new Date(emp.rendu_le).getTime() > DELAI_MS)) {
    return repondre({ error: "Les photos de retour ne peuvent plus être ajoutées" }, 409);
  }

  const { count } = await service
    .from("voitures_photos")
    .select("id", { count: "exact", head: true })
    .eq("emprunt_id", empruntId)
    .eq("moment", moment);
  const place = MAX_PHOTOS - (count ?? 0);
  if (place <= 0) return repondre({ error: `${MAX_PHOTOS} photos maximum` }, 409);

  let enregistrees = 0;
  for (const [i, f] of fichiers.slice(0, place).entries()) {
    if (!TYPES.has(f.type) || f.size > MAX_OCTETS) continue;
    const ext = f.type === "image/png" ? "png" : f.type === "image/webp" ? "webp" : "jpg";
    const chemin = `${empruntId}/${moment}/${maintenant}_${i}.${ext}`;
    const { error: e1 } = await service.storage.from("alba-vehicules").upload(chemin, f, { contentType: f.type });
    if (e1) continue;
    const { error: e2 } = await service.from("voitures_photos").insert({ emprunt_id: empruntId, moment, chemin });
    if (e2) {
      await service.storage.from("alba-vehicules").remove([chemin]);
      continue;
    }
    enregistrees++;
  }
  if (enregistrees === 0) return repondre({ error: "Aucune photo n'a pu être enregistrée" }, 500);
  return repondre({ enregistrees });
});
