import { THEMES, THEME_IDS, normalize, slugify } from "./config";
import { about, readArticle } from "./article";
import type { Env } from "./index";

// Modèle gratuit de Workers AI (quota inclus : 10 000 neurones/jour).
const DEFAULT_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
// Tarif du modèle en neurones par token (doc Workers AI) pour suivre le quota.
const NEURONS_IN = 26668 / 1e6;
const NEURONS_OUT = 204805 / 1e6;

const RULES = `Tu alimentes un comparateur neutre des candidats à l'élection présidentielle française de 2027.
Écris en français correct, avec tous les accents.
Règles :
- Tu ne t'appuies QUE sur le texte fourni. N'ajoute aucune connaissance extérieure.
- Écris en français, au présent, de façon neutre : pas d'adjectif évaluatif ni de qualificatif partisan.
- Une citation n'est valable que si elle est recopiée mot pour mot du texte fourni ; sinon laisse le champ vide.
- En cas de doute, considère l'élément comme non pertinent.`;

// ---------------------------------------------------------------------------
// Accents : Llama en oublie souvent. On lui fait réécrire la phrase, puis on ne reprend
// QUE les accents, mot par mot, sur les mots qui n'en avaient aucun. Le reste du texte
// (mots, ponctuation, majuscules) ne peut pas changer.
// ---------------------------------------------------------------------------
const base = (ch: string) => ch.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const WORD = /[A-Za-zÀ-ÖØ-öø-ÿ]+/g;

export function mergeAccents(original: string, rewritten: string): string {
  const cands = new Map<string, string | null>(); // null : forme ambiguë (« a » et « à »), on n'y touche pas
  for (const w of rewritten.match(WORD) ?? []) {
    const key = [...w].map(base).join("");
    const form = /[^\x00-\x7F]/.test(w) ? w.toLowerCase() : key;
    const prev = cands.get(key);
    if (prev === undefined) cands.set(key, form);
    else if (prev !== null && prev !== form) cands.set(key, null);
  }
  return original.replace(WORD, (w) => {
    if (/[^\x00-\x7F]/.test(w)) return w; // déjà accentué : on n'y touche pas
    const r = cands.get(w.toLowerCase());
    if (!r || r === w.toLowerCase() || r.length !== w.length) return w;
    return [...w].map((c, i) => (c === c.toUpperCase() ? r[i].toUpperCase() : r[i].toLowerCase())).join("");
  });
}

export async function fixAccents(env: Env, text: string): Promise<string> {
  const words = text.match(WORD) ?? [];
  if (!words.some((w) => !/[^\x00-\x7F]/.test(w) && w.length > 2)) return text;
  try {
    const out = await runJson(
      env,
      "Tu es un correcteur orthographique français. Rétablis uniquement les accents et cédilles manquants. Ne change aucun autre caractère.",
      text,
      { type: "object", properties: { texte: { type: "string" } }, required: ["texte"] },
      200,
    );
    return mergeAccents(text, String(out?.texte ?? ""));
  } catch {
    return text;
  }
}

const today = () => new Date().toISOString().slice(0, 10);

export async function budgetLeft(env: Env): Promise<number> {
  const row = await env.DB.prepare("SELECT neurons FROM ai_usage WHERE day = ?").bind(today()).first<{ neurons: number }>();
  return Number(env.DAILY_NEURON_BUDGET || 9000) - (row?.neurons ?? 0);
}

async function runJson(env: Env, system: string, user: string, schema: object, maxTokens: number): Promise<any> {
  const res: any = await (env.AI as any).run(env.AI_MODEL || DEFAULT_MODEL, {
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
    response_format: { type: "json_schema", json_schema: schema },
    max_tokens: maxTokens,
    temperature: 0.1,
  });
  const u = res?.usage;
  const neurons = u?.neurons ? Number(u.neurons) : u ? u.prompt_tokens * NEURONS_IN + u.completion_tokens * NEURONS_OUT : ((system.length + user.length) / 3.5) * NEURONS_IN + maxTokens * NEURONS_OUT;
  await env.DB.prepare(
    "INSERT INTO ai_usage (day, neurons) VALUES (?, ?) ON CONFLICT (day) DO UPDATE SET neurons = neurons + excluded.neurons",
  )
    .bind(today(), neurons)
    .run();
  const r = res?.response;
  return typeof r === "string" ? JSON.parse(r) : r;
}

const inText = (needle: string, hay: string) => {
  const n = normalize(needle).replace(/[«»"“”]/g, "").trim();
  return n.length >= 8 && normalize(hay).replace(/[«»"“”]/g, "").includes(n);
};
const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

// ---------------------------------------------------------------------------
// 1. Analyse d'un article : une question par candidat cité (le modèle répond mieux ainsi)
// ---------------------------------------------------------------------------
const EXTRACT_SCHEMA = {
  type: "object",
  properties: {
    pertinent: { type: "boolean" },
    theme: { type: "string", enum: [...THEME_IDS, "aucun"] },
    type: { type: "string", enum: ["programme", "declaration", "entretien"] },
    resume: { type: "string" },
    preuve: { type: "string" },
    citation: { type: "string" },
  },
  required: ["pertinent", "theme", "type", "resume", "preuve", "citation"],
};

const THEME_HINTS =
  "economie (économie, entreprises, emploi), fiscalite (impôts, dette, budget), pouvoir_achat (salaires, prix, aides), travail_retraites (travail, chômage, retraites), sante (santé, hôpital), education (école, université, jeunesse), ecologie_energie (climat, énergie, nucléaire, agriculture), securite_justice (police, justice, prisons, nationalité, délinquance), immigration (immigration, asile, intégration), institutions (constitution, référendum, élections, laïcité), europe_international (Union européenne, défense, diplomatie), logement (logement, territoires, transports)";

const EXTRACT_SYSTEM = `${RULES}

On te donne un article (ou des extraits) et UN candidat.
- pertinent = true seulement si l'article rapporte une proposition CONCRÈTE ou une position PRÉCISE de CE candidat sur une politique publique : on doit comprendre ce qu'il ferait, changerait ou refuserait.
- pertinent = false pour : les formules générales (« défend l'industrie », « veut plus de sécurité », « critique le gouvernement »), les sondages, la stratégie de campagne, les alliances, les soutiens, les polémiques, les affaires judiciaires, le bilan passé, les simples mentions, les propos d'autres personnes sur lui.
- S'il y a plusieurs propositions, choisis la principale.
- theme : le thème de la proposition parmi : ${THEME_HINTS} ; "aucun" si non pertinent.
- resume : une phrase complète, neutre et précise (chiffres, dates et conditions compris s'ils sont donnés) qui commence par un verbe ("Propose de…", "Veut…", "S'oppose à…"), sans le nom du candidat.
- preuve : le passage de l'article qui justifie le résumé, recopié mot pour mot (une phrase).
- citation : des mots du candidat recopiés mot pour mot de l'article (entre guillemets dans l'article), sinon chaîne vide.`;

const stems = (t: string) => new Set(normalize(t).split(/[^a-z0-9]+/).filter((w) => w.length > 3 && !/^(propos|veut|souhait|defend|oppos)/.test(w)).map((w) => w.slice(0, 6)));
/** Deux résumés disent-ils la même chose ? (part de mots communs) */
export function sameIdea(a: string, b: string): boolean {
  const x = stems(a), y = stems(b);
  let n = 0;
  for (const w of x) if (y.has(w)) n++;
  return n >= 2 && n / Math.min(x.size, y.size) >= 0.5;
}

/** Vrai si `quote` figure dans `text` juste après un guillemet : c'est bien une citation, pas le titre. */
function quotedIn(quote: string, text: string): boolean {
  const q = quote.replace(/^[\s"«“'»”]+|[\s"«“'»”]+$/g, "");
  if (q.length < 8) return false;
  const i = text.indexOf(q);
  return i > 0 && /[«"“]/.test(text.slice(Math.max(0, i - 3), i));
}

type Article = { id: number; url: string; title: string; description: string | null; source_name: string | null; published_on: string | null; candidate_ids: string };

export async function processArticle(env: Env, a: Article): Promise<number> {
  const ids: string[] = JSON.parse(a.candidate_ids);
  const { results: cands } = await env.DB.prepare(
    `SELECT id, name, party FROM candidates WHERE id IN (${ids.map(() => "?").join(",")})`,
  )
    .bind(...ids)
    .all<{ id: string; name: string; party: string | null }>();
  const teaser = `${a.title}\n${a.description ?? ""}`;
  const paras = await readArticle(env, a.url);

  const stmts: D1PreparedStatement[] = [];
  let found = 0;
  for (const c of cands.slice(0, 3)) {
    const text = `${teaser}\n${about(paras, c.name)}`.trim();
    const e = await runJson(
      env,
      EXTRACT_SYSTEM,
      `Candidat : ${c.name} (${c.party ?? "sans étiquette"})\n\nArticle (${a.source_name ?? ""}, ${a.published_on ?? "date inconnue"}) :\n${text}`,
      EXTRACT_SCHEMA,
      450,
    );
    const theme = str(e?.theme, 40);
    let resume = str(e?.resume, 400);
    if (e?.pertinent !== true || !THEME_IDS.includes(theme as any) || resume.length < 25) continue;
    // Sans passage retrouvé mot pour mot dans l'article, on n'affiche rien.
    if (!inText(str(e.preuve, 600), text)) continue;
    const { results: known } = await env.DB.prepare("SELECT summary FROM statements WHERE candidate_id = ? ORDER BY id DESC LIMIT 80").bind(c.id).all<{ summary: string }>();
    if (known.some((k) => sameIdea(k.summary, resume))) continue;
    resume = await fixAccents(env, resume);
    const quote = str(e.citation, 500).replace(/^[\s"«“'»”]+|[\s"«“'»”]+$/g, "");
    const kind = ["programme", "declaration", "entretien"].includes(str(e.type, 20)) ? str(e.type, 20) : "declaration";
    stmts.push(
      env.DB.prepare(
        `INSERT OR IGNORE INTO statements (candidate_id, theme, kind, summary, quote, source_url, source_name, published_on)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(c.id, theme, kind, resume, quote && quotedIn(quote, text) ? quote : null, a.url, a.source_name, a.published_on));
    found++;
  }
  stmts.push(env.DB.prepare("UPDATE articles SET processed = 1 WHERE id = ?").bind(a.id));
  await env.DB.batch(stmts);
  return found;
}

// ---------------------------------------------------------------------------
// 2. Découverte : candidatures, retraits, changements de statut
// ---------------------------------------------------------------------------
const DISCOVERY_SCHEMA = {
  type: "object",
  properties: {
    changements: {
      type: "array",
      items: {
        type: "object",
        properties: {
          nom: { type: "string" },
          parti: { type: "string" },
          statut: { type: "string", enum: ["declare", "pressenti", "officiel", "retire"] },
          article: { type: "integer" },
          preuve: { type: "string" },
        },
        required: ["nom", "parti", "statut", "article", "preuve"],
      },
    },
  },
  required: ["changements"],
};

export async function discover(env: Env): Promise<string> {
  // Articles récents qui parlent de candidature à la présidentielle (y compris de personnes non suivies).
  const { results: arts } = await env.DB.prepare(
    `SELECT id, url, title, description, source_name FROM articles
     WHERE created_at > datetime('now', '-2 days') ORDER BY priority DESC, created_at DESC LIMIT 200`,
  ).all<{ id: number; url: string; title: string; description: string | null; source_name: string }>();
  const pick = arts
    .filter((a) => /candidat|candidature|se lance|renonce|retire|parrainages|conseil constitutionnel/.test(normalize(`${a.title} ${a.description ?? ""}`)))
    .slice(0, 12);
  if (!pick.length) return "aucun article sur les candidatures";

  const { results: current } = await env.DB.prepare("SELECT id, name, status FROM candidates").all<{ id: string; name: string; status: string }>();
  const out = await runJson(
    env,
    `${RULES}
À partir des articles fournis, liste uniquement les FAITS suivants concernant l'élection présidentielle de 2027 :
- une personne annonce sa candidature (declare) ;
- une candidature est présentée comme envisagée ou probable (pressenti) ;
- une personne renonce ou se retire (retire) ;
- la liste officielle du Conseil constitutionnel inclut la personne (officiel).
"preuve" doit être un extrait recopié mot pour mot de l'article. N'invente rien ; renvoie une liste vide si aucun fait clair.`,
    `Statuts actuels : ${current.map((c) => `${c.name} = ${c.status}`).join(" ; ")}\n\nArticles :\n${pick
      .map((a, i) => `[${i}] ${a.title}. ${a.description ?? ""}`)
      .join("\n")}`,
    DISCOVERY_SCHEMA,
    600,
  );

  const byId = new Map(current.map((c) => [c.id, c]));
  const stmts: D1PreparedStatement[] = [];
  const log: string[] = [];
  for (const k of (Array.isArray(out?.changements) ? out.changements : []) as Record<string, unknown>[]) {
    const art = pick[Number(k.article)];
    const name = str(k.nom, 80);
    const status = str(k.statut, 20);
    const proof = str(k.preuve, 400);
    if (!art || !name || !["declare", "pressenti", "officiel", "retire"].includes(status)) continue;
    const text = `${art.title} ${art.description ?? ""}`;
    const lastName = normalize(name).split(" ").pop() ?? "";
    // Garde-fous : le nom et l'extrait doivent vraiment figurer dans l'article.
    if (!inText(proof, text) || !normalize(text).includes(lastName)) continue;
    const id = slugify(name);
    const existing = byId.get(id);
    const note = `D'après ${art.source_name} : « ${proof} »`;
    if (existing) {
      if (existing.status === status) continue;
      stmts.push(
        env.DB.prepare("UPDATE candidates SET status = ?, status_note = ?, status_source_url = ?, updated_at = datetime('now') WHERE id = ?").bind(
          status,
          note,
          art.url,
          id,
        ),
      );
      log.push(`${name} → ${status}`);
    } else if (status === "declare" || status === "pressenti") {
      stmts.push(
        env.DB.prepare(
          "INSERT OR IGNORE INTO candidates (id, name, party, status, status_note, status_source_url) VALUES (?, ?, ?, ?, ?, ?)",
        ).bind(id, name, str(k.parti, 80) || null, status, note, art.url),
      );
      log.push(`ajout ${name} (${status})`);
    }
  }
  if (stmts.length) await env.DB.batch(stmts);
  return log.length ? log.join(", ") : "aucun changement";
}
