import { createRequire } from "node:module";
const require = createRequire("/Users/jonas/.t3/projects/supplier-intelligence/package.json");
const { chromium } = require("playwright");
const [file, outDir, only] = process.argv.slice(2);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
const logs = [];
page.on("console", (m) => (m.type() === "error" || m.type() === "warning" || m.type() === "assert") && logs.push(m.text()));
page.on("pageerror", (e) => logs.push("pageerror " + e.message));
for (const c of ["frost", "graphite", "shop"]) for (const t of ["light", "dark"]) {
  if (only && !`${c}-${t}`.includes(only)) continue;
  await page.goto(`file://${file}?c=${c}&t=${t}&chrome=0`);
  await page.waitForTimeout(1800);
  await page.screenshot({ path: `${outDir}/${c}-${t}.png` });
}
console.log(logs.join("\n") || "no console errors");
await browser.close();
