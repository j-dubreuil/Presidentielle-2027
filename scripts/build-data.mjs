// Construit public/data/ à partir de deux jeux de données ouverts (Licence Ouverte 2.0) :
//  - Ratio 2027 : mesures reprises du programme de chaque candidat, avec lien vers le passage ;
//  - Swipe Your President : en complément, pour les thèmes que Ratio couvre peu.
// Usage : node scripts/build-data.mjs [--ratio fichier.csv] [--swipe fichier.csv]
import { mkdir, readFile, writeFile } from "node:fs/promises";

const RATIO = "https://www.ratio2027.fr/donnees/programmes-2027.csv";
const SWIPE = "https://www.data.gouv.fr/api/1/datasets/r/a9e34f65-4a81-4fcb-b797-46cc271e88fd";
const OUT = new URL("../public/data/", import.meta.url);
// Quand Ratio a moins de mesures 2027 que ce seuil pour un candidat SUR UN THÈME, on ajoute celles de Swipe.
// La règle est la même pour tous les candidats.
const COMPLEMENT_BELOW = 5;

const THEMES = ["economie", "fiscalite", "pouvoir_achat", "travail_retraites", "sante", "education", "ecologie_energie", "securite_justice", "immigration", "institutions", "europe_international", "logement"];
const RATIO_THEMES = {
  ecologie: "ecologie_energie", energie: "ecologie_energie", "institutions-democratie": "institutions", "ric-citoyennete": "institutions",
  education: "education", jeunesse: "education", "sante-hopital": "sante", "fiscalite-dette": "fiscalite", "pouvoir-achat": "pouvoir_achat",
  justice: "securite_justice", securite: "securite_justice", "travail-retraites": "travail_retraites", defense: "europe_international",
  europe: "europe_international", "immigration-asile": "immigration",
};
// Swipe a des codes composés, différents selon les programmes (« energie-transports », « securite-justice »…) :
// on classe d'après le premier terme du code, sauf exceptions.
const SWIPE_EXACT = {
  "economie-budget": "fiscalite", "economie-dette": "fiscalite", "economie-impots": "fiscalite", "jeunes-familles": "pouvoir_achat",
  "protection-enfance": "securite_justice", "travail-pouvoir-achat": "travail_retraites",
};
const SWIPE_FIRST = {
  agriculture: "ecologie_energie", climat: "ecologie_energie", eau: "ecologie_energie", ecologie: "ecologie_energie", energie: "ecologie_energie",
  banques: "pouvoir_achat", famille: "pouvoir_achat", familles: "pouvoir_achat", enfance: "pouvoir_achat", solidarites: "pouvoir_achat",
  comptes: "fiscalite", dette: "fiscalite", impots: "fiscalite",
  culture: "education", ecole: "education", education: "education", enseignement: "education", recherche: "education", sciences: "education",
  defense: "europe_international", europe: "europe_international",
  economie: "economie", entreprises: "economie", industrie: "economie", ia: "economie", intelligence: "economie", numerique: "economie",
  egalite: "institutions", etat: "institutions", institutions: "institutions", laicite: "institutions", medias: "institutions", ric: "institutions",
  handicap: "sante", prevention: "sante", sante: "sante", immigration: "immigration", justice: "securite_justice", securite: "securite_justice",
  logement: "logement", outre: "logement", territoires: "logement", transports: "logement",
  retraites: "travail_retraites", salaires: "travail_retraites", travail: "travail_retraites",
};
// Ratio n'a ni « économie » ni « logement » : ces mots-là suffisent pour sortir une mesure de ces thèmes.
const FROM_BROAD = { logement: ["pouvoir_achat", "fiscalite", "ecologie_energie"], economie: ["pouvoir_achat", "fiscalite"] };
const HOUSING = /(^|[^a-z])(logements?|loyers?|hlm|locataires?|bailleurs?|immobili[a-z]+|copropriet[a-z]+|transports|ferroviaires?|sncf|autoroutes?|peages?)([^a-z]|$)/;
const ECONOMY = /(^|[^a-z])(entreprises?|industri[a-z]*|reindustrialis[a-z]*|pme|tpe|eti|start-?up|commercants?|artisans?|artisanat|usines?|investissements? etrangers?|tourisme)([^a-z]|$)/;

const plain = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[’]/g, "'");
const slug = (s) => plain(s).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const httpUrl = (u) => /^https?:\/\/[^\s"<>]+$/i.test(u);
const cut = (s, n) => (s.length <= n ? s : s.slice(0, n).replace(/\s+\S*$/, "") + "…");

export function parseCsv(text) {
  const rows = [];
  let row = [], cell = "", quoted = false;
  text = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n") { row.push(cell.replace(/\r$/, "")); rows.push(row); row = []; cell = ""; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const head = rows.shift() ?? [];
  return rows.filter((r) => r.length === head.length).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i].trim()])));
}

async function load(flag, url) {
  const i = process.argv.indexOf(flag);
  if (i > 0) return parseCsv(await readFile(process.argv[i + 1], "utf8"));
  const res = await fetch(url, { headers: { "user-agent": "Comparateur-Presidentielle-2027/1.0" }, signal: AbortSignal.timeout(60000) });
  if (!res.ok) throw new Error(`${url} : HTTP ${res.status}`);
  return parseCsv(await res.text());
}

const words = (s) => new Set(plain(s).split(/[^a-z0-9]+/).filter((w) => w.length > 3).map((w) => w.slice(0, 6)));
function similar(a, b) {
  let n = 0;
  for (const w of a) if (b.has(w)) n++;
  return n >= 3 && n / Math.min(a.size, b.size) >= 0.7;
}

// Mesures mal classées à la source, corrigées à la main : { "début du texte normalisé": "thème" }.
const OVERRIDES = JSON.parse(await readFile(new URL("./theme-overrides.json", import.meta.url), "utf8"));
const keyOf = (s) => plain(s).replace(/[^a-z0-9]+/g, " ").trim();

function refine(theme, text) {
  const t = plain(text);
  const key = keyOf(text);
  for (const start in OVERRIDES) if (key.startsWith(start)) return OVERRIDES[start];
  if (FROM_BROAD.logement.includes(theme) && HOUSING.test(t)) return "logement";
  if (FROM_BROAD.economie.includes(theme) && ECONOMY.test(t)) return "economie";
  return theme;
}

const [ratio, swipe] = await Promise.all([load("--ratio", RATIO), load("--swipe", SWIPE)]);
const cands = new Map();
const cand = (id) => cands.get(id) ?? cands.set(id, { sources: [], items: [], seen: new Set() }).get(id);

function add(id, item, label) {
  const c = cand(id);
  const key = plain(item.m).replace(/[^a-z0-9]+/g, "");
  if (item.m.length < 8 || !httpUrl(item.u) || c.seen.has(key)) return;
  c.seen.add(key);
  let s = c.sources.indexOf(label);
  if (s < 0) s = c.sources.push(label) - 1;
  c.items.push({ ...item, s });
}

for (const r of ratio) {
  const theme = RATIO_THEMES[r.theme_id];
  if (!theme) { console.warn("thème inconnu :", r.theme_id); continue; }
  const year = Number(r.programme_annee) || 0;
  const item = { t: refine(theme, r.titre), m: cut(r.titre, 600), u: r.source_url, r: cut(r.source_repere.split(" : « ")[0], 160) };
  // Titre coupé par « … » : on affiche plutôt le texte entier.
  const head = plain(r.titre.replace(/(…|\.\.\.)$/, "").trim());
  if (r.texte && r.texte !== r.titre) {
    if (plain(r.texte).startsWith(head)) item.m = cut(r.texte, 600);
    else if (!r.titre.startsWith(r.texte)) item.d = cut(r.texte, 600);
  }
  if (year && year < 2027) item.y = year;
  if (/hors programme/i.test(r.source_libelle)) item.h = 1;
  if (/mesure clé/i.test(r.source_repere)) item.k = 1;
  add(slug(r.candidat.split(" / ")[0]), item, r.source_libelle.replace(/^Programme \d{4} \(aucun[^)]*\) — |^Proposition hors programme — /, ""));
}

const unmapped = new Set();
const complemented = [];
const bySwipe = Map.groupBy(swipe, (r) => r.identifiant_candidat);
for (const [id, rows] of bySwipe) {
  const own = cands.get(id)?.items.filter((i) => !i.y) ?? [];
  const known = own.map((i) => words(i.m));
  const perTheme = {};
  for (const i of own) perTheme[i.t] = (perTheme[i.t] ?? 0) + 1;
  let added = 0;
  for (const r of rows) {
    const rough = SWIPE_EXACT[r.code_theme] ?? SWIPE_FIRST[r.code_theme.split("-")[0]];
    if (!rough) { unmapped.add(r.code_theme); continue; }
    const theme = refine(rough, r.mesure);
    if ((perTheme[theme] ?? 0) >= COMPLEMENT_BELOW) continue;
    if (known.some((k) => similar(k, words(r.mesure)))) continue;
    add(id, { t: theme, m: r.mesure, d: cut(r.detail, 600), u: r.source_url, r: "", w: 1 }, r.titre_programme);
    added++;
  }
  if (added) complemented.push(`${id} (+${added})`);
}
if (unmapped.size) console.warn("thèmes Swipe non classés :", [...unmapped].join(" ; "));

const index = { generated: new Date().toISOString().slice(0, 10), candidates: {} };
const themes = Object.fromEntries(THEMES.map((t) => [t, {}]));
let total = 0;
for (const [id, c] of [...cands].sort(([a], [b]) => a.localeCompare(b))) {
  // Mesures clés d'abord (signalées par le candidat), puis ordre du programme.
  c.items.sort((a, b) => (b.k ?? 0) - (a.k ?? 0));
  const counts = {};
  for (const { t, ...item } of c.items) {
    (themes[t][id] ||= []).push(item);
    if (!item.y) counts[t] = (counts[t] ?? 0) + 1;
  }
  const old = c.items.filter((i) => i.y);
  index.candidates[id] = { n: c.items.length - old.length, old: old.length, year: old[0]?.y, themes: counts, sources: c.sources };
  total += c.items.length;
}

// Garde-fou : un fichier source tronqué ne doit pas vider le site.
const previous = await readFile(new URL("index.json", OUT), "utf8").then(JSON.parse, () => null);
const before = previous ? Object.values(previous.candidates).reduce((n, c) => n + c.n + c.old, 0) : 1500;
if (total < before * 0.7) throw new Error(`Seulement ${total} mesures contre ${before} auparavant : données refusées, le site garde les précédentes.`);
// Rien de neuf : on ne réécrit pas, pour ne pas redéployer pour une simple date.
await mkdir(OUT, { recursive: true });
let changed = 0;
const write = async (name, data) => {
  const url = new URL(name, OUT), text = JSON.stringify(data);
  if ((await readFile(url, "utf8").catch(() => "")) !== text) { await writeFile(url, text); changed++; }
};
for (const t of THEMES) await write(`${t}.json`, themes[t]);
if (changed || !previous || JSON.stringify(previous.candidates) !== JSON.stringify(index.candidates)) await write("index.json", index);
console.log(`${total} mesures, ${cands.size} candidats, ${changed} fichier(s) modifié(s). Complétés par Swipe : ${complemented.join(", ") || "aucun"}`);
