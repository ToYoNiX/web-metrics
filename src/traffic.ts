import { isAuthorized } from "./auth.ts";
import { dayIn, daysBefore } from "./days.ts";
import type { Env } from "./index.ts";

const MAX_ROWS = 200;

interface Range {
  /** The first moment (seconds) and first day included. */
  since: number;
  firstDay: string;
  /** SQL that names the step an event belongs to, and the names of all steps in order. */
  step: string;
  steps: string[];
}

const times = (count: number, size: number, at: number): Range => {
  const since = at - (at % size) - (count - 1) * size;
  return {
    since,
    firstDay: "",
    step: `strftime('%Y-%m-%dT%H:%M:%S.000Z', at - at % ${size}, 'unixepoch')`,
    steps: Array.from({ length: count }, (_, index) => new Date((since + index * size) * 1000).toISOString()),
  };
};

const days = (count: number, today: string): Range => {
  const steps = Array.from({ length: count }, (_, index) => daysBefore(today, count - 1 - index));
  return { since: 0, firstDay: steps[0]!, step: "day", steps };
};

const months = (count: number, today: string): Range => {
  const [year, month] = today.split("-").map(Number) as [number, number];
  const steps = Array.from({ length: count }, (_, index) =>
    new Date(Date.UTC(year, month - count + index, 1)).toISOString().slice(0, 7),
  );
  return { since: 0, firstDay: `${steps[0]}-01`, step: "substr(day, 1, 7)", steps };
};

function rangeFor(name: string | null, timeZone: string, now: Date): Range | undefined {
  const at = Math.floor(now.getTime() / 1000);
  const today = dayIn(timeZone, now);
  const short = (range: Range) => ({ ...range, firstDay: dayIn(timeZone, new Date(range.since * 1000)) });
  if (name === "hour") return short(times(12, 5 * 60, at));
  if (name === "day") return short(times(24, 60 * 60, at));
  if (name === "week") return days(7, today);
  if (name === "month") return days(30, today);
  if (name === "year") return months(12, today);
  return undefined;
}

export async function traffic(request: Request, env: Env, now: Date): Promise<Response> {
  if (!(await isAuthorized(request, env.STATS_TOKEN))) return new Response("Unauthorized", { status: 401 });
  const name = new URL(request.url).searchParams.get("range");
  const range = rangeFor(name, env.TIMEZONE, now);
  if (!range) return new Response("Unknown range", { status: 400 });

  // `day` has the index, so it keeps the number of rows read small.
  const inRange = "day >= ? AND at >= ?";
  const query = (sql: string) => env.DB.prepare(sql).bind(range.firstDay, range.since);
  const counts = `COUNT(CASE WHEN type = 'view' THEN 1 END) AS views,
    COUNT(DISTINCT CASE WHEN type = 'view' THEN visitor END) AS visitors,
    COUNT(CASE WHEN type = 'click' THEN 1 END) AS clicks`;
  const list = (column: string, type: string, where = `${column} IS NOT NULL`) =>
    query(
      `SELECT ${column} AS name, COUNT(*) AS count FROM events
       WHERE ${inRange} AND type = '${type}' AND ${where}
       GROUP BY name ORDER BY count DESC, name LIMIT 10`,
    );

  const [totals, series, pages, referrers, countries, devices, clicks] = (
    await env.DB.batch<Record<string, string | number>>([
      query(`SELECT ${counts} FROM events WHERE ${inRange}`),
      query(
        `SELECT ${range.step} AS start, COUNT(*) AS views FROM events
         WHERE ${inRange} AND type = 'view' GROUP BY start`,
      ),
      query(
        `SELECT path, ${counts} FROM events WHERE ${inRange}
         GROUP BY path ORDER BY views DESC, path LIMIT ${MAX_ROWS}`,
      ),
      // Null is a visit from an unknown place, and empty is a move inside the site.
      list("referrer", "view", "referrer IS NOT ''"),
      list("country", "view"),
      list("device", "view"),
      list("target", "click"),
    ])
  ).map((result) => result.results);

  const views = new Map(series?.map((row) => [row.start, row.views]));
  return Response.json(
    {
      range: name,
      time_zone: env.TIMEZONE,
      generated_at: now.toISOString(),
      totals: totals?.[0],
      series: range.steps.map((start) => ({ start, views: views.get(start) ?? 0 })),
      pages,
      referrers,
      countries,
      devices,
      clicks,
    },
    { headers: { "cache-control": "no-store" } },
  );
}
