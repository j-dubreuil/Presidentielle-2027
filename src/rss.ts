import { MEDIA_FEEDS, normalize, domainAllowed, hostOf } from "./config";
import type { Env } from "./index";

type Item = { title: string; link: string; description: string; pubDate: string | null; sourceName: string | null; sourceUrl: string | null };

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

function clean(s: string | undefined): string {
  if (!s) return "";
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e: string) => {
      if (e[0] === "#") {
        const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(code) ? String.fromCodePoint(code) : m;
      }
      return ENTITIES[e.toLowerCase()] ?? m;
    })
    .replace(/<[^>]+>/g, " ") // balises encodées en entités
    .replace(/\s+/g, " ")
    .trim();
}

const tag = (block: string, name: string) => block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i"))?.[1];

export function parseFeed(xml: string, max = 60): Item[] {
  const items: Item[] = [];
  const re = /<(item|entry)[\s>][\s\S]*?<\/\1>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) && items.length < max) {
    const b = m[0];
    const link = clean(tag(b, "link")) || b.match(/<link[^>]*href="([^"]+)"/i)?.[1] || "";
    const src = b.match(/<source[^>]*url="([^"]+)"[^>]*>([\s\S]*?)<\/source>/i);
    items.push({
      title: clean(tag(b, "title")),
      link,
      description: clean(tag(b, "description") || tag(b, "summary")).slice(0, 700),
      pubDate: clean(tag(b, "pubDate") || tag(b, "published") || tag(b, "updated") || tag(b, "dc:date")) || null,
      sourceName: src ? clean(src[2]) : null,
      sourceUrl: src ? src[1] : null,
    });
  }
  return items;
}

function isoDay(d: string | null): string | null {
  if (!d) return null;
  const t = Date.parse(d);
  return Number.isFinite(t) ? new Date(t).toISOString().slice(0, 10) : null;
}

// Mots qui signalent une proposition ou une prise de position : ces articles passent en premier.
const PROPOSAL = /\b(propose|proposition|programme|promet|veut|souhaite|plaide|defend|annonce|mesure|reforme|projet|s oppose|supprimer|instaurer|baisser|augmenter|referendum|candidat|candidature)/;

type Cand = { id: string; name: string; aliases: string | null; status: string };

function matcher(cands: Cand[]) {
  const list = cands.map((c) => {
    const terms = [c.name, ...(c.aliases ? c.aliases.split(",") : [])].map((t) => normalize(t.trim())).filter(Boolean);
    const re = new RegExp(`(^|[^a-z0-9-])(${terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})($|[^a-z0-9-])`);
    return { id: c.id, re };
  });
  return (text: string) => list.filter((x) => x.re.test(text)).map((x) => x.id);
}

/** Lit les `count` flux consultés il y a le plus longtemps et met les articles pertinents en file d'attente. */
export async function fetchFeeds(env: Env, count = 3): Promise<string> {
  const { results: cands } = await env.DB.prepare("SELECT id, name, aliases, status FROM candidates").all<Cand>();
  const feeds = MEDIA_FEEDS.map((f) => ({ url: f.url, name: f.name, gnews: false }));
  const { results: states } = await env.DB.prepare("SELECT url, last_fetched FROM feed_state").all<{ url: string; last_fetched: string }>();
  const last = new Map(states.map((s) => [s.url, s.last_fetched]));
  const due = feeds.sort((a, b) => (last.get(a.url) ?? "").localeCompare(last.get(b.url) ?? "")).slice(0, count);

  const match = matcher(cands);
  const out: string[] = [];
  for (const f of due) {
    let status = "ok";
    let queued = 0;
    try {
      const res = await fetch(f.url, {
        headers: { "user-agent": "Mozilla/5.0 (compatible; Comparateur-Presidentielle-2027/1.0)", accept: "application/rss+xml, application/xml, text/xml" },
        cf: { cacheTtl: 600 },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const items = parseFeed(await res.text());
      const stmts: D1PreparedStatement[] = [];
      for (const it of items) {
        if (!it.title || !/^https?:\/\//.test(it.link)) continue;
        // Pour Google Actualités, le média d'origine est dans <source url="…">.
        const origin = f.gnews ? it.sourceUrl : it.link;
        if (!origin || !domainAllowed(origin)) continue;
        const text = normalize(`${it.title} ${it.description}`);
        const ids = match(text);
        // Article sur une candidature d'une personne non suivie : gardé pour la découverte seulement.
        const aboutBid = /(candidat|candidature).{0,80}presidentielle|presidentielle.{0,80}(candidat|candidature)/.test(text);
        if (!ids.length && !aboutBid) continue;
        // Google ajoute « - Nom du média » à la fin des titres.
        const title = f.gnews && it.sourceName ? it.title.replace(new RegExp(`\\s+-\\s+${it.sourceName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`), "") : it.title;
        stmts.push(
          env.DB.prepare(
            `INSERT OR IGNORE INTO articles (url, title, description, source_name, source_domain, published_on, candidate_ids, priority, processed)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          ).bind(
            it.link,
            title.slice(0, 400),
            it.description || null,
            it.sourceName || f.name,
            hostOf(origin),
            isoDay(it.pubDate),
            JSON.stringify(ids),
            (PROPOSAL.test(text) ? 2 : 0) + (/presidentielle|2027/.test(text) ? 1 : 0),
            ids.length ? 0 : 1,
          ),
        );
      }
      if (stmts.length) {
        const r = await env.DB.batch(stmts);
        queued = r.reduce((n, x) => n + (x.meta.changes || 0), 0);
      }
    } catch (e) {
      status = String(e).slice(0, 200);
    }
    await env.DB.prepare(
      `INSERT INTO feed_state (url, last_fetched, last_status, last_count) VALUES (?, datetime('now'), ?, ?)
       ON CONFLICT (url) DO UPDATE SET last_fetched = excluded.last_fetched, last_status = excluded.last_status, last_count = excluded.last_count`,
    )
      .bind(f.url, status, queued)
      .run();
    out.push(`${f.gnews ? decodeURIComponent(f.url.match(/q=([^&]+)/)?.[1] ?? "").replace(/\+/g, " ") : f.name}: ${status === "ok" ? queued + " nouveau(x)" : status}`);
  }
  return out.join(" ; ");
}
