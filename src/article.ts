import { normalize } from "./config";
import type { Env } from "./index";

// Lecture du texte intégral d'un article, seulement si l'éditeur ne s'y oppose pas :
// robots.txt, réserve de fouille de textes (protocole TDMRep) et articles payants sont respectés.
// Le texte n'est jamais conservé ni republié : il sert uniquement à l'analyse.
const BOT = "comparateur-presidentielle-2027";
export const USER_AGENT = "Mozilla/5.0 (compatible; Comparateur-Presidentielle-2027/1.0)";
const HEADERS = { "user-agent": USER_AGENT, "accept-language": "fr" };

type Rule = [allow: boolean, pattern: string];

/** Règles de robots.txt qui s'appliquent à notre robot (groupe nommé, sinon groupe « * »). */
export function robotsRules(txt: string): Rule[] {
  const groups: { agents: string[]; rules: Rule[] }[] = [];
  let open = false; // des lignes User-agent consécutives forment un même groupe
  for (const raw of txt.split(/\r?\n/)) {
    const m = raw.replace(/#.*/, "").match(/^\s*([a-z-]+)\s*:\s*(.*?)\s*$/i);
    if (!m) continue;
    const key = m[1].toLowerCase();
    if (key === "user-agent") {
      if (!open) groups.push({ agents: [], rules: [] });
      open = true;
      groups[groups.length - 1].agents.push(m[2].toLowerCase());
    } else if (key === "allow" || key === "disallow") {
      open = false;
      if (groups.length && m[2]) groups[groups.length - 1].rules.push([key === "allow", m[2]]);
    }
  }
  const own = groups.filter((g) => g.agents.some((a) => a !== "*" && BOT.includes(a)));
  return (own.length ? own : groups.filter((g) => g.agents.includes("*"))).flatMap((g) => g.rules);
}

/** La règle la plus longue l'emporte ; à égalité, l'autorisation. */
export function robotsAllow(rules: Rule[], path: string): boolean {
  let best = -1, ok = true;
  for (const [allow, pattern] of rules) {
    const re = new RegExp("^" + pattern.replace(/[.+?^{}()|[\]\\]/g, "\\$&").replace(/\*+/g, ".*").replace(/\$(?!$)/g, "\\$"));
    if (re.test(path) && (pattern.length > best || (pattern.length === best && allow))) { best = pattern.length; ok = allow; }
  }
  return ok;
}

async function access(env: Env, url: URL): Promise<boolean> {
  const row = await env.DB.prepare("SELECT allowed, disallow FROM host_access WHERE host = ? AND checked_at > datetime('now', '-7 days')")
    .bind(url.host).first<{ allowed: number; disallow: string | null }>();
  let allowed = row?.allowed === 1, rules: Rule[] = JSON.parse(row?.disallow ?? "[]");
  if (!row) {
    let reason = "ok";
    allowed = true;
    try {
      const [robots, tdm] = await Promise.all(
        ["/robots.txt", "/.well-known/tdmrep.json"].map((p) => fetch(url.origin + p, { headers: HEADERS, signal: AbortSignal.timeout(8000) })),
      );
      if (robots.ok) rules = robotsRules(await robots.text());
      else if (robots.status !== 404 && robots.status !== 410) { allowed = false; reason = `robots.txt HTTP ${robots.status}`; }
      const reserve = tdm.ok ? await tdm.text() : "";
      if (/"tdm-reservation"\s*:\s*"?1/.test(reserve)) { allowed = false; reason = "réserve TDM"; }
    } catch (e) {
      allowed = false;
      reason = String(e).slice(0, 200);
    }
    await env.DB.prepare("INSERT OR REPLACE INTO host_access (host, allowed, disallow, reason, checked_at) VALUES (?, ?, ?, ?, datetime('now'))")
      .bind(url.host, allowed ? 1 : 0, JSON.stringify(rules), reason).run();
  }
  return allowed && robotsAllow(rules, url.pathname + url.search);
}

/** Paragraphes de l'article, ou liste vide si le texte intégral n'est pas librement lisible. */
export async function readArticle(env: Env, link: string): Promise<string[]> {
  try {
    const url = new URL(link);
    if (!(await access(env, url))) return [];
    const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(10000) });
    if (!res.ok || !res.headers.get("content-type")?.includes("html") || res.headers.get("tdm-reservation") === "1") return [];
    const paras: string[] = [];
    let buf = "", ld = "", reserved = false;
    await new HTMLRewriter()
      .on('meta[name="tdm-reservation"]', { element(e) { if (e.getAttribute("content") === "1") reserved = true; } })
      .on('script[type="application/ld+json"]', { text(t) { if (ld.length < 200000) ld += t.text; } })
      .on("article p, main p", {
        element(e) {
          buf = "";
          e.onEndTag(() => {
            const s = decode(buf);
            if (s.length > 40 && paras.length < 80 && !paras.includes(s)) paras.push(s);
          });
        },
        text(t) { buf += t.text; },
      })
      .transform(res)
      .arrayBuffer();
    if (reserved || /"isAccessibleForFree"\s*:\s*"?false/i.test(ld)) return [];
    return paras;
  } catch {
    return [];
  }
}

const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", laquo: "«", raquo: "»", rsquo: "’", eacute: "é", egrave: "è", agrave: "à", ecirc: "ê", ccedil: "ç" };
const decode = (s: string) =>
  s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e: string) => {
    if (e[0] !== "#") return ENT[e.toLowerCase()] ?? m;
    const code = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
  }).replace(/\s+/g, " ").trim();

/** Garde les paragraphes qui nomment la personne et leur suite immédiate, dans la limite de `max` caractères. */
export function about(paras: string[], name: string, max = 3500): string {
  const last = normalize(name).split(" ").slice(1).join(" ").replace(/^de /, "") || normalize(name);
  const keep = new Set<number>();
  paras.forEach((p, i) => { if (normalize(p).includes(last)) { keep.add(i); keep.add(i + 1); } });
  let out = "";
  for (const i of [...keep].sort((a, b) => a - b)) {
    if (!paras[i]) continue;
    if (out.length + paras[i].length > max) break;
    out += paras[i] + "\n";
  }
  return out.trim();
}
