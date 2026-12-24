import { readFile } from "node:fs/promises";
import { getPlatformProxy } from "wrangler";
import { handle, type Env } from "../src/index.ts";

export const SITE = "https://toyonix.github.io";
export const FIREFOX = "Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0";
export const PHONE = "Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 Chrome/143.0 Mobile Safari/537.36";
export const TOKEN = "test-token";

/** A real local D1 database, in memory, with the migrations applied. */
export async function createApp() {
  const proxy = await getPlatformProxy<Env>({ persist: false });
  const env: Env = { ...proxy.env, STATS_TOKEN: TOKEN };
  const sql = await readFile(new URL("../migrations/0001_init.sql", import.meta.url), "utf8");
  await env.DB.batch(
    sql
      .split(";")
      .filter((part) => part.trim())
      .map((part) => env.DB.prepare(part)),
  );

  return {
    env,
    dispose: () => proxy.dispose(),
    async reset() {
      await env.DB.batch(
        ["events", "totals", "salts", "stats_cache"].map((table) => env.DB.prepare(`DELETE FROM ${table}`)),
      );
    },
    async events() {
      const { results } = await env.DB.prepare("SELECT * FROM events ORDER BY id").all<
        Record<string, unknown>
      >();
      return results;
    },
    collect(
      body: unknown,
      {
        now = new Date("2026-12-24T12:00:00Z"),
        ip = "203.0.113.7",
        userAgent = FIREFOX,
        origin = SITE,
        country = "EG",
      } = {},
    ) {
      const request = new Request("https://metrics.test/collect", {
        method: "POST",
        headers: { origin, "user-agent": userAgent, "cf-connecting-ip": ip },
        body: typeof body === "string" ? body : JSON.stringify(body),
      });
      Object.defineProperty(request, "cf", { value: { country } });
      return handle(request, env, now);
    },
    stats({ now = new Date("2026-12-24T12:00:00Z"), token = TOKEN as string | null } = {}) {
      const headers: Record<string, string> = token === null ? {} : { authorization: `Bearer ${token}` };
      return handle(new Request("https://metrics.test/stats", { headers }), env, now);
    },
  };
}
