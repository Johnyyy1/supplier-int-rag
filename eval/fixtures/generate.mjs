// Regenerates the evaluation corpus. The committed files are the source of
// truth; this script only documents how they were made. Run: node eval/fixtures/generate.mjs
// Expected results live in eval/expected/*.json and were written by hand from
// the business data below, never from model output.
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import ExcelJS from "exceljs";
import { chromium } from "playwright";

const dir = new URL(".", import.meta.url).pathname;

// --- 1. Czech PDF offer, two pages, price per 100 m, a price "na dotaz" ---
const novakItems = [
  ["1", "NV-10021", "Kabel CYKY-J 3x2,5", "PRAKAB", "1-CYKY-J-3x2,5", "500 m", "100 m", "1 850,00", "9 250,00", "skladem"],
  ["2", "NV-10020", "Kabel CYKY-J 3x1,5", "PRAKAB", "1-CYKY-J-3x1,5", "300 m", "100 m", "1 290,00", "3 870,00", "skladem"],
  ["3", "NV-20416", "Jistič B16/1, 10 kA", "OEZ", "LTN-16B-1", "120 ks", "ks", "89,90", "10 788,00", "3 dny"],
  ["4", "NV-20410", "Jistič B10/1, 10 kA", "OEZ", "LTN-10B-1", "40 ks", "ks", "92,50", "3 700,00", "3 dny"],
  ["5", "NV-20530", "Proudový chránič 40A/2P/30mA", "OEZ", "OFI-40-2-030AC", "10 ks", "ks", "1 125,00", "11 250,00", "5 dní"],
  ["6", "NV-30068", "Krabice přístrojová KU 68-1901", "KOPOS", "KU 68-1901", "200 ks", "ks", "4,85", "970,00", "skladem"],
];
const novakPage2 = [
  ["7", "NV-40221", "Svorka WAGO 221-413, 3x4 mm²", "WAGO", "221-413", "4 bal", "bal (50 ks)", "395,00", "1 580,00", "skladem"],
  ["8", "NV-50018", "Lišta vkládací LV 18x13", "KOPOS", "LV 18X13", "100 m", "m", "na dotaz", "", "2 týdny"],
];
const header = ["Č.", "Kód", "Popis", "Výrobce", "Obj. číslo", "Množství", "MJ", "Cena/MJ", "Celkem", "Dodání"];
const table = (rows) =>
  `<table><thead><tr>${header.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows
    .map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`)
    .join("")}</tbody></table>`;
const novakHtml = `<!doctype html><html lang="cs"><meta charset="utf-8"><style>
  @page { size: A4 landscape; margin: 16mm }
  body { font: 10pt Arial, sans-serif; color: #111 }
  table { border-collapse: collapse; width: 100%; margin: 10pt 0 }
  th, td { text-align: left; padding: 4pt 9pt; border-bottom: 0.5pt solid #999 }
  .break { break-before: page }
</style><body>
<h1 style="font-size:14pt">Elektro Novák s.r.o.</h1>
<p>Průmyslová 12, 602 00 Brno · IČO 12345678</p>
<h2 style="font-size:12pt">Cenová nabídka č. NAB-2026-1147</h2>
<p>Datum nabídky: 3. 11. 2026</p>
<p>Platnost nabídky do: 30. 11. 2026</p>
<p>Všechny ceny jsou uvedeny v Kč bez DPH.</p>
${table(novakItems)}
<div class="break"></div>
${table(novakPage2)}
<p>Platební podmínky: splatnost 14 dní od data vystavení faktury</p>
<p>Dodací podmínky: doprava zdarma při objednávce nad 10 000 Kč bez DPH, jinak 350 Kč</p>
</body></html>`;

// --- 4. The same kind of offer, but only as an image (a scan with no text layer) ---
const browser = await chromium.launch({ channel: "chrome" });
const page = await browser.newPage();
await page.setContent(novakHtml);
await page.pdf({ path: `${dir}elektro-novak-nabidka.pdf`, format: "A4", landscape: true, printBackground: true });
await page.setViewportSize({ width: 1100, height: 700 });
const scan = (await page.screenshot({ type: "png" })).toString("base64");
await page.setContent(`<!doctype html><style>@page{size:A4 landscape;margin:0}body{margin:0}</style><img src="data:image/png;base64,${scan}" style="width:100%">`);
await page.pdf({ path: `${dir}sken-nabidka.pdf`, format: "A4", landscape: true });
await browser.close();

// --- 2. XLSX price list: typed numbers, an ambiguous unit, a formula column, a terms sheet, a hidden sheet ---
const workbook = new ExcelJS.Workbook();
const sheet = workbook.addWorksheet("Ceník");
sheet.addRow(["KabelShop CZ a.s."]);
sheet.addRow(["Ceník platný od 1. 11. 2026"]);
sheet.addRow(["Ceny v CZK bez DPH"]);
sheet.addRow([]);
sheet.addRow(["Kód", "Název", "Výrobce", "Obj. číslo", "EAN", "MJ", "Cena za MJ", "Cena s DPH", "Min. odběr", "Dostupnost"]);
const kabelItems = [
  ["KS-1025", "CYKY-J 3x2,5 kabel instalační", "PRAKAB", "1-CYKY-J-3x2,5", null, "m", 17.9, 100, "skladem"],
  ["KS-1015", "CYKY-J 3x1,5 kabel instalační", "PRAKAB", "1-CYKY-J-3x1,5", null, "m", 12.4, 100, "skladem"],
  ["KS-2216", "Jistič LTN-16B-1 B16 1pól", "OEZ", "LTN-16B-1", "8595188130134", "ks", 87.5, null, "skladem"],
  ["KS-2210", "Jistič LTN-10B-1 B10 1pól", "OEZ", "LTN-10B-1", "8595188130103", "ks", 91, null, "do 5 dnů"],
  ["KS-2340", "Chránič proudový OFI-40-2-030AC", "OEZ", "OFI-40-2-030AC", null, "ks", 1098, null, "do 5 dnů"],
  ["KS-3068", "Krabice KU 68-1901 přístrojová", "KOPOS", "KU 68-1901", null, "ks", 5.1, 50, "skladem"],
  ["KS-4221", "Svorka WAGO 221-413", "WAGO", "221-413", null, "bal (50 ks)", 379, null, "skladem"],
  ["KS-5106", "Vodič H07V-K 1x6 černý", "PRAKAB", "H07V-K 1x6 CE", null, "role", 2450, null, "na dotaz"],
];
kabelItems.forEach(([code, name, maker, mpn, ean, unit, price, moq, stock]) => {
  const row = sheet.addRow([code, name, maker, mpn, ean, unit, price, null, moq, stock]);
  const priceCell = row.getCell(7);
  priceCell.numFmt = '#,##0.00 "Kč"';
  row.getCell(8).value = { formula: `G${row.number}*1.21`, result: Math.round(price * 121) / 100 };
  row.getCell(8).numFmt = '#,##0.00 "Kč"';
});
const terms = workbook.addWorksheet("Podmínky");
terms.addRow(["Platební podmínky", "Splatnost 30 dní"]);
terms.addRow(["Doprava", "290 Kč, zdarma nad 5 000 Kč bez DPH"]);
const hidden = workbook.addWorksheet("interní");
hidden.state = "hidden";
hidden.addRow(["Nákupní cena", "neposílat zákazníkům"]);
await workbook.xlsx.writeFile(`${dir}kabelshop-cenik.xlsx`);

// --- 3. CSV catalog: Windows-1250, semicolons, Czech decimals, a quoted delimiter, ambiguous and missing prices ---
const csv = [
  "Kód;Popis;Výrobce;Typ;MJ;Cena bez DPH;Měna;Dodací lhůta",
  'ELM-1001;"Kabel CYKY-J 3x2,5; buben 500 m";PRAKAB;CYKY-J 3x2,5;bm;18,20;CZK;2 dny',
  "ELM-1002;Kabel CYKY-J 3x1,5;PRAKAB;CYKY-J 3x1,5;bm;12,95;CZK;2 dny",
  "ELM-2016;Jistič B16 1P 10kA;OEZ;LTN-16B-1;ks;85,90;CZK;skladem",
  "ELM-2340;Proudový chránič 40/2/0,03 AC;OEZ;OFI-40-2-030AC;ks;1 115,00;CZK;skladem",
  "ELM-3068;Krabice přístrojová KU 68;KOPOS;KU 68-1901;ks;4,95;CZK;skladem",
  "ELM-6012;Rozvodnice RZA 12 modulů;HAGER;VS112PD;ks;1.150;CZK;7 dní",
  "ELM-7230;Zásuvka 230V bílá;ABB;5518-2929;ks;;CZK;",
].join("\r\n");
writeFileSync(`${dir}elmat-katalog.csv`, execFileSync("iconv", ["-f", "UTF-8", "-t", "WINDOWS-1250"], { input: csv }));

// --- 5. Not a PDF at all, despite the extension ---
writeFileSync(`${dir}poskozeny.pdf`, "Toto není PDF, jen text s příponou .pdf\n");
console.log("fixtures written to", dir);
