import { dayIn } from "./days.ts";
import type { Env } from "./index.ts";
import { visitorId } from "./visitor.ts";

const MAX_BODY = 2048;
const PATH = /^\/[^\s?#]{0,299}$/;
const TARGET = /^[a-z0-9-]{1,32}$/;
const SOURCE = /^[a-z0-9][a-z0-9._-]{0,49}$/;
const BOT = /bot|crawl|spider|slurp|headless|lighthouse|preview|curl|wget|python|http-client/i;

interface Event {
  type: "view" | "click";
  path: string;
  target: string | null;
  /** Where the visit came from. Empty for moves inside our own sites, null when unknown. */
  referrer: string | null;
}

function parseEvent(body: string, origins: string[]): Event | null {
  if (body.length > MAX_BODY) return null;
  let value: unknown;
  try {
    value = JSON.parse(body);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null) return null;
  const { type, path, target, referrer, source } = value as Record<string, unknown>;
  if (type !== "view" && type !== "click") return null;
  if (typeof path !== "string") return null;
  const cleanPath = path.replace(/[?#].*$/s, "");
  if (!PATH.test(cleanPath)) return null;
  if (type === "click" && (typeof target !== "string" || !TARGET.test(target))) return null;
  return {
    type,
    path: cleanPath,
    target: type === "click" ? (target as string) : null,
    referrer: sourceName(source) ?? referrerHost(referrer, origins),
  };
}

/** Only the site's name: full referrer URLs can contain private details. */
function referrerHost(referrer: unknown, origins: string[]): string | null {
  if (typeof referrer !== "string" || !URL.canParse(referrer)) return null;
  const url = new URL(referrer);
  if (origins.includes(url.origin)) return "";
  return url.host.slice(0, 100) || null;
}

/** A link's utm_source, written the same way every time: "My CV" and "my-cv" are one source. */
function sourceName(source: unknown): string | null {
  if (typeof source !== "string") return null;
  const name = source.trim().toLowerCase().replace(/\s+/g, "-");
  return SOURCE.test(name) ? name : null;
}

function deviceOf(userAgent: string): string {
  if (/ipad|tablet/i.test(userAgent)) return "tablet";
  return /mobi/i.test(userAgent) ? "mobile" : "desktop";
}

export async function collect(request: Request, env: Env, now: Date): Promise<Response> {
  const origins = env.ALLOWED_ORIGINS.split(",").map((origin) => origin.trim());
  const origin = request.headers.get("origin") ?? "";
  if (!origins.includes(origin)) return new Response("Origin not allowed", { status: 403 });

  const headers = { "access-control-allow-origin": origin, vary: "Origin" };
  const userAgent = request.headers.get("user-agent") ?? "";
  if (!userAgent || BOT.test(userAgent)) return new Response(null, { status: 204, headers });

  const event = parseEvent(await request.text(), origins);
  if (!event) return new Response("Invalid event", { status: 400, headers });

  const day = dayIn(env.TIMEZONE, now);
  const ip = request.headers.get("cf-connecting-ip") ?? "";
  const visitor = await visitorId(env.DB, day, ip, userAgent);
  const country = (request as { cf?: { country?: string } }).cf?.country ?? null;

  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO events (at, day, type, path, target, referrer, country, device, visitor)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      Math.floor(now.getTime() / 1000),
      day,
      event.type,
      event.path,
      event.target,
      event.referrer,
      country,
      deviceOf(userAgent),
      visitor,
    ),
    env.DB.prepare(
      "INSERT INTO totals (type, count) VALUES (?, 1) ON CONFLICT (type) DO UPDATE SET count = count + 1",
    ).bind(event.type),
  ]);
  return new Response(null, { status: 204, headers });
}
