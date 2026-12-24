import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { PHONE, SITE, createApp } from "./helpers.ts";

let app: Awaited<ReturnType<typeof createApp>>;
before(async () => {
  app = await createApp();
});
beforeEach(() => app.reset());
after(() => app.dispose());

test("saves a view", async () => {
  const response = await app.collect({
    type: "view",
    path: "/notes/",
    referrer: "https://www.google.com/search?q=x",
  });
  assert.equal(response.status, 204);
  assert.equal(response.headers.get("access-control-allow-origin"), SITE);
  const [event] = await app.events();
  assert.ok(event);
  const { id: _id, visitor, ...rest } = event;
  assert.match(String(visitor), /^[0-9a-f]{16}$/);
  assert.deepEqual(rest, {
    at: Date.parse("2026-12-24T12:00:00Z") / 1000,
    day: "2026-12-24",
    type: "view",
    path: "/notes/",
    target: null,
    referrer: "www.google.com",
    country: "EG",
    device: "desktop",
  });
});

test("saves a click with its target", async () => {
  await app.collect({ type: "click", path: "/", target: "cv" }, { userAgent: PHONE });
  const [event] = await app.events();
  assert.equal(event?.type, "click");
  assert.equal(event?.target, "cv");
  assert.equal(event?.device, "mobile");
});

test("drops query strings and hashes from paths", async () => {
  await app.collect({ type: "view", path: "/notes/?email=someone@example.com#top" });
  assert.equal((await app.events())[0]?.path, "/notes/");
});

test("marks moves inside our own sites with an empty referrer", async () => {
  await app.collect({ type: "view", path: "/", referrer: `${SITE}/notes/` });
  assert.equal((await app.events())[0]?.referrer, "");
});

test("uses the configured time zone for the day", async () => {
  await app.collect({ type: "view", path: "/" }, { now: new Date("2026-12-24T22:30:00Z") });
  assert.equal((await app.events())[0]?.day, "2026-12-25");
});

test("a visitor keeps the same id for a day, then gets a new one", async () => {
  const view = { type: "view", path: "/" };
  await app.collect(view);
  await app.collect(view, { now: new Date("2026-12-24T15:00:00Z") });
  await app.collect(view, { ip: "203.0.113.8" });
  await app.collect(view, { now: new Date("2026-12-25T12:00:00Z") });
  const [first, sameDay, otherPerson, nextDay] = (await app.events()).map((event) => event.visitor);
  assert.equal(sameDay, first);
  assert.notEqual(otherPerson, first);
  assert.notEqual(nextDay, first);
});

test("never stores the IP address, and forgets old salts", async () => {
  await app.collect({ type: "view", path: "/" });
  await app.collect({ type: "view", path: "/" }, { now: new Date("2026-12-25T12:00:00Z") });
  assert.ok(!JSON.stringify(await app.events()).includes("203.0.113.7"));
  const { results } = await app.env.DB.prepare("SELECT day FROM salts").all();
  assert.deepEqual(results, [{ day: "2026-12-25" }]);
});

test("quietly skips bots", async () => {
  for (const userAgent of [
    "Mozilla/5.0 (compatible; Googlebot/2.1)",
    "curl/8.5.0",
    "HeadlessChrome/143.0",
    "",
  ]) {
    assert.equal((await app.collect({ type: "view", path: "/" }, { userAgent })).status, 204);
  }
  assert.equal((await app.events()).length, 0);
});

test("refuses other origins", async () => {
  const response = await app.collect({ type: "view", path: "/" }, { origin: "https://evil.example" });
  assert.equal(response.status, 403);
  assert.equal((await app.events()).length, 0);
});

test("refuses malformed events", async () => {
  const bad = [
    "not json",
    "null",
    { type: "purchase", path: "/" },
    { type: "view" },
    { type: "view", path: "notes" },
    { type: "view", path: `/${"a".repeat(400)}` },
    { type: "click", path: "/" },
    { type: "click", path: "/", target: "<script>" },
    { type: "view", path: "/", extra: "x".repeat(5000) },
  ];
  for (const body of bad) {
    assert.equal((await app.collect(body)).status, 400, JSON.stringify(body).slice(0, 60));
  }
  assert.equal((await app.events()).length, 0);
});

test("prefers the link's utm_source over the referrer, and tidies it", async () => {
  const referrer = "https://www.linkedin.com/in/someone";
  for (const source of ["cv", " My CV ", "LinkedIn-Post", "<b>no</b>", "x".repeat(60), "", 5]) {
    await app.collect({ type: "view", path: "/", referrer, source });
  }
  const names = (await app.events()).map((event) => event.referrer);
  const fallback = "www.linkedin.com";
  assert.deepEqual(names, ["cv", "my-cv", "linkedin-post", fallback, fallback, fallback, fallback]);
});
