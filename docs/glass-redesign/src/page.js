import * as I from "lucide-static";
import { request as R, suppliers as S, lines as L, lineTotal, verified, conditional, scenarios, baseline, savings, reversal, kc, num, pct } from "./data.js";
import { mountIslands } from "./islands.tsx";

const ic = (svg, size = 16, sw = 1.75) =>
  svg.replace(/width="24"/, `width="${size}"`).replace(/height="24"/, `height="${size}"`).replace(/stroke-width="2"/, `stroke-width="${sw}"`).replace("<svg", '<svg aria-hidden="true"');
window.__arrowUp = ic(I.ArrowUp, 18, 2);

const sup = (id) => S.find((s) => s.id === id);
const logo = `<svg viewBox="0 0 32 32" class="logo" aria-hidden="true"><rect width="32" height="32" rx="8" fill="var(--fg)"/><path d="M8 10h3.5l5 6M8 16h8.5M8 22h3.5l5-6H24" fill="none" stroke="var(--on-fg)" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const order = ["lum", "elk", "kab"].filter((id) => verified.per[id]);
const supTotal = (r, id) => r.per[id].goods + r.per[id].fee;
const linesWord = (n) => `${n} ${n === 1 ? "položka" : n < 5 ? "položky" : "položek"}`;

const nav = [
  ["Přehled", I.LayoutDashboard], ["Projekty", I.FolderKanban], ["Nákup", I.ShoppingBasket, "3", true],
  ["Dokumenty", I.FileText, "12"], ["Dodavatelé", I.Building2], ["Copilot", I.MessagesSquare],
];
const projects = ["Rekonstrukce kanceláří Brno", "Sklad Ostrava-Hrabová", "Školka Líšeň"];

function sidebar(k) {
  const item = ([label, icon, count, active]) =>
    `<a class="nav-item row ${active ? "active" : ""}" ${active ? 'aria-current="page"' : ""}>${active ? '<span class="pill raised"></span>' : ""}${ic(icon, 16, active ? 2 : 1.6)}<span class="grow">${label}</span>${count ? `<span class="count tnum">${count}</span>` : ""}${k === "graphite" && !active ? `<kbd class="hint">G ${label[0]}</kbd>` : ""}</a>`;
  return `<aside class="sidebar glass-thick" aria-label="Postranní panel">
    <div class="brand">${logo}<span class="grow">Supplier Intelligence</span><button class="icon-btn press" aria-label="Skrýt panel">${ic(I.PanelLeft, 16, 1.5)}</button></div>
    <button class="workspace press"><span class="ws-mark">SM</span><span class="grow"><b>Stavby Morava</b><small>Pracovní prostor</small></span>${ic(I.ChevronsUpDown, 14, 1.5)}</button>
    <nav aria-label="Hlavní">${nav.map(item).join("")}</nav>
    <p class="section">Projekty</p>
    <nav aria-label="Projekty">${projects.map((p, i) => `<a class="nav-item row sub ${i === 0 ? "current" : ""}"><span class="dot" style="--h:${[215, 160, 30][i]}"></span><span class="grow ellipsis">${p}</span></a>`).join("")}</nav>
    <div class="grow"></div>
    <div class="me"><span class="avatar-ini">PM</span><span class="grow"><b>Petra Malá</b><small>Nákupčí</small></span><button class="icon-btn press" aria-label="Nastavení vzhledu">${ic(I.Settings, 16, 1.5)}</button></div>
  </aside>`;
}

const tabs = ["Porovnání", "Scénáře", "Zdroje", "Historie"];
const segmented = (cls = "glass-thin") => `<div class="seg ${cls}" role="tablist" aria-label="Pohled">${tabs.map((t, i) => `<button role="tab" aria-selected="${i === 0}" class="${i === 0 ? "on" : ""}">${i === 0 ? '<span class="seg-pill raised"></span>' : ""}<span>${t}</span></button>`).join("")}</div>`;
const crumbs = `<nav class="crumbs" aria-label="Drobečková navigace"><a>Nákup</a>${ic(I.ChevronRight, 14, 1.5)}<a>${R.project}</a>${ic(I.ChevronRight, 14, 1.5)}<span aria-current="page">${R.name}</span></nav>`;
const search = (wide) => `<button class="search glass-thin press ${wide ? "wide" : ""}">${ic(I.Search, 16)}<span class="grow">Hledat produkty, dodavatele, doklady</span><kbd>⌘K</kbd></button>`;

/** Products × suppliers. The verified allocation is marked; cheapest-per-row is a quiet dot. */
function matrix({ dense = false, selected = null, mono = false } = {}) {
  const head = S.map((s) => `<th scope="col" class="num sup-h"><span class="sup-name">${s.short}</span>${s.current ? `<span class="tag">současný</span>` : ""}${s.delivery === null ? `<span class="tag warn">${ic(I.CircleAlert, 12, 2)}doprava ?</span>` : ""}</th>`).join("");
  const rows = L.map((l, i) => {
    const prices = S.map((s) => l.p[s.id]).filter((x) => x != null);
    const min = Math.min(...prices);
    const cells = S.map((s) => {
      const ex = l.ex?.[s.id];
      if (ex) return `<td class="num cell ex" title="${ex.reason}"><span class="u">${num(ex.price)}</span><small>${ic(I.Ban, 11, 2)} vyloučeno</small></td>`;
      if (l.p[s.id] == null) return `<td class="num cell none"><span class="u">—</span></td>`;
      const pick = verified.pick[i] === s.id;
      const sel = selected && selected.line === l.id && selected.s === s.id;
      return `<td class="num cell ${pick ? "pick" : ""} ${sel ? "sel" : ""}"><span class="u">${l.p[s.id] === min ? '<i class="min" title="nejnižší jednotková cena"></i>' : ""}${num(l.p[s.id])}</span><small>${num(lineTotal(l, s.id))}</small></td>`;
    }).join("");
    return `<tr class="row"><th scope="row" class="prod"><span class="ellipsis">${l.name}</span><small class="${mono ? "mono" : ""}">${l.code}</small></th><td class="num qty">${l.qty}&nbsp;${l.unit}</td>${cells}</tr>`;
  }).join("");
  const foot = S.map((s) => {
    const p = verified.per[s.id];
    return `<td class="num">${p ? `<b>${num(p.goods + p.fee)}</b><small>${p.fee ? `vč. dopravy ${num(p.fee)}` : "doprava zdarma"}</small>` : `<span class="muted">nepoužito</span>`}</td>`;
  }).join("");
  return `<div class="table-wrap" tabindex="0" role="group" aria-label="Ceny produktů podle dodavatelů">
  <table class="matrix ${dense ? "dense" : ""} ${mono ? "mono-nums" : ""}">
    <caption class="sr-only">Jednotková cena a cena za řádek, Kč bez DPH</caption>
    <thead><tr><th scope="col">Produkt</th><th scope="col" class="num">Množství</th>${head}</tr></thead>
    <tbody>${rows}</tbody>
    <tfoot><tr><th scope="row">Nejnižší ověřená</th><td></td>${foot}</tr></tfoot>
  </table></div>`;
}

function allocationBar() {
  return `<div class="alloc" role="img" aria-label="Rozdělení ${kc(verified.total)} mezi dodavatele">${order.map((id) => `<span class="seg-${id}" style="flex:${supTotal(verified, id)}"></span>`).join("")}</div>`;
}
const legend = () => order.map((id) => `<li><i class="sw seg-${id}"></i><span class="grow">${sup(id).name}<small>${linesWord(verified.per[id].lines)}${verified.per[id].fee ? ` · doprava ${num(verified.per[id].fee)}` : ""}</small></span><b class="tnum">${num(supTotal(verified, id))}</b></li>`).join("");

const condNote = (cta = true) => `<div class="cond" role="note">${ic(I.TriangleAlert, 16, 1.75)}<p><b>Podmíněně až o ${kc(reversal)} levněji s Voltarou.</b> Voltara neuvádí poplatek za dopravu; nad ${kc(reversal)} se pořadí neotočí.</p>${cta ? `<button class="link press">Doplnit podmínky</button>` : ""}</div>`;

/* ── Copilot (identical content in every concept; numbers come from data.js) ───────────── */
const steps = [
  ["Porovnání #" + R.hash.slice(0, 4) + " načteno", "done"],
  ["Chybějící údaje: 1 podmínka", "done"],
  ["Dohledávám zdroj v nabídce Voltara", "run"],
];
function copilotThread({ inspector = true } = {}) {
  return `<div class="thread">
    <p class="you">Proč je Voltara jen podmíněně levnější?</p>
    <article class="answer" aria-busy="true">
      <header><span data-avatar="working" data-size="28"></span><b>Copilot</b><span class="muted">z ověřených dat porovnání</span></header>
      <div data-voiceglow><ol class="steps">${steps.map(([t, st]) => `<li class="${st}">${st === "done" ? ic(I.Check, 14, 2.25) : '<span class="spinner"></span>'}<span>${t}</span></li>`).join("")}</ol></div>
      <p>Voltara v obchodních podmínkách neuvádí poplatek za dopravu <button class="cite" aria-label="Zdroj 1">1</button>. Bez něj vychází nákup na <b class="tnum">${kc(conditional.total)}</b>, tedy o <b class="tnum">${kc(reversal)}</b> méně než nejnižší ověřená varianta <button class="cite" aria-label="Zdroj 2">2</button>. <span class="stream-in">Pokud doprava</span> <span class="stream-in s2">Voltary přesáhne</span><span class="caret"></span></p>
      <div class="chips"><button class="chip on"><span class="cite">1</span>Voltara · podmínky, str. 2</button><button class="chip"><span class="cite">2</span>Scénář Nejnižší ověřená</button></div>
      ${inspector ? `<section class="source raised flash-soft" aria-label="Zdroj 1"><p class="src-h">${ic(I.Quote, 14, 2)}<span class="grow">VOL-OP-2026.pdf · str. 2 · čl. 4.1</span><button class="icon-btn sm" aria-label="Sbalit zdroj">${ic(I.ChevronUp, 14, 1.75)}</button></p><p class="passage">Dodání zboží: <mark>doprava dle dohody s odběratelem</mark>, nebude-li sjednáno jinak.</p><p class="src-meta">Kontrola: neuvedeno → <b>neznámé</b>, dopad na cenu</p></section>` : ""}
    </article>
  </div>`;
}
const composer = `<div class="composer-slot" data-composer="Zeptejte se na toto porovnání…"></div>`;

/* ── 1 · Frosted Blue ─────────────────────────────────────────────────────────────────── */
function frost() {
  return `${sidebar("frost")}
  <main class="main">
    <section class="sheet surface">
      <div class="toolbar glass">${crumbs}<span class="grow"></span>${segmented("solid-seg")}</div>
      <div class="sheet-body">
        <header class="page-h">
          <div class="grow"><p class="eyebrow">Nákupní požadavek · verze ${R.version} · ${R.currency} ${R.basis}</p><h1>${R.name}</h1></div>
          <button class="btn glass-thin press">${ic(I.FileSpreadsheet, 16)}Excel</button><button class="btn ink press">${ic(I.RefreshCw, 16)}Porovnat znovu</button>
        </header>
        <div class="decision">
          <div class="hero-num"><p class="label">Nejnižší ověřená cena <span class="badge ok">${ic(I.Check, 12, 2.5)}Optimální</span></p><p class="big tnum">${kc(verified.total)}</p><p class="sub"><b class="pos tnum">−${kc(savings)}</b> (${pct(savings, baseline)}) proti nejlevnější úplné nabídce jednoho dodavatele</p></div>
          <div class="alloc-box">${allocationBar()}<ul class="legend">${legend()}</ul></div>
        </div>
        ${condNote()}
        ${matrix()}
      </div>
    </section>
    <aside class="copilot surface" aria-label="Copilot">
      <header class="cp-h"><span data-avatar="default" data-size="24"></span><b class="grow">Copilot</b><button class="icon-btn press" aria-label="Nová konverzace">${ic(I.SquarePen, 16, 1.5)}</button><button class="icon-btn press" aria-label="Zavřít">${ic(I.X, 16, 1.5)}</button></header>
      ${copilotThread()}
      <div class="cp-fade"></div>${composer}
    </aside>
  </main>`;
}

/* ── 2 · Graphite Glass ───────────────────────────────────────────────────────────────── */
function graphite() {
  const scen = scenarios.map((s, i) => {
    const sups = Object.keys(s.r.per).map((id) => sup(id).short).join(", ");
    const fee = Object.values(s.r.per).reduce((a, p) => a + p.fee, 0);
    const unknown = Object.values(s.r.per).some((p) => p.unknownFee);
    return `<tr class="row ${i === 0 ? "on" : ""}"><th scope="row"><span class="radio ${i === 0 ? "on" : ""}"></span>${s.label}<small>${s.note}</small></th><td><span class="state ${s.status === "Podmíněné" ? "warn" : "ok"}">${s.status}</span></td><td class="ellipsis">${sups}</td><td class="num">${num(fee)}${unknown ? " + ?" : ""}</td><td class="num"><b>${num(s.r.total)}</b></td><td class="num ${s.r.total < baseline ? "pos" : "muted"}">${s.r.total < baseline ? "−" + num(baseline - s.r.total) : "výchozí"}</td></tr>`;
  }).join("");
  const l8 = L[7];
  return `${sidebar("graphite")}
  <main class="main">
    <section class="sheet surface">
      <div class="toolbar glass">${crumbs}<span class="grow"></span>${segmented()}<span class="sep"></span><button class="icon-btn glass-thin press" aria-label="Excel">${ic(I.Download, 16)}</button><button class="btn ink press sm">Porovnat<kbd>⌘↵</kbd></button></div>
      <div class="split">
        <div class="sheet-body">
          <header class="page-h"><div class="grow"><h1>${R.name}</h1><p class="meta mono">v${R.version} · ${R.currency} ${R.basis} · max ${R.maxSuppliers} dodavatelé · ${R.date} · #${R.hash}</p></div></header>
          <table class="scen" aria-label="Scénáře"><thead><tr><th scope="col">Scénář</th><th scope="col">Stav</th><th scope="col">Dodavatelé</th><th scope="col" class="num">Doprava</th><th scope="col" class="num">Celkem</th><th scope="col" class="num">vs. 1 dodavatel</th></tr></thead><tbody>${scen}</tbody></table>
          <div class="sect-h"><h2>Produkty × dodavatelé</h2><span class="muted">8 produktů · 4 nabídky · 1 vyloučená položka</span><span class="grow"></span><span class="kbd-hint"><kbd>J</kbd><kbd>K</kbd> řádek <kbd>↵</kbd> důkaz</span></div>
          ${matrix({ dense: true, mono: true, selected: { line: 8, s: "lum" } })}
        </div>
        <aside class="inspector" aria-label="Důkaz">
          <header class="insp-h"><span class="grow">Důkaz</span><kbd>Esc</kbd><button class="icon-btn press" aria-label="Zavřít">${ic(I.X, 15, 1.5)}</button></header>
          <p class="insp-t">${l8.name}</p><p class="muted">Lumen Praha · vybráno ve scénáři Nejnižší ověřená</p>
          <dl class="facts mono-nums">
            <div><dt>Jednotková cena</dt><dd class="tnum">${kc(l8.p.lum)}</dd></div>
            <div><dt>Množství</dt><dd>${l8.qty} ks</dd></div>
            <div><dt>Za řádek</dt><dd class="tnum"><b>${kc(lineTotal(l8, "lum"))}</b></dd></div>
            <div><dt>Doprava</dt><dd>zdarma nad 60 000,00</dd></div>
            <div><dt>Platnost</dt><dd>do 31. 1. 2027</dd></div>
          </dl>
          <section class="doc">
            <p class="doc-h">${ic(I.FileSpreadsheet, 14, 1.75)}<span class="grow mono">LUM-NAB-0142.xlsx</span><span class="muted mono">List1!F9</span></p>
            <div class="sheet-prev mono"><div><span>8</span><span>LP-6060-30</span><span>LED panel 30 W</span><span>942,00</span></div><div class="hl"><span>9</span><span>LP-6060-36</span><span>LED panel 600×600 36W 4000K</span><span>1 085,00</span></div><div><span>10</span><span>LP-1200-40</span><span>LED panel 1200 40 W</span><span>1 310,00</span></div></div>
          </section>
          <ol class="audit"><li>${ic(I.Link2, 13, 1.75)}<span>Párování potvrdila Petra Malá</span><time>12. 12.</time></li><li>${ic(I.ShieldCheck, 13, 1.75)}<span>Řádek schválen v kontrole</span><time>12. 12.</time></li><li>${ic(I.FileCheck2, 13, 1.75)}<span>Hlavička nabídky schválena</span><time>11. 12.</time></li></ol>
        </aside>
      </div>
    </section>
    <div class="cmd-copilot">
      <section class="cmd-answer popover-solid" aria-label="Copilot">
        <header class="cp-h"><span data-avatar="default" data-size="22"></span><b class="grow">Copilot</b><span class="muted">⌘J</span><button class="icon-btn press" aria-label="Zavřít">${ic(I.X, 15, 1.5)}</button></header>
        ${copilotThread({ inspector: false })}
      </section>
      ${composer}
    </div>
  </main>`;
}

/* ── 3 · Shopify-inspired Glass Workspace ─────────────────────────────────────────────── */
function shop() {
  const checklist = [
    ["ok", "4 nabídky zkontrolovány", "všechny řádky schváleny"],
    ["ok", "8 z 8 produktů spárováno", "potvrzeno nákupčím"],
    ["warn", "Podmínky dopravy u 3 ze 4", "chybí Voltara CZ"],
    ["ok", "Nabídky platné k " + R.date, "nejdřív končí 31. 1. 2027"],
  ];
  const filters = [["Vše", 8, true], ["Rozdílná cena", 8], ["Chybí údaje", 1], ["Vyloučené", 1]];
  return `${sidebar("shop")}
  <main class="main">
    <div class="topbar glass">${search(true)}<span class="grow"></span><button class="icon-btn glass-thin press" aria-label="Nápověda">${ic(I.CircleHelp, 17, 1.6)}</button><span class="avatar-ini sm">PM</span></div>
    <div class="page">
      <header class="page-h">
        <button class="back solid press" aria-label="Zpět na nákup">${ic(I.ArrowLeft, 16, 1.75)}</button>
        <div class="grow"><h1>${R.name} <span class="badge ok">Připravený</span></h1><p class="muted">${R.project} · verze ${R.version} · ${R.currency} ${R.basis}</p></div>
        <button class="btn solid press">Upravit zadání</button><button class="btn solid press">${ic(I.Download, 16)}Exportovat</button><button class="btn primary press">Porovnat nabídky</button>
      </header>
      <div class="cols">
        <div class="col-main">
          <section class="card">
            <div class="card-h"><h2>Doporučený nákup</h2><span class="badge ok">${ic(I.Check, 12, 2.5)}Optimální</span><span class="grow"></span><span class="muted">Nejnižší ověřená cena · nejvýše ${R.maxSuppliers} dodavatelé</span></div>
            <div class="rec">
              <div><p class="big tnum">${kc(verified.total)}</p><p class="save">${ic(I.TrendingDown, 16, 2)}Ušetříte <b class="tnum">${kc(savings)}</b> (${pct(savings, baseline)}) proti nákupu u jednoho dodavatele</p></div>
              ${allocationBar()}
            </div>
            <ul class="sup-rows">${order.map((id) => `<li class="row"><span class="sup-ava seg-${id}">${sup(id).short[0]}</span><span class="grow"><b>${sup(id).name}</b><small>${linesWord(verified.per[id].lines)} · ${verified.per[id].fee ? "doprava " + kc(verified.per[id].fee) : "doprava zdarma"}</small></span><b class="tnum">${kc(supTotal(verified, id))}</b>${ic(I.ChevronRight, 16, 1.5)}</li>`).join("")}</ul>
            ${condNote()}
          </section>
          <section class="card">
            <div class="card-h"><h2>Porovnání cen</h2><span class="grow"></span><label class="filter-search solid">${ic(I.Search, 15)}<input placeholder="Filtrovat produkty" aria-label="Filtrovat produkty"></label></div>
            <div class="filters" role="tablist" aria-label="Filtr">${filters.map(([f, n, on]) => `<button role="tab" aria-selected="${!!on}" class="${on ? "on" : ""}">${on ? '<span class="seg-pill raised"></span>' : ""}<span>${f}</span><span class="n tnum">${n}</span></button>`).join("")}</div>
            ${matrix()}
          </section>
        </div>
        <div class="col-side">
          <section class="card"><div class="card-h"><h2>Připravenost</h2><span class="grow"></span><span class="muted tnum">3 / 4</span></div>
            <div class="progress"><span style="width:75%"></span></div>
            <ul class="check">${checklist.map(([st, t, s]) => `<li class="${st}">${st === "ok" ? ic(I.CircleCheck, 18, 1.75) : ic(I.CircleAlert, 18, 1.75)}<span class="grow"><b>${t}</b><small>${s}</small></span>${st === "warn" ? `<button class="link press">Doplnit</button>` : ""}</li>`).join("")}</ul>
          </section>
          <section class="card copilot-card" aria-label="Copilot">
            <div class="card-h"><span data-avatar="default" data-size="24"></span><h2>Copilot</h2><span class="grow"></span><button class="icon-btn press" aria-label="Rozbalit">${ic(I.Maximize2, 15, 1.5)}</button></div>
            ${copilotThread({ inspector: false })}
            ${composer}
          </section>
        </div>
      </div>
    </div>
  </main>`;
}

const concepts = {
  frost: { n: 1, title: "Frosted Blue", render: frost, why: "Nejblíž materiálům Maturitni-RAG: modrá mlha, plovoucí sklo, Copilot jako stálý průvodce vpravo." },
  graphite: { n: 2, title: "Graphite Glass", render: graphite, why: "Zdrženlivá enterprise verze: hustá data, Geist Mono čísla, klávesnice, důkaz vpravo, Copilot přes ⌘J." },
  shop: { n: 3, title: "Glass Workspace", render: shop, why: "Přístupná administrace: doporučení jako první karta, checklist připravenosti, Copilot v pravém sloupci." },
};

const q = new URLSearchParams(location.search);
const [hc, ht] = location.hash.slice(1).split("-");
let c = [q.get("c"), hc].find((x) => x in concepts) || "frost";
let theme = (q.get("t") || ht) === "dark" ? "dark" : "light";
const chrome = q.get("chrome") !== "0";

let roots = [];
function fit() {
  const app = document.getElementById("app");
  app.style.zoom = chrome ? Math.min(1, (innerWidth - 48) / 1440) : 1;
}
addEventListener("resize", fit);
function draw() {
  const app = document.getElementById("app");
  roots.forEach((r) => r.unmount());
  app.className = `frame c-${c} ${theme === "dark" ? "dark" : ""}`;
  app.innerHTML = `<div class="mesh-app"></div>${concepts[c].render()}`;
  roots = mountIslands(app, theme === "dark");
  fit();
  if (chrome) {
    document.getElementById("chrome").innerHTML = `<div class="picker">${Object.entries(concepts).map(([k, v]) => `<button class="${k === c ? "on" : ""}" data-c="${k}"><b>${v.n}</b> ${v.title}</button>`).join("")}<span class="sp"></span>${["light", "dark"].map((t) => `<button class="${t === theme ? "on" : ""}" data-t="${t}">${t === "light" ? "Světlý" : "Tmavý"}</button>`).join("")}</div><p class="why">${concepts[c].why} Všechny tři koncepty používají stejná syntetická data; součty počítá stejný model jako engine (jedna položka = jeden dodavatel, doprava, MOV, limit dodavatelů).</p>`;
  }
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("#chrome button");
  if (!b) return;
  if (b.dataset.c) c = b.dataset.c;
  if (b.dataset.t) theme = b.dataset.t;
  try { location.hash = `${c}-${theme}`; } catch {}
  draw();
});
if (!chrome) document.documentElement.classList.add("bare");
draw();
