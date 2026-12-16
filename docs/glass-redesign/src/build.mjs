import { build } from "esbuild";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
const out = process.argv[2];
const js = (await build({ entryPoints: ["page.js"], bundle: true, minify: true, format: "iife", write: false, jsx: "automatic", loader: { ".js": "jsx" }, define: { "process.env.NODE_ENV": '"production"' } })).outputFiles[0].text;
const font = (f) => readFileSync(`node_modules/geist/dist/fonts/${f}`).toString("base64");
const css = `@font-face{font-family:"Geist";src:url(data:font/woff2;base64,${font("geist-sans/Geist-Variable.woff2")}) format("woff2");font-weight:100 900}
@font-face{font-family:"Geist Mono";src:url(data:font/woff2;base64,${font("geist-mono/GeistMono-Variable.woff2")}) format("woff2");font-weight:100 900}
${readFileSync("base.css", "utf8")}
${readFileSync("concept.css", "utf8")}`;
mkdirSync(out.replace(/\/[^/]+$/, ""), { recursive: true });
writeFileSync(out, `<!DOCTYPE html><html lang="cs"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Supplier Intelligence · Glass concepts</title><meta name="claude:search" content="Three high-fidelity design concepts of a procurement comparison screen: Frosted Blue, Graphite Glass and a Shopify-inspired glass workspace. Switch between concepts and light or dark mode to compare the same synthetic supplier data, optimized purchase scenario and Copilot panel. Looks like a native desktop app with frosted glass navigation."><style>${css}</style></head><body><div id="chrome"></div><div id="app"></div><script>${js.replace(/<\/script/g, "<\\/script")}</script></body></html>`);
console.log(out, (Buffer.byteLength(readFileSync(out)) / 1024).toFixed(0) + " KB");
