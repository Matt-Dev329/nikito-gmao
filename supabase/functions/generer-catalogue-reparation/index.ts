import Anthropic from "npm:@anthropic-ai/sdk@0.135.0";
import { createClient } from "npm:@supabase/supabase-js@2.45.0";

/**
 * Catalogue de réparation (Ryad uniquement, hors arcade) : l'IA écrit / met à
 * jour les fiches d'un type d'équipement à partir des tickets résolus et des
 * bons d'intervention (donnees_catalogue_reparation). Une fiche nouvelle ou
 * modifiée repasse « à valider ».
 * - POST { mode: "lot" } : pg_cron (chaque semaine) → le type d'équipement qui
 *   a de nouveaux cas (un par appel).
 * - POST { mode: "categorie", categorie_id } : bouton de Ryad (jeton contrôlé).
 * - POST { mode: "arcade" } : pg_cron (chaque nuit) → fiches des bornes arcade
 *   s'il y a de nouveaux cas (affichées dans « Analyse arcade »).
 */

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};
const repondre = (corps: unknown, status = 200) =>
  new Response(JSON.stringify(corps), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

const MODELE = "claude-opus-5-5";

const CONSIGNES = `Tu es le responsable technique de la maintenance des parcs de loisirs Nikito (laser game, bowling, Prison Island, karting, trampoline, mini-golf, bornes arcade, sanitaires…).
Tu rédiges le CATALOGUE DE RÉPARATION d'un type d'équipement : des fiches pour un technicien sur le terrain, à partir des réparations réellement faites (tickets résolus, bons d'intervention) et du catalogue de pièces de l'activité.
LA FICHE DOIT ÊTRE SIMPLE ET CLAIRE : lisible en 30 secondes sur un téléphone.
- Une fiche par PROBLÈME distinct, vu par le technicien (ex. « Pistolet ne s'allume pas », « Boule bloquée dans le retour »). Regroupe les cas qui décrivent la même chose avec d'autres mots. Pas de fiche pour un cas vide ou sans action utile.
- titre : 3 à 7 mots, le symptôme tel qu'on le signale.
- probleme : une seule phrase courte.
- a_verifier : 2 à 4 points, les causes de la plus fréquente à la plus rare, quelques mots chacun.
- etapes : 3 à 6 étapes maximum, une action par étape, à l'impératif, phrase courte (10 mots environ), de la plus simple à la plus lourde.
- pieces : seulement les pièces vraiment utilisées dans les cas. Si une pièce correspond à une pièce du « catalogue_pieces », reprends EXACTEMENT son nom, sa référence et son produit_id ; sinon produit_id et reference à null. Pas de pièce inventée.
- attention : 0 à 2 pièges vus dans les cas (fausse piste, erreur fréquente), phrase courte.
- N'invente aucune procédure, référence ou pièce absente des données. Mots simples, pas de jargon inutile, pas de politesse.
- temps_moyen_min : moyenne des minutes connues, null si inconnu.
- tickets : numéros (BT-… ou BI-…) des cas utilisés.
- confiance : « faible » (1 ou 2 cas), « moyenne » (3 à 5), « elevee » (6 et plus, cohérents).
- Fiches existantes : reprends leur « cle » dans cle_existante quand c'est le même problème, réécris-les au format simple. Respecte toujours la « note_de_ryad » (correction du chef d'équipe, prioritaire). Ne renvoie pas une fiche « refuse » sauf si la note demande une correction.`;

/** Arcade : toutes les bornes sont dans un seul type d'équipement */
const CONSIGNE_ARCADE = (activite: string | null) =>
  (activite ?? "").trim().toLowerCase() === "arcade"
    ? "Ce type regroupe toutes les bornes arcade (machines différentes). Fais une fiche par problème ; si un problème est propre à une machine, mets son nom dans le titre (ex. « Lucky pong : balles qui ne remontent pas »). Pense aux causes vues dans les cas : lecteur de carte SACOA, balles ou palets en trop / manquants / mauvais modèle, objets coincés, capteurs détachés, écran ou PC.\n"
    : "";

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["fiches"],
  properties: {
    fiches: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["cle_existante", "titre", "probleme", "a_verifier", "etapes", "pieces", "attention", "temps_moyen_min", "tickets", "confiance"],
        properties: {
          cle_existante: { type: ["string", "null"] },
          titre: { type: "string" },
          probleme: { type: "string" },
          a_verifier: { type: "array", items: { type: "string" } },
          etapes: { type: "array", items: { type: "string" } },
          pieces: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["nom", "reference", "produit_id"],
              properties: {
                nom: { type: "string" },
                reference: { type: ["string", "null"] },
                produit_id: { type: ["string", "null"] },
              },
            },
          },
          attention: { type: "array", items: { type: "string" } },
          temps_moyen_min: { type: ["integer", "null"] },
          tickets: { type: "array", items: { type: "string" } },
          confiance: { type: "string", enum: ["faible", "moyenne", "elevee"] },
        },
      },
    },
  },
};

interface PieceFiche {
  nom: string;
  reference: string | null;
  produit_id: string | null;
  photo_url?: string | null;
}

interface Fiche {
  cle_existante: string | null;
  titre: string;
  probleme: string;
  a_verifier: string[];
  etapes: string[];
  pieces: PieceFiche[];
  attention: string[];
  temps_moyen_min: number | null;
  tickets: string[];
  confiance: "faible" | "moyenne" | "elevee";
}

const normaliser = (t: string) =>
  t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);

// deno-lint-ignore no-explicit-any
async function traiterCategorie(service: any, categorieId: string): Promise<{ categorie: string; fiches: number; modifiees: number }> {
  const { data: donnees, error } = await service.rpc("donnees_catalogue_reparation", { p_categorie: categorieId });
  if (error) throw error;
  if (!donnees) return { categorie: "?", fiches: 0, modifiees: 0 };
  const d = donnees as { categorie: string; activite: string | null; tickets: { le: string | null }[]; fiches_existantes: { cle: string }[] };

  const apiKey = Deno.env.get("ANTHROPIC_API_KEY");
  if (!apiKey) throw new Error("Clé ANTHROPIC_API_KEY non configurée");
  const client = new Anthropic({ apiKey });
  const reponse = await client.beta.messages.create({
    model: MODELE,
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "medium", format: { type: "json_schema", schema: SCHEMA } },
    system: CONSIGNES,
    messages: [{
      role: "user",
      content: `Type d'équipement : ${d.categorie} (activité ${d.activite ?? "?"}).\n${CONSIGNE_ARCADE(d.activite)}Données :\n<donnees>\n${JSON.stringify(donnees)}\n</donnees>\nÉcris ou mets à jour les fiches du catalogue pour ce type d'équipement.`,
    }],
  });
  if (reponse.stop_reason === "refusal") throw new Error("Rédaction refusée");
  const bloc = reponse.content.find((b) => b.type === "text");
  if (!bloc || bloc.type !== "text") throw new Error("Réponse vide");
  const fiches = (JSON.parse(bloc.text) as { fiches: Fiche[] }).fiches ?? [];

  // Pièces du catalogue : photo et référence officielles (seulement les produits de cette activité)
  const catalogue = new Map(
    ((donnees as { catalogue_pieces?: { produit_id: string; reference: string | null; nom: string }[] }).catalogue_pieces ?? [])
      .map((p) => [p.produit_id, p]),
  );
  const ids = [...new Set(fiches.flatMap((f) => f.pieces.map((p) => p.produit_id)).filter((x): x is string => !!x && catalogue.has(x)))];
  const { data: produits } = ids.length
    ? await service.from("commande_produits").select("id, photo_url").in("id", ids)
    : { data: [] };
  const photos = new Map(((produits ?? []) as { id: string; photo_url: string | null }[]).map((p) => [p.id, p.photo_url]));
  for (const f of fiches) {
    f.a_verifier = f.a_verifier.slice(0, 4);
    f.etapes = f.etapes.slice(0, 6);
    f.attention = f.attention.slice(0, 2);
    f.pieces = f.pieces.map((p) => {
      const ref = p.produit_id ? catalogue.get(p.produit_id) : undefined;
      return ref
        ? { nom: ref.nom, reference: ref.reference, produit_id: p.produit_id, photo_url: photos.get(p.produit_id!) ?? null }
        : { nom: p.nom, reference: null, produit_id: null, photo_url: null };
    });
  }

  const { data: existantes } = await service.from("fiches_reparation").select("id, cle, titre, probleme, causes, etapes, pieces, pieges, statut").eq("categorie_id", categorieId);
  const parCle = new Map(((existantes ?? []) as Record<string, unknown>[]).map((f) => [f.cle as string, f]));
  let modifiees = 0;
  for (const f of fiches) {
    const cle = f.cle_existante && parCle.has(f.cle_existante) ? f.cle_existante : `${categorieId.slice(0, 8)}-${normaliser(f.titre)}`;
    const avant = parCle.get(cle);
    const contenu = { titre: f.titre, probleme: f.probleme, causes: f.a_verifier, etapes: f.etapes, pieces: f.pieces, pieges: f.attention };
    const change = !avant || JSON.stringify(contenu) !== JSON.stringify({
      titre: avant.titre, probleme: avant.probleme, causes: avant.causes, etapes: avant.etapes, pieces: avant.pieces, pieges: avant.pieges,
    });
    const ligne = {
      cle, categorie_id: categorieId, activite: d.activite, ...contenu,
      temps_moyen_min: f.temps_moyen_min, nb_cas: f.tickets.length, tickets: f.tickets, confiance: f.confiance,
      maj_le: new Date().toISOString(),
      ...(change ? { statut: "a_valider", valide_le: null } : {}),
    };
    const { error: e2 } = await service.from("fiches_reparation").upsert(ligne, { onConflict: "cle" });
    if (e2) throw e2;
    if (change) modifiees++;
  }
  const dernier = d.tickets.map((t) => t.le).filter(Boolean).sort().pop() ?? null;
  await service.from("catalogue_reparation_suivi").upsert(
    { categorie_id: categorieId, traite_le: new Date().toISOString(), dernier_cas_le: dernier },
    { onConflict: "categorie_id" },
  );
  return { categorie: d.categorie, fiches: fiches.length, modifiees };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 200, headers: corsHeaders });
  try {
    const corps = await req.json().catch(() => ({}));
    const url = Deno.env.get("SUPABASE_URL")!;
    const service = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

    if (corps.mode === "categorie") {
      // Bouton de Ryad : un type d'équipement précis, même sans nouveau cas
      const jeton = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
      const db = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: `Bearer ${jeton}` } } });
      const { data: autorise } = await db.rpc("acces_tableau_de_bord");
      if (autorise !== true) return repondre({ success: false, error: "Accès refusé" }, 403);
      if (typeof corps.categorie_id !== "string") return repondre({ success: false, error: "categorie_id requis" }, 400);
      return repondre({ success: true, ...(await traiterCategorie(service, corps.categorie_id)) });
    }

    if (corps.mode === "arcade") {
      // Chaque nuit : bornes arcade, seulement s'il y a de nouveaux cas
      const { data: categorieArcade, error: errArcade } = await service.rpc("categorie_arcade_a_traiter");
      if (errArcade) throw errArcade;
      if (!categorieArcade) return repondre({ success: true, termine: true });
      return repondre({ success: true, termine: false, ...(await traiterCategorie(service, categorieArcade as string)) });
    }

    // Lot (cron ou bouton « Mettre à jour ») : uniquement les types d'équipement qui ont de nouveaux cas
    const { data: aTraiter, error } = await service.rpc("categories_catalogue_a_traiter", { p_limite: 1 });
    if (error) throw error;
    const liste = (aTraiter ?? []) as { categorie_id: string }[];
    if (!liste.length) return repondre({ success: true, termine: true });
    const resultat = await traiterCategorie(service, liste[0].categorie_id);
    return repondre({ success: true, termine: false, ...resultat });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("generer-catalogue-reparation:", message);
    return repondre({ success: false, error: "Mise à jour du catalogue impossible pour le moment" }, 500);
  }
});
