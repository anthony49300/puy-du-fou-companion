// Serves site/ as published (pages at the root) with frozen data and a frozen clock: never live data.
const fs = require("fs");
const http = require("http");
const path = require("path");
const { AxeBuilder } = require("@axe-core/playwright");
const base = require("@playwright/test");
const { legacyPage } = require("../../scripts/build_site");

const ROOT = path.join(__dirname, "..", "..");
const FIXTURES = path.join(__dirname, "fixtures");
const CHART_JS = path.join(ROOT, "node_modules", "chart.js", "dist", "chart.umd.min.js");
const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json",
  ".svg": "image/svg+xml", ".woff2": "font/woff2",
};

// `layers`: fixture folders, the first one holding the file wins.
// `missing`: data files deliberately absent.
const DAYS = {
  open: { now: "2026-12-29T14:20:00+01:00", layers: ["open"] },
  closed: { now: "2026-11-10T14:20:00+01:00", layers: ["closed", "open"] },
  "off-season": { now: "2027-01-04T14:20:00+01:00", layers: ["off-season", "open"] },
  empty: { now: "2026-12-29T14:20:00+01:00", layers: ["empty", "open"] },
  missing: { now: "2026-12-29T14:20:00+01:00", layers: ["open"], missing: ["today.json"] },
};

function resolveFile(url) {
  const [, day, ...rest] = decodeURIComponent(new URL(url, "http://x").pathname).split("/");
  if (!DAYS[day] || rest.includes("..")) return null;
  if (rest[0] !== "data") return path.join(ROOT, "site", ...rest, rest[rest.length - 1] ? "" : "index.html");
  const name = rest.slice(2).join("/");
  if ((DAYS[day].missing || []).includes(name)) return null;
  return DAYS[day].layers.map((l) => path.join(FIXTURES, l, name)).find((f) => fs.existsSync(f)) || null;
}

const test = base.test.extend({
  origin: [async ({}, use) => {
    const server = http.createServer((req, res) => {
      const legacy = /^\/[^/]+\/site\/([\w-]+\.html)?(\?|$)/.exec(req.url);
      if (legacy) {
        res.writeHead(200, { "Content-Type": TYPES[".html"] });
        res.end(legacyPage(legacy[1] || "index.html"));
        return;
      }
      const file = resolveFile(req.url);
      fs.readFile(file || "", (err, content) => {
        res.writeHead(err ? 404 : 200, { "Content-Type": TYPES[path.extname(file || "")] || "text/plain", "Cache-Control": "no-store" });
        res.end(err ? "" : content);
      });
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    await use("http://127.0.0.1:" + server.address().port);
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }, { scope: "worker" }],

  // `visit(day, "index.html")` opens a page; `problems` collects what went wrong.
  problems: async ({}, use) => { await use([]); },
  visit: async ({ page, origin, problems }, use) => {
    let day = null;
    page.on("pageerror", (err) => problems.push("page error: " + err.message));
    page.on("requestfailed", (req) => {
      // Leaving a page cancels its pending requests.
      if (req.failure().errorText !== "net::ERR_ABORTED") problems.push("request failed: " + req.url());
    });
    page.on("response", (res) => {
      const name = res.url().split("/data/json/")[1];
      if (res.status() >= 400 && !(DAYS[day].missing || []).includes(name)) problems.push(res.status() + ": " + res.url());
    });
    await page.route((url) => url.origin !== origin, (route) => {
      if (/\/chart\.js@4\.5\.1\/dist\/chart\.umd\.min\.js$/.test(route.request().url())) {
        return route.fulfill({ path: CHART_JS, contentType: "text/javascript", headers: { "Access-Control-Allow-Origin": "*" } });
      }
      problems.push("external request: " + route.request().url());
      return route.abort();
    });
    await use(async (nextDay, target) => {
      if (day !== nextDay) await page.clock.setFixedTime(new Date(DAYS[nextDay].now));
      day = nextDay;
      await page.goto(`${origin}/${day}/${target}`, { waitUntil: "networkidle" });
    });
  },
});

// Critical and serious accessibility violations, one line each.
async function accessibilityProblems(page) {
  const { violations } = await new AxeBuilder({ page }).analyze();
  return violations
    .filter((v) => v.impact === "critical" || v.impact === "serious")
    .map((v) => `${v.id} (${v.impact}): ` + v.nodes.map((n) => n.target.join(" ")).join(", "));
}

const seedCarnet = (page, carnet) => page.addInitScript((value) => {
  if (!localStorage.getItem("pdf-carnet-v1")) localStorage.setItem("pdf-carnet-v1", value);
}, JSON.stringify(carnet));

const PAGES = fs.readdirSync(path.join(ROOT, "site")).filter((f) => f.endsWith(".html"));

module.exports = { accessibilityProblems, seedCarnet, test, expect: base.expect, DAYS: Object.keys(DAYS), PAGES };
