import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { handle } from "../src/index.ts";
import { PHONE, createApp } from "./helpers.ts";

let app: Awaited<ReturnType<typeof createApp>>;
before(async () => {
  app = await createApp();
});
beforeEach(() => app.reset());
after(() => app.dispose());

test("needs the token", async () => {
  assert.equal((await app.stats({ token: null })).status, 401);
  assert.equal((await app.stats({ token: "wrong" })).status, 401);
  assert.equal((await app.stats()).status, 200);
});

test("stays closed when no token is configured", async () => {
  for (const authorization of ["Bearer ", "Bearer undefined"]) {
    const request = new Request("https://metrics.test/stats", { headers: { authorization } });
    const response = await handle(request, { ...app.env, STATS_TOKEN: undefined }, new Date());
    assert.equal(response.status, 401);
  }
});

test("is all zeros before the first visit", async () => {
  const stats = await (await app.stats()).json();
  assert.deepEqual(stats.today, { views: 0, visitors: 0, clicks: 0 });
  assert.deepEqual(stats.all_time, { views: 0, clicks: 0 });
  assert.deepEqual(stats.top_pages, []);
});

test("adds everything up", async () => {
  const on = (day: string) => ({ now: new Date(`${day}T12:00:00Z`) });
  const view = (path: string, referrer?: string) => ({ type: "view", path, referrer });
  await app.collect(view("/"), on("2026-10-01"));
  await app.collect(view("/"), on("2026-12-01"));
  await app.collect(view("/notes/"), on("2026-12-20"));
  await app.collect(view("/notes/", "https://news.ycombinator.com/"), on("2026-12-24"));
  await app.collect(view("/notes/"), on("2026-12-24"));
  await app.collect(view("/"), { ...on("2026-12-24"), ip: "203.0.113.8", userAgent: PHONE, country: "DE" });
  await app.collect({ type: "click", path: "/", target: "cv" }, on("2026-12-24"));

  const { generated_at: generatedAt, ...stats } = await (await app.stats()).json();
  assert.equal(generatedAt, "2026-12-24T12:00:00.000Z");
  assert.deepEqual(stats, {
    today: { views: 3, visitors: 2, clicks: 1 },
    last_7_days: { views: 4, visitors: 3, clicks: 1 },
    last_30_days: { views: 5, visitors: 4, clicks: 1 },
    all_time: { views: 6, clicks: 1 },
    top_pages: [
      { name: "/notes/", count: 3 },
      { name: "/", count: 2 },
    ],
    top_referrers: [{ name: "news.ycombinator.com", count: 1 }],
    countries: [
      { name: "EG", count: 4 },
      { name: "DE", count: 1 },
    ],
    devices: [
      { name: "desktop", count: 4 },
      { name: "mobile", count: 1 },
    ],
    clicks: [{ name: "cv", count: 1 }],
  });
});

test("reuses its answer for 15 minutes, to save database reads", async () => {
  const views = async (time: string) =>
    (await (await app.stats({ now: new Date(`2026-12-24T${time}Z`) })).json()).today.views;
  assert.equal(await views("12:00:00"), 0);
  await app.collect({ type: "view", path: "/" });
  assert.equal(await views("12:14:00"), 0);
  assert.equal(await views("12:15:00"), 1);
});

test("other addresses don't exist", async () => {
  assert.equal((await handle(new Request("https://metrics.test/"), app.env, new Date())).status, 404);
  assert.equal((await handle(new Request("https://metrics.test/collect"), app.env, new Date())).status, 404);
});
