import { createClient } from "npm:@supabase/supabase-js@2.45.0";

/**
 * Connexion d'un compte ALBA à sa boîte Outlook (Microsoft 365), pour envoyer
 * les tickets par mail depuis sa vraie adresse.
 *
 *  - POST { action: "url" }         (connecté) → lien de connexion Microsoft
 *  - POST { action: "deconnecter" } (connecté) → oublie la connexion
 *  - GET  ?code=…&state=…           retour de Microsoft : échange le code,
 *    enregistre le jeton de renouvellement puis renvoie vers le profil.
 *
 * Réglages (secrets des fonctions) : MS_CLIENT_ID, MS_CLIENT_SECRET et
 * MS_TENANT_ID (annuaire Microsoft de Nikito). Sans eux : { configure: false }.
 * Adresse de retour à déclarer côté Microsoft :
 *   https://<projet>.supabase.co/functions/v1/outlook-connexion
 */

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};
const repondre = (corps: unknown, status = 200) =>
  new Response(JSON.stringify(corps), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

const SCOPES = "offline_access openid email User.Read Mail.Send";
const SITE = Deno.env.get("SITE_URL") || "https://nikito.tech";
const RETOUR_PROFIL = `${SITE}/gmao/profil`;
const DUREE_STATE_MS = 15 * 60 * 1000;

const msClient = Deno.env.get("MS_CLIENT_ID") ?? "";
const msSecret = Deno.env.get("MS_CLIENT_SECRET") ?? "";
const msTenant = Deno.env.get("MS_TENANT_ID") || "organizations";
const redirectUri = `${Deno.env.get("SUPABASE_URL")}/functions/v1/outlook-connexion`;

const b64url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const deB64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

async function signer(texte: string): Promise<string> {
  const cle = await crypto.subtle.importKey("raw", new TextEncoder().encode(msSecret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(new Uint8Array(await crypto.subtle.sign("HMAC", cle, new TextEncoder().encode(texte))));
}

/** state = données (utilisateur, expiration) + signature : rien de modifiable par le navigateur */
async function creerState(utilisateurId: string): Promise<string> {
  const donnees = b64url(new TextEncoder().encode(JSON.stringify({ u: utilisateurId, exp: Date.now() + DUREE_STATE_MS, n: crypto.randomUUID() })));
  return `${donnees}.${await signer(donnees)}`;
}
async function lireState(state: string): Promise<string | null> {
  const [donnees, sig] = state.split(".");
  if (!donnees || !sig || (await signer(donnees)) !== sig) return null;
  try {
    const { u, exp } = JSON.parse(new TextDecoder().decode(deB64url(donnees)));
    return typeof u === "string" && Date.now() < exp ? u : null;
  } catch {
    return null;
  }
}

const versProfil = (etat: string) => new Response(null, { status: 302, headers: { Location: `${RETOUR_PROFIL}?outlook=${etat}` } });

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 200, headers: corsHeaders });
  const service = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const configure = !!(msClient && msSecret);

  // Retour de Microsoft après connexion
  if (req.method === "GET") {
    const url = new URL(req.url);
    if (!configure) return versProfil("non_configure");
    if (url.searchParams.get("error")) return versProfil("refuse");
    const code = url.searchParams.get("code") ?? "";
    const utilisateurId = await lireState(url.searchParams.get("state") ?? "");
    if (!code || !utilisateurId) return versProfil("erreur");
    const jeton = await fetch(`https://login.microsoftonline.com/${msTenant}/oauth2/v2.0/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: msClient,
        client_secret: msSecret,
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri,
        scope: SCOPES,
      }),
    });
    const t = await jeton.json().catch(() => ({}));
    if (!jeton.ok || !t.refresh_token || !t.access_token) {
      console.error("outlook-connexion: échange du code", jeton.status, t.error, t.error_description);
      return versProfil("erreur");
    }
    const me = await fetch("https://graph.microsoft.com/v1.0/me?$select=mail,userPrincipalName", {
      headers: { Authorization: `Bearer ${t.access_token}` },
    }).then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
    const { error } = await service.from("outlook_connexions").upsert({
      utilisateur_id: utilisateurId,
      email: me.mail || me.userPrincipalName || null,
      refresh_token: t.refresh_token,
      connecte_le: new Date().toISOString(),
      maj_le: new Date().toISOString(),
    });
    if (error) {
      console.error("outlook-connexion: enregistrement", error.message);
      return versProfil("erreur");
    }
    return versProfil("ok");
  }

  // Actions de l'utilisateur connecté
  const jeton = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: auth } = await service.auth.getUser(jeton);
  if (!auth?.user) return repondre({ success: false, error: "Connecte-toi d'abord" }, 401);
  const { data: moi } = await service.from("utilisateurs").select("id, actif").eq("auth_user_id", auth.user.id).maybeSingle();
  if (!moi?.actif) return repondre({ success: false, error: "Compte introuvable ou désactivé" }, 403);

  const corps = await req.json().catch(() => ({}));
  if (corps.action === "url") {
    if (!configure) return repondre({ success: false, configure: false, error: "La connexion Outlook n'est pas encore activée par l'informatique." });
    const params = new URLSearchParams({
      client_id: msClient,
      response_type: "code",
      redirect_uri: redirectUri,
      response_mode: "query",
      scope: SCOPES,
      state: await creerState(moi.id),
      prompt: "select_account",
    });
    return repondre({ success: true, configure: true, url: `https://login.microsoftonline.com/${msTenant}/oauth2/v2.0/authorize?${params}` });
  }
  if (corps.action === "deconnecter") {
    await service.from("outlook_connexions").delete().eq("utilisateur_id", moi.id);
    return repondre({ success: true });
  }
  return repondre({ success: false, error: "action inconnue" }, 400);
});
