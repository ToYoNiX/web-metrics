// Sends page views, and clicks on links marked with data-metric, to the Worker this file came from.
// Source and setup: https://github.com/ToYoNiX/web-metrics
(() => {
  const script = document.currentScript;
  if (!script || window.__webMetrics) return;
  window.__webMetrics = true;
  if (/^(localhost|127\.|\[::1\])/.test(location.hostname)) return;

  const endpoint = new URL("/collect", script.src).href;
  let viewed;

  // Statistics must never break the page, so every failure is ignored.
  const send = (event) => {
    try {
      fetch(endpoint, {
        method: "POST",
        body: JSON.stringify(event),
        keepalive: true,
        credentials: "omit",
        mode: "no-cors",
      }).catch(() => {});
    } catch {}
  };

  const view = (from) => {
    viewed = location.pathname;
    send({ type: "view", path: viewed, ...from });
  };
  // Our own address as the referrer tells the Worker that this isn't a new visit.
  const inside = { referrer: location.origin };
  const viewIfMoved = () => {
    if (location.pathname !== viewed) view(inside);
  };

  const start = () => {
    view({
      referrer: document.referrer || undefined,
      source: new URLSearchParams(location.search).get("utm_source") || undefined,
    });
    // In-app navigation doesn't reload the page.
    const pushState = history.pushState;
    history.pushState = function (...args) {
      const result = pushState.apply(this, args);
      viewIfMoved();
      return result;
    };
    addEventListener("popstate", viewIfMoved);
    // Pages the browser restores from memory don't run scripts again.
    addEventListener("pageshow", (event) => {
      if (event.persisted) view(inside);
    });
  };
  if (document.prerendering) document.addEventListener("prerenderingchange", start, { once: true });
  else start();

  const click = (event) => {
    const link = event.target?.closest?.("[data-metric]");
    if (link) send({ type: "click", path: location.pathname, target: link.getAttribute("data-metric") });
  };
  document.addEventListener("click", click, true);
  document.addEventListener("auxclick", (event) => event.button === 1 && click(event), true);
})();
