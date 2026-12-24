import { dayIn, daysBefore } from "./days.ts";
import type { Env } from "./index.ts";

/** Each fresh answer reads every event of the last 30 days, and D1 limits rows read per day. */
const CACHE_SECONDS = 15 * 60;
const TOP = 10;

interface Group {
  day: string;
  type: "view" | "click";
  path: string;
  target: string | null;
  referrer: string | null;
  country: string | null;
  device: string;
  count: number;
}

async function isAuthorized(request: Request, token: string | undefined): Promise<boolean> {
  if (!token) return false;
  const given = request.headers.get("authorization") ?? "";
  // Comparing hashes takes the same time however much of the token is right.
  const digest = (text: string) => crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  const [a, b] = await Promise.all([digest(given), digest(`Bearer ${token}`)]);
  const left = new Uint8Array(a);
  const right = new Uint8Array(b);
  return left.reduce((difference, byte, index) => difference | (byte ^ (right[index] ?? 0)), 0) === 0;
}

export async function stats(request: Request, env: Env, now: Date): Promise<Response> {
  if (!(await isAuthorized(request, env.STATS_TOKEN))) return new Response("Unauthorized", { status: 401 });

  const headers = { "content-type": "application/json", "cache-control": "no-store" };
  const at = Math.floor(now.getTime() / 1000);
  const cached = await env.DB.prepare("SELECT body FROM stats_cache WHERE at > ?")
    .bind(at - CACHE_SECONDS)
    .first<string>("body");
  if (cached) return new Response(cached, { headers });

  const body = JSON.stringify(await compute(env, now));
  await env.DB.prepare("INSERT OR REPLACE INTO stats_cache (id, at, body) VALUES (1, ?, ?)")
    .bind(at, body)
    .run();
  return new Response(body, { headers });
}

async function compute(env: Env, now: Date) {
  const today = dayIn(env.TIMEZONE, now);
  const since = daysBefore(today, 29);
  const [groups, visitors, totals] = await Promise.all([
    env.DB.prepare(
      `SELECT day, type, path, target, referrer, country, device, COUNT(*) AS count
       FROM events WHERE day >= ? GROUP BY day, type, path, target, referrer, country, device`,
    )
      .bind(since)
      .all<Group>(),
    env.DB.prepare(
      `SELECT day, COUNT(DISTINCT visitor) AS count
       FROM events WHERE day >= ? AND type = 'view' GROUP BY day`,
    )
      .bind(since)
      .all<{ day: string; count: number }>(),
    env.DB.prepare("SELECT type, count FROM totals").all<{ type: string; count: number }>(),
  ]);

  const views = groups.results.filter((group) => group.type === "view");
  const clicks = groups.results.filter((group) => group.type === "click");
  const period = (first: string) => ({
    views: sumSince(views, first),
    visitors: sumSince(visitors.results, first),
    clicks: sumSince(clicks, first),
  });
  const total = (type: string) => totals.results.find((row) => row.type === type)?.count ?? 0;

  return {
    generated_at: now.toISOString(),
    today: period(today),
    last_7_days: period(daysBefore(today, 6)),
    last_30_days: period(since),
    all_time: { views: total("view"), clicks: total("click") },
    top_pages: top(views, "path"),
    top_referrers: top(views, "referrer"),
    countries: top(views, "country"),
    devices: top(views, "device"),
    clicks: top(clicks, "target"),
  };
}

function sumSince(rows: { day: string; count: number }[], first: string): number {
  return rows.reduce((sum, row) => (row.day >= first ? sum + row.count : sum), 0);
}

function top(groups: Group[], key: "path" | "target" | "referrer" | "country" | "device") {
  const counts = new Map<string, number>();
  for (const group of groups) {
    const name = group[key];
    if (name !== null) counts.set(name, (counts.get(name) ?? 0) + group.count);
  }
  return [...counts]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, TOP);
}
