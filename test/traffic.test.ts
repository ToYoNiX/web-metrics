import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { handle } from "../src/index.ts";
import { PHONE, TOKEN, createApp } from "./helpers.ts";

const NOW = new Date("2026-12-24T12:34:00Z");

let app: Awaited<ReturnType<typeof createApp>>;
before(async () => {
  app = await createApp();
});
beforeEach(() => app.reset());
after(() => app.dispose());

const call = (method: string, path: string, init: RequestInit = {}, env = app.env) =>
  handle(new Request(`https://metrics.test${path}`, { method, ...init }), env, NOW);
const traffic = async (range: string) => {
  const response = await call("GET", `/traffic?range=${range}`, {
    headers: { authorization: `Bearer ${TOKEN}` },
  });
  assert.equal(response.status, 200);
  return response.json();
};
const view = (path: string, time: string, options = {}) =>
  app.collect({ type: "view", path }, { now: new Date(time), ...options });

test("logs in with the token, using a cookie scripts can't read", async () => {
  const response = await call("POST", "/login", { body: TOKEN });
  assert.equal(response.status, 204);
  const cookie = response.headers.get("set-cookie") ?? "";
  for (const flag of ["HttpOnly", "Secure", "SameSite=Strict", "Path=/"])
    assert.ok(cookie.includes(flag), flag);
  assert.ok(!cookie.includes(TOKEN), "the cookie must not contain the token");

  const session = cookie.split(";")[0]!;
  assert.equal(
    (await call("GET", "/traffic?range=day", { headers: { cookie: `a=b; ${session}` } })).status,
    200,
  );
  const newToken = { ...app.env, STATS_TOKEN: "replaced" };
  assert.equal(
    (await call("GET", "/traffic?range=day", { headers: { cookie: session } }, newToken)).status,
    401,
  );
});

test("refuses a wrong login, and everyone when no token is configured", async () => {
  const closed = { ...app.env, STATS_TOKEN: undefined };
  for (const [body, env] of [
    ["wrong", app.env],
    ["", app.env],
    ["", closed],
    ["undefined", closed],
  ] as const) {
    const response = await call("POST", "/login", { body }, env);
    assert.equal(response.status, 401);
    assert.equal(response.headers.get("set-cookie"), null);
  }
  assert.equal((await call("GET", "/traffic?range=day")).status, 401);
  assert.equal(
    (await call("GET", "/traffic?range=day", { headers: { cookie: "session=wrong" } })).status,
    401,
  );
});

test("logs out", async () => {
  const response = await call("POST", "/logout");
  assert.equal(response.status, 204);
  assert.match(response.headers.get("set-cookie") ?? "", /^session=;.*Max-Age=0/);
});

test("refuses unknown ranges", async () => {
  for (const query of ["", "?range=decade", "?range=toString"]) {
    const response = await call("GET", `/traffic${query}`, { headers: { authorization: `Bearer ${TOKEN}` } });
    assert.equal(response.status, 400, query);
  }
});

test("divides each range into even steps, including empty ones", async () => {
  const steps = async (range: string) => {
    const { series } = await traffic(range);
    return [series.length, series[0].start, series.at(-1).start];
  };
  assert.deepEqual(await steps("hour"), [12, "2026-12-24T11:35:00.000Z", "2026-12-24T12:30:00.000Z"]);
  assert.deepEqual(await steps("day"), [24, "2026-12-23T13:00:00.000Z", "2026-12-24T12:00:00.000Z"]);
  assert.deepEqual(await steps("week"), [7, "2026-12-18", "2026-12-24"]);
  assert.deepEqual(await steps("month"), [30, "2026-11-25", "2026-12-24"]);
  assert.deepEqual(await steps("year"), [12, "2026-01", "2026-12"]);
});

test("counts only what happened in the range", async () => {
  for (const time of [
    "2025-12-31T12:00:00Z",
    "2026-02-01T12:00:00Z",
    "2026-12-01T12:00:00Z",
    "2026-12-20T12:00:00Z",
    "2026-12-23T20:00:00Z",
    "2026-12-24T12:10:00Z",
  ])
    await view("/", time);
  for (const [range, views] of Object.entries({ hour: 1, day: 2, week: 3, month: 4, year: 5 })) {
    const result = await traffic(range);
    assert.equal(result.totals.views, views, range);
    const sum = result.series.reduce((total: number, step: { views: number }) => total + step.views, 0);
    assert.equal(sum, views, `${range} series`);
  }
});

test("adds up each page, and everything else", async () => {
  await view("/notes/", "2026-12-24T09:00:00Z");
  await view("/notes/", "2026-12-24T09:05:00Z");
  await view("/notes/", "2026-12-24T10:00:00Z", { ip: "203.0.113.8", userAgent: PHONE, country: "DE" });
  await view("/", "2026-12-24T10:00:00Z");
  await app.collect({ type: "click", path: "/", target: "cv" }, { now: new Date("2026-12-24T10:01:00Z") });

  const { series, ...result } = await traffic("day");
  assert.deepEqual(result, {
    range: "day",
    time_zone: "Africa/Cairo",
    generated_at: NOW.toISOString(),
    totals: { views: 4, visitors: 2, clicks: 1 },
    pages: [
      { path: "/notes/", views: 3, visitors: 2, clicks: 0 },
      { path: "/", views: 1, visitors: 1, clicks: 1 },
    ],
    referrers: [{ name: null, count: 4 }],
    countries: [
      { name: "EG", count: 3 },
      { name: "DE", count: 1 },
    ],
    devices: [
      { name: "desktop", count: 3 },
      { name: "mobile", count: 1 },
    ],
    clicks: [{ name: "cv", count: 1 }],
  });
  assert.deepEqual(
    series.filter((step: { views: number }) => step.views),
    [
      { start: "2026-12-24T09:00:00.000Z", views: 2 },
      { start: "2026-12-24T10:00:00.000Z", views: 2 },
    ],
  );
});

test("shows how visits started, leaving out moves inside the site", async () => {
  const now = new Date("2026-12-24T10:00:00Z");
  await app.collect({ type: "view", path: "/", source: "cv" }, { now });
  await app.collect({ type: "view", path: "/" }, { now });
  await app.collect({ type: "view", path: "/" }, { now });
  await app.collect({ type: "view", path: "/notes/", referrer: "https://toyonix.github.io/" }, { now });
  assert.deepEqual((await traffic("day")).referrers, [
    { name: null, count: 2 },
    { name: "cv", count: 1 },
  ]);
  assert.deepEqual((await (await app.stats()).json()).top_referrers, [{ name: "cv", count: 1 }]);
});
