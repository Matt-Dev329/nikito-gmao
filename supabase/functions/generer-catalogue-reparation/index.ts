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
 */

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};
const repondre = (corps: unknown, status = 200) =>
  new Response(JSON.stringify(corps), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

const MODELE = "claude-opus-5-5";

const CONSIGNES = `Tu es le responsable technique de la maintenance des parcs de loisirs Nikito (laser game, bowling, Prison Island, karting, trampoline, mini-golf, sanitaires…).
Tu rédiges le CATALOGUE DE RÉPARATION d'un type d'équipement : des fiches pratiques pour un technicien, à partir des réparations réellement faites (tickets résolus et bons d'intervention).
Règles :
- Une fiche par PROBLÈME distinct (ex. « Gilet – écran noir », « Pistolet – gâchette sans effet »). Regroupe les cas qui décrivent le même problème avec d'autres mots. Ne crée pas de fiche pour un cas vide ou sans action utile.
- Appuie-toi UNIQUEMENT sur ce que les techniciens ont fait et constaté. N'invente ni pièce, ni référence, ni procédure qui n'apparaît pas dans les données. Tu peux reformuler et mettre en ordre logique.
- Causes : de la plus fréquente à la plus rare (d'après les cas).
- Étapes : courtes, dans l'ordre, à l'impératif (ex. « Vérifier le câble de l'épaule »), de la vérification la plus simple à la plus lourde.
- Pièces : seulement celles citées dans les cas.
- Pièges : erreurs ou fausses pistes vues dans les cas (ex. « la gâchette fonctionnait, c'était le pistolet mal appairé »). Liste vide si rien.
- temps_moyen_min : moyenne des minutes connues, null si inconnu.
- tickets : les numéros (BT-… ou BI-…) des cas utilisés pour la fiche.
- confiance : « faible » (1 ou 2 cas), « moyenne » (3 à 5), « elevee » (6 et plus, cohérents).
- Fiches existantes : reprends-les (même « cle_existante ») et complète-les avec les nouveaux cas ; garde ce qui reste vrai. Respecte toujours la « note_de_ryad » : c'est la correction du chef d'équipe, elle passe avant les cas. Ne renvoie pas une fiche existante « refuse » sauf si la note demande une correction.
- Français simple et technique, sans formule de politesse.`;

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
        required: ["cle_existante", "titre", "probleme", "causes", "etapes", "pieces", "pieges", "temps_moyen_min", "tickets", "confiance"],
        properties: {
          cle_existante: { type: ["string", "null"] },
          titre: { type: "string" },
          probleme: { type: "string" },
          causes: { type: "array", items: { type: "string" } },
          etapes: { type: "array", items: { type: "string" } },
          pieces: { type: "array", items: { type: "string" } },
          pieges: { type: "array", items: { type: "string" } },
          temps_moyen_min: { type: ["integer", "null"] },
          tickets: { type: "array", items: { type: "string" } },
          confiance: { type: "string", enum: ["faible", "moyenne", "elevee"] },
        },
      },
    },
  },
};

interface Fiche {
  cle_existante: string | null;
  titre: string;
  probleme: string;
  causes: string[];
  etapes: string[];
  pieces: string[];
  pieges: string[];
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
      content: `Type d'équipement : ${d.categorie} (activité ${d.activite ?? "?"}).\nDonnées :\n<donnees>\n${JSON.stringify(donnees)}\n</donnees>\nÉcris ou mets à jour les fiches du catalogue pour ce type d'équipement.`,
    }],
  });
  if (reponse.stop_reason === "refusal") throw new Error("Rédaction refusée");
  const bloc = reponse.content.find((b) => b.type === "text");
  if (!bloc || bloc.type !== "text") throw new Error("Réponse vide");
  const fiches = (JSON.parse(bloc.text) as { fiches: Fiche[] }).fiches ?? [];

  const { data: existantes } = await service.from("fiches_reparation").select("id, cle, titre, probleme, causes, etapes, pieces, pieges, statut").eq("categorie_id", categorieId);
  const parCle = new Map(((existantes ?? []) as Record<string, unknown>[]).map((f) => [f.cle as string, f]));
  let modifiees = 0;
  for (const f of fiches) {
    const cle = f.cle_existante && parCle.has(f.cle_existante) ? f.cle_existante : `${categorieId.slice(0, 8)}-${normaliser(f.titre)}`;
    const avant = parCle.get(cle);
    const contenu = { titre: f.titre, probleme: f.probleme, causes: f.causes, etapes: f.etapes, pieces: f.pieces, pieges: f.pieges };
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
