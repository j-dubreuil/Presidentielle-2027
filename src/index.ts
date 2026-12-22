import { THEMES, STATUSES } from "./config";
import { fetchFeeds } from "./rss";
import { processArticle, discover, budgetLeft } from "./llm";
import PAGE from "./page.html";

export interface Env {
  DB: D1Database;
  AI: Ai;
  ADMIN_TOKEN?: string;
  AI_MODEL?: string;
  DAILY_NEURON_BUDGET?: string;
  FEEDS_PER_TICK?: string;
  ARTICLES_PER_TICK?: string;
}

const DISCOVERY_CRON = "17 4 * * *";

const json = (data: unknown, status = 200, cache = 300) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": cache ? `public, max-age=${cache}` : "no-store",
    },
  });

async function logRun(env: Env, kind: string, target: string | null, ok: boolean, detail: string) {
  await env.DB.prepare("INSERT INTO runs (kind, target, ok, detail) VALUES (?, ?, ?, ?)")
    .bind(kind, target, ok ? 1 : 0, detail.slice(0, 1000))
    .run();
  await env.DB.prepare("DELETE FROM runs WHERE id < (SELECT MAX(id) - 2000 FROM runs)").run();
}

async function step(env: Env, kind: string, fn: () => Promise<string>) {
  try {
    await logRun(env, kind, null, true, await fn());
  } catch (e) {
    await logRun(env, kind, null, false, String(e));
  }
}

/** Une « passe » : lire quelques flux, puis analyser quelques articles en attente. */
async function tick(env: Env) {
  await step(env, "feeds", () => fetchFeeds(env, Number(env.FEEDS_PER_TICK || 3)));

  await step(env, "articles", async () => {
    const n = Number(env.ARTICLES_PER_TICK || 3);
    const { results } = await env.DB.prepare(
      "SELECT * FROM articles WHERE processed = 0 ORDER BY priority DESC, published_on DESC LIMIT ?",
    )
      .bind(n)
      .all<any>();
    let found = 0, done = 0;
    for (const a of results) {
      if ((await budgetLeft(env)) < 100) return `quota IA du jour atteint après ${done} article(s)`;
      // Marqué « en échec » d'avance : si l'exécution est coupée, l'article ne bloque pas la file.
      await env.DB.prepare("UPDATE articles SET processed = 2 WHERE id = ?").bind(a.id).run();
      try {
        found += await processArticle(env, a);
      } catch (e) {
        console.error("article", a.id, String(e));
      }
      done++;
    }
    return `${done} article(s) analysé(s), ${found} déclaration(s) retenue(s)`;
  });
}

export default {
  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(controller.cron === DISCOVERY_CRON ? step(env, "discovery", () => discover(env)) : tick(env));
  },

  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;

    if (request.method === "GET" && (path === "/" || path === "/index.html")) {
      return new Response(PAGE, {
        headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=300" },
      });
    }

    if (path === "/api/meta") {
      const [counts, lastRun] = await Promise.all([
        env.DB.prepare(
          `SELECT (SELECT COUNT(*) FROM candidates) AS candidates,
                  (SELECT COUNT(*) FROM statements) AS statements,
                  (SELECT MAX(created_at) FROM statements) AS last_statement`,
        ).first(),
        env.DB.prepare("SELECT created_at FROM runs WHERE ok = 1 ORDER BY id DESC LIMIT 1").first<{ created_at: string }>(),
      ]);
      return json({ themes: THEMES, statuses: STATUSES, counts, last_run: lastRun?.created_at ?? null, auto_update: true });
    }

    if (path === "/api/candidates") {
      const { results } = await env.DB.prepare(
        `SELECT c.id, c.name, c.party, c.status, c.status_note, c.status_source_url, c.announced_on, c.last_checked,
                (SELECT COUNT(*) FROM statements s WHERE s.candidate_id = c.id) AS n_statements
         FROM candidates c ORDER BY c.name COLLATE NOCASE`,
      ).all();
      return json(results);
    }

    const m = path.match(/^\/api\/candidate\/([a-z0-9-]+)$/);
    if (m) {
      const c = await env.DB.prepare("SELECT * FROM candidates WHERE id = ?").bind(m[1]).first();
      if (!c) return json({ error: "introuvable" }, 404);
      const [positions, statements] = await Promise.all([
        env.DB.prepare("SELECT theme, synthesis, updated_at FROM positions WHERE candidate_id = ?").bind(m[1]).all(),
        env.DB.prepare(
          "SELECT * FROM statements WHERE candidate_id = ? ORDER BY COALESCE(published_on, created_at) DESC LIMIT 200",
        )
          .bind(m[1])
          .all(),
      ]);
      return json({ candidate: c, positions: positions.results, statements: statements.results });
    }

    if (path === "/api/compare") {
      const ids = (url.searchParams.get("ids") || "").split(",").filter((x) => /^[a-z0-9-]+$/.test(x)).slice(0, 6);
      const theme = url.searchParams.get("theme");
      if (!ids.length) return json({ error: "paramètre ids manquant" }, 400);
      const ph = ids.map(() => "?").join(",");
      const tf = theme ? " AND theme = ?" : "";
      const args = theme ? [...ids, theme] : ids;
      const [positions, statements] = await Promise.all([
        env.DB.prepare(`SELECT candidate_id, theme, synthesis, updated_at FROM positions WHERE candidate_id IN (${ph})${tf}`)
          .bind(...args)
          .all(),
        env.DB.prepare(
          `SELECT * FROM (
             SELECT s.*, ROW_NUMBER() OVER (PARTITION BY candidate_id, theme ORDER BY COALESCE(published_on, created_at) DESC) AS rn
             FROM statements s WHERE candidate_id IN (${ph})${tf}
           ) WHERE rn <= 3`,
        )
          .bind(...args)
          .all(),
      ]);
      return json({ positions: positions.results, statements: statements.results });
    }

    const th = path.match(/^\/api\/theme\/([a-z_]+)$/);
    if (th) {
      const { results } = await env.DB.prepare(
        `SELECT * FROM (
           SELECT s.*, ROW_NUMBER() OVER (PARTITION BY candidate_id ORDER BY COALESCE(published_on, created_at) DESC) AS rn
           FROM statements s WHERE theme = ?
         ) WHERE rn <= 2`,
      ).bind(th[1]).all();
      return json(results);
    }

    if (path === "/api/latest") {
      const limit = Math.min(Number(url.searchParams.get("limit") || 40), 100);
      const { results } = await env.DB.prepare(
        `SELECT s.*, c.name AS candidate_name, c.party FROM statements s JOIN candidates c ON c.id = s.candidate_id
         ORDER BY s.created_at DESC, s.published_on DESC LIMIT ?`,
      )
        .bind(limit)
        .all();
      return json(results);
    }

    if (path === "/api/report" && request.method === "POST") {
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const message = typeof body.message === "string" ? body.message.trim().slice(0, 1000) : "";
      if (message.length < 5) return json({ error: "message trop court" }, 400, 0);
      await env.DB.prepare("INSERT INTO reports (statement_id, candidate_id, message) VALUES (?, ?, ?)")
        .bind(Number(body.statement_id) || null, typeof body.candidate_id === "string" ? body.candidate_id.slice(0, 80) : null, message)
        .run();
      return json({ ok: true }, 200, 0);
    }

    // Administration : déclencher une mise à jour, lire le journal et les signalements.
    if (path.startsWith("/admin/")) {
      const auth = request.headers.get("authorization");
      if (!env.ADMIN_TOKEN || auth !== `Bearer ${env.ADMIN_TOKEN}`) return json({ error: "non autorisé" }, 401, 0);
      if (path === "/admin/run" && request.method === "POST") {
        const target = url.searchParams.get("target") || "tick";
        ctx.waitUntil(target === "discovery" ? step(env, "discovery", () => discover(env)) : tick(env));
        return json({ started: target }, 202, 0);
      }
      if (path === "/admin/runs") {
        const { results } = await env.DB.prepare("SELECT * FROM runs ORDER BY id DESC LIMIT 100").all();
        return json(results, 200, 0);
      }
      if (path === "/admin/feeds") {
        const { results } = await env.DB.prepare("SELECT * FROM feed_state ORDER BY url").all();
        const hosts = await env.DB.prepare("SELECT host, allowed, reason, checked_at FROM host_access ORDER BY host").all();
        const usage = await env.DB.prepare("SELECT * FROM ai_usage ORDER BY day DESC LIMIT 14").all();
        return json({ feeds: results, full_text: hosts.results, ai_usage: usage.results }, 200, 0);
      }
      if (path === "/admin/reports") {
        const { results } = await env.DB.prepare("SELECT * FROM reports ORDER BY id DESC LIMIT 200").all();
        return json(results, 200, 0);
      }
    }

    return json({ error: "introuvable" }, 404, 0);
  },
} satisfies ExportedHandler<Env>;
