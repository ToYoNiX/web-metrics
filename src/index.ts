import { collect } from "./collect.ts";
import { stats } from "./stats.ts";

export interface Env {
  DB: D1Database;
  ALLOWED_ORIGINS: string;
  TIMEZONE: string;
  /** Secret. Without it, /stats refuses everyone. */
  STATS_TOKEN?: string;
}

export async function handle(request: Request, env: Env, now: Date): Promise<Response> {
  const route = `${request.method} ${new URL(request.url).pathname}`;
  if (route === "POST /collect") return collect(request, env, now);
  if (route === "GET /stats") return stats(request, env, now);
  return new Response("Not found", { status: 404 });
}

export default {
  fetch: (request: Request, env: Env) => handle(request, env, new Date()),
};
