const $ = (id) => document.getElementById(id);
const number = new Intl.NumberFormat("en");
const countryNames = new Intl.DisplayNames(["en"], { type: "region" });

const TITLES = {
  hour: "Views, every 5 minutes",
  day: "Views per hour",
  week: "Views per day",
  month: "Views per day",
  year: "Views per month",
};
const BUTTONS = { cv: "CV", whatsapp: "WhatsApp", email: "Email", linkedin: "LinkedIn", github: "GitHub" };

function element(tag, className, ...children) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children);
  return node;
}

function show(section, message = "") {
  $("login").hidden = section !== "login";
  $("dashboard").hidden = section !== "dashboard";
  $("logout").hidden = section !== "dashboard";
  $("message").hidden = !message;
  $("message").textContent = message;
}

/* ---- loading ---- */

let request;
let range = "week";

async function load() {
  request?.abort();
  const current = (request = new AbortController());
  for (const button of $("ranges").children) {
    button.dataset.state = button.value === range ? "on" : "off";
    button.ariaPressed = String(button.value === range);
  }
  $("results").classList.add("loading");
  try {
    const response = await fetch(`/traffic?range=${range}`, { signal: current.signal });
    if (response.status === 401) return show("login");
    if (!response.ok) throw new Error(`The server answered ${response.status}`);
    const data = await response.json();
    show("dashboard");
    render(data);
  } catch (error) {
    if (current.signal.aborted) return;
    show("dashboard", `Couldn't load the numbers. ${error.message}. Try Refresh.`);
  } finally {
    if (request === current) $("results").classList.remove("loading");
  }
}

$("login").addEventListener("submit", async (event) => {
  event.preventDefault();
  try {
    const response = await fetch("/login", { method: "POST", body: $("token").value });
    if (response.status === 401) return show("login", "That token isn't right.");
    if (!response.ok) throw new Error();
    $("token").value = "";
    await load();
  } catch {
    show("login", "Couldn't reach the server. Try again.");
  }
});
$("logout").addEventListener("click", async () => {
  try {
    const response = await fetch("/logout", { method: "POST" });
    if (!response.ok) throw new Error();
    location.reload();
  } catch {
    show("dashboard", "Couldn't log out. Try again.");
  }
});
$("ranges").addEventListener("click", (event) => {
  if (!event.target.value) return;
  range = event.target.value;
  load();
});
$("refresh").addEventListener("click", load);

/* ---- rendering ---- */

function render(data) {
  $("views").textContent = number.format(data.totals.views);
  $("visitors").textContent = number.format(data.totals.visitors);
  $("clicks-total").textContent = number.format(data.totals.clicks);
  const time = new Intl.DateTimeFormat("en", { timeStyle: "short", timeZone: data.time_zone });
  $("updated").textContent = `Updated ${time.format(new Date(data.generated_at))}`;

  renderChart(data);
  renderRows(
    "pages",
    data.pages.map((page) => [page.path, page.views, page.visitors, page.clicks]),
    "No visits in this time range",
    "path",
  );
  renderList("referrers", data.referrers, "No visits", (name) => name ?? "Direct or unknown");
  renderList("clicks", data.clicks, "No clicks", (name) => BUTTONS[name] ?? name);
  renderList("countries", data.countries, "No views", (name) => {
    try {
      return countryNames.of(name);
    } catch {
      return name;
    }
  });
  renderList("devices", data.devices, "No views", (name) => name[0].toUpperCase() + name.slice(1));
}

/** Fills a table: a name, then its numbers. */
function renderRows(id, rows, empty, className = "") {
  const nodes = rows.map(([name, ...counts]) =>
    element(
      "tr",
      "",
      element("td", className, name),
      ...counts.map((count) => element("td", "number", number.format(count))),
    ),
  );
  if (!nodes.length) {
    const cell = element("td", "tx-muted", empty);
    cell.colSpan = 4;
    nodes.push(element("tr", "", cell));
  }
  $(id).replaceChildren(...nodes);
}

function renderList(id, items, empty, label = (name) => name) {
  renderRows(
    id,
    items.map(({ name, count }) => [label(name), count]),
    empty,
  );
}

/* ---- chart ---- */

let steps = [];
let active = -1;

/** Short names for the axis, and full ones for the tooltip and the table. */
function formatters({ range, time_zone: timeZone }) {
  const format = (options, zone) => {
    const formatter = new Intl.DateTimeFormat("en", { ...options, timeZone: zone });
    return (start) => formatter.format(new Date(start));
  };
  if (range === "hour" || range === "day") {
    const time = { hour: "numeric", minute: "2-digit" };
    return [
      format(range === "day" ? { hour: "numeric" } : time, timeZone),
      format({ weekday: "short", ...time }, timeZone),
    ];
  }
  // Days and months are already in the right time zone.
  if (range === "year")
    return [format({ month: "short" }, "UTC"), format({ month: "long", year: "numeric" }, "UTC")];
  const full = format({ weekday: "short", month: "short", day: "numeric" }, "UTC");
  return [
    range === "week"
      ? format({ weekday: "short" }, "UTC")
      : format({ month: "short", day: "numeric" }, "UTC"),
    full,
  ];
}

/** A round step that gives the axis at most 4 lines above zero. */
function axisStep(max) {
  const size = 10 ** Math.floor(Math.log10(Math.max(max, 1)));
  return [0.25, 0.5, 1, 2, 2.5, 5]
    .map((part) => part * size)
    .find((step) => Number.isInteger(step) && step * 4 >= max);
}

function renderChart(data) {
  const [short, full] = formatters(data);
  const highest = Math.max(...data.series.map((step) => step.views));
  const gap = axisStep(highest);
  const top = Math.max(1, Math.ceil(highest / gap)) * gap;
  steps = data.series.map((step) => ({ views: step.views, name: full(step.start) }));
  select(-1);

  $("chart-title").textContent = TITLES[data.range];
  $("axis").replaceChildren(
    ...Array.from({ length: top / gap + 1 }, (_, index) => {
      const line = element("span", "", element("b", "", number.format(index * gap)));
      line.style.bottom = `${((index * gap) / top) * 100}%`;
      return line;
    }),
  );
  $("plot").replaceChildren(
    ...data.series.map(({ views }) => {
      const step = element("div", "step");
      if (views) {
        const bar = element("div", "bar");
        bar.style.height = `max(2px, ${(views / top) * 100}%)`;
        step.append(bar);
      }
      return step;
    }),
  );
  const every = Math.ceil(data.series.length / (innerWidth < 640 ? 4 : 8));
  $("labels").replaceChildren(
    ...data.series.map(({ start }, index) =>
      (data.series.length - 1 - index) % every
        ? element("span")
        : element("span", "", element("b", "", short(start))),
    ),
  );
  renderRows(
    "series",
    steps.map((step) => [step.name, step.views]),
    "",
  );
}

function select(index) {
  $("plot").children[active]?.classList.remove("active");
  active = index;
  const tip = $("chart-tip");
  const step = steps[index];
  tip.hidden = !step;
  if (!step) return;
  const column = $("plot").children[index];
  column.classList.add("active");
  const count = `${number.format(step.views)} ${step.views === 1 ? "view" : "views"}`;
  tip.replaceChildren(element("strong", "", count), ` ${step.name}`);
  const middle = $("plot").offsetLeft + column.offsetLeft + column.offsetWidth / 2;
  const left = middle - tip.offsetWidth / 2;
  tip.style.left = `${Math.max(0, Math.min(left, $("chart").clientWidth - tip.offsetWidth))}px`;
}

$("plot").addEventListener("pointermove", (event) => {
  const box = $("plot").getBoundingClientRect();
  const index = Math.floor(((event.clientX - box.left) / box.width) * steps.length);
  select(Math.max(0, Math.min(index, steps.length - 1)));
});
$("plot").addEventListener("pointerleave", () => select(-1));
$("chart").addEventListener("focus", () => {
  if ($("chart").matches(":focus-visible")) select(steps.length - 1);
});
$("chart").addEventListener("blur", () => select(-1));
$("chart").addEventListener("keydown", (event) => {
  const move = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
  if (event.key === "Escape") select(-1);
  if (!move) return;
  event.preventDefault();
  select(Math.max(0, Math.min((active < 0 ? steps.length : active) + move, steps.length - 1)));
});

load();
