const path = require("path");
const { AxeBuilder } = require("@axe-core/playwright");
const { test, expect, DAYS, PAGES } = require("./site");

const WIDTHS = [360, 390, 1100, 1440];
const AXE_WIDTHS = [390, 1440]; // one per layout
const THEMES = ["light", "dark"];
const DESKTOP = 1100;
const SHOTS = path.join(__dirname, "screenshots");

function layoutProblems(desktop) {
  const found = [];
  const root = document.documentElement;
  if (root.scrollWidth > window.innerWidth) found.push("horizontal scroll: " + root.scrollWidth + " > " + window.innerWidth);
  if (desktop) {
    document.querySelectorAll(".main-nav a, .main-nav button").forEach((el) => {
      if (!el.offsetWidth) return;
      const range = document.createRange();
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      const lines = [];
      while (walker.nextNode()) {
        if (!walker.currentNode.data.trim()) continue;
        range.selectNodeContents(walker.currentNode);
        [...range.getClientRects()].forEach((r) => { if (r.width) lines.push(r); });
      }
      if (lines.some((r) => r.top >= lines[0].bottom - 1)) found.push("navigation label on two lines: " + el.textContent.trim());
    });
  }
  return found;
}

for (const day of DAYS) {
  for (const file of PAGES) {
    for (const theme of THEMES) {
      test(`${day}: ${file}, ${theme}`, async ({ page, visit, problems }) => {
        await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
        for (const width of WIDTHS) {
          await page.setViewportSize({ width, height: width < DESKTOP ? 844 : 900 });
          await visit(day, file);
          expect.soft(await page.evaluate(layoutProblems, width >= DESKTOP), `${width}px`).toEqual([]);
          expect.soft(problems.splice(0), `${width}px`).toEqual([]);
          const shot = `${file.replace(".html", "")}-${width}-${theme}.jpg`;
          await page.screenshot({ path: path.join(SHOTS, day, shot), fullPage: true, type: "jpeg", quality: 70 });
          if (!AXE_WIDTHS.includes(width)) continue;
          const { violations } = await new AxeBuilder({ page }).analyze();
          const blocking = violations
            .filter((v) => v.impact === "critical" || v.impact === "serious")
            .map((v) => `${v.id} (${v.impact}): ` + v.nodes.map((n) => n.target.join(" ")).join(", "));
          expect.soft(blocking, `accessibility, ${width}px`).toEqual([]);
        }
      });
    }
  }
}
