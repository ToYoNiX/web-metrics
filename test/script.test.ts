import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

const source = await readFile(new URL("../public/w.js", import.meta.url), "utf8");

type Listener = (event: unknown) => void;

/** Runs the script in a small fake browser and records what it sends. */
function open(
  address: string,
  { hostname = "toyonix.github.io", referrer = "", prerendering = false, failing = false } = {},
) {
  const listeners = new Map<string, Listener[]>();
  const sent: { url: string; body: unknown; options: Record<string, unknown> }[] = [];
  const on = (type: string, listener: Listener) => {
    listeners.set(type, [...(listeners.get(type) ?? []), listener]);
  };
  const { pathname, search } = new URL(address, "https://toyonix.github.io");
  const location = { hostname, pathname, search, origin: "https://toyonix.github.io" };
  const document = {
    currentScript: { src: "https://metrics.test/w.js" },
    referrer,
    prerendering,
    addEventListener: on,
  };
  const history = {
    pushState(_state: unknown, _title: string, url?: string) {
      if (url) location.pathname = new URL(url, "https://toyonix.github.io").pathname;
      return "original result";
    },
  };
  const window: Record<string, unknown> = {
    location,
    document,
    history,
    URL,
    URLSearchParams,
    addEventListener: on,
    fetch(url: string, { body, ...options }: { body: string }) {
      if (failing) throw new Error("blocked");
      sent.push({ url, body: JSON.parse(body), options });
      return Promise.reject(new Error("offline"));
    },
  };
  window.window = window;
  const run = () => runInNewContext(source, window);
  run();

  return {
    run,
    sent,
    document,
    bodies: () => sent.map((request) => request.body),
    emit: (type: string, event: unknown = {}) => listeners.get(type)?.forEach((listener) => listener(event)),
    push: (url?: string) => history.pushState(null, "", url),
    back(to: string) {
      location.pathname = to;
      listeners.get("popstate")?.forEach((listener) => listener({}));
    },
  };
}

/** An element inside a link marked with data-metric, or not inside one. */
const inside = (metric: string | null) => ({
  closest: (selector: string) =>
    selector === "[data-metric]" && metric !== null ? { getAttribute: () => metric } : null,
});

test("sends a view when the page opens", () => {
  const page = open("/notes/", { referrer: "https://www.google.com/" });
  assert.equal(page.sent.length, 1);
  assert.equal(page.sent[0]?.url, "https://metrics.test/collect");
  assert.deepEqual(page.sent[0]?.body, {
    type: "view",
    path: "/notes/",
    referrer: "https://www.google.com/",
  });
});

test("survives leaving the page, and sends no cookies", () => {
  const { method, keepalive, credentials, mode } = open("/").sent[0]!.options;
  assert.deepEqual(
    { method, keepalive, credentials, mode },
    { method: "POST", keepalive: true, credentials: "omit", mode: "no-cors" },
  );
});

test("sends the link's utm_source, only for the page it opened", () => {
  const page = open("/notes/?utm_source=cv&utm_medium=pdf");
  page.push("/notes/homelab/?utm_source=cv");
  assert.deepEqual(page.bodies(), [
    { type: "view", path: "/notes/", source: "cv" },
    { type: "view", path: "/notes/homelab/", referrer: "https://toyonix.github.io" },
  ]);
});

test("sends a view for in-app navigation, marked as coming from the site itself", () => {
  const page = open("/notes/", { referrer: "https://www.google.com/" });
  assert.equal(page.push("/notes/homelab/"), "original result");
  page.back("/notes/");
  assert.deepEqual(page.bodies().slice(1), [
    { type: "view", path: "/notes/homelab/", referrer: "https://toyonix.github.io" },
    { type: "view", path: "/notes/", referrer: "https://toyonix.github.io" },
  ]);
});

test("ignores navigation that stays on the same page", () => {
  const page = open("/");
  page.push("/#contact");
  page.push("/?tab=2");
  page.push();
  page.back("/");
  assert.equal(page.sent.length, 1);
});

test("counts a page the browser restores from memory, but not twice on a normal load", () => {
  const page = open("/");
  page.emit("pageshow", { persisted: false });
  assert.equal(page.sent.length, 1);
  page.emit("pageshow", { persisted: true });
  assert.equal(page.sent.length, 2);
});

test("waits until a prerendered page is really shown", () => {
  const page = open("/", { prerendering: true });
  assert.equal(page.sent.length, 0);
  page.document.prerendering = false;
  page.emit("prerenderingchange");
  assert.equal(page.sent.length, 1);
});

test("sends clicks on marked links only, including middle clicks", () => {
  const page = open("/");
  page.emit("click", { target: inside("cv") });
  page.emit("auxclick", { target: inside("github"), button: 1 });
  page.emit("auxclick", { target: inside("github"), button: 2 });
  page.emit("click", { target: inside(null) });
  page.emit("click", { target: {} });
  assert.deepEqual(page.bodies().slice(1), [
    { type: "click", path: "/", target: "cv" },
    { type: "click", path: "/", target: "github" },
  ]);
});

test("does nothing in local development", () => {
  for (const hostname of ["localhost", "127.0.0.1", "[::1]"]) {
    assert.equal(open("/", { hostname }).sent.length, 0, hostname);
  }
});

test("counts once when loaded twice", () => {
  const page = open("/");
  page.run();
  page.push("/notes/");
  assert.equal(page.sent.length, 2);
});

test("never breaks the page when sending fails", () => {
  const page = open("/", { failing: true });
  assert.equal(page.push("/notes/"), "original result");
  page.emit("click", { target: inside("cv") });
});
