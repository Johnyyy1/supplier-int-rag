# Audit výchozího stavu — 13. prosince 2026

Lokální `main` byl posunut fast-forwardem z `8a6c583` na `5e047cd` a shoduje se s `origin/main`. SHA-256 všech deseti souborů v `.data/` se před a po synchronizaci shodoval. Testy, které zapisují do databáze, používaly dočasné databáze. Pro kontrolu dříve uložených nabídek byl použit existující lokální akceptační projekt.

## Stav implementace

| Oblast | Zjištění |
| --- | --- |
| Import a zpracování | PDF, XLSX a CSV procházejí validací formátu, soukromým uložením, PostgreSQL frontou a workerem. Pokusy o zpracování mají stav a historie běhů zůstává dostupná. Textové PDF se zpracují heuristicky, skeny končí kódem `ocr_required`. [Popis ingestu](ingestion-pipeline.md) |
| Ověření hodnot | Model navrhuje odkazy na buňky, parser a validace z nich odvozují hodnoty a ukládají zdroje. Skutečné dokumenty zobrazují extrahované položky a problémy. Na `main` chybí uložení lidských oprav a schválení. [Projekt se skutečnými daty](../src/components/workspace/real-project-view.tsx) |
| Identita a srovnání | Nákupní požadavky skutečných projektů jsou volný text. Ukázkové srovnání používá předem spárované položky a předpokládá pevnou 21% sazbu DPH pro ceny včetně daně. Vítěze řádku vybírá podle jednotkové ceny a úplnost dodavatele kontroluje počtem nabídek. Pro skutečná data je potřeba odděleně vyhodnotit pokrytí unikátních požadavků, cenu při daném odběru a schválené podmínky. [Výpočet pro demo](../src/lib/domain/comparison.ts) |
| Spolehlivost importu | Opakování jobů a souběžné pokusy workerů kryjí integrační testy. Detekce totožného uploadu zjišťuje hash před zápisem, přičemž index hashe v DB není unikátní. Před pilotem otestovat paralelní nahrání stejného souboru do projektu. [Upload](../src/server/records.ts) · [Schéma](../src/server/db/schema.ts) |
| Pokrytí | Automatizované kontroly existují jako lokální příkazy. V revizi `5e047cd` chybí verzovaný CI workflow. Zahrnout samostatný krok s PostgreSQL a výslovně rozlišit prostředí pro demo a skutečný ingest. [Příkazy](../package.json) |

Audit produkčních závislostí (`npm audit --omit=dev`) ohlásil 14 dotčených balíčků, z toho jeden kritické a dva vysoké závažnosti. Next.js 16.4.4 spadá do zveřejněného rozsahu pro Cache Components a tato funkce je zapnutá. U tranzitivní závislosti `unzipper` vede použitý XLSX parser přes `workbook.xlsx.load` a JSZip. Prioritu oprav určit podle skutečně používaných cest a platformy. [Next.js advisory](https://github.com/advisories/GHSA-vvgp-ww4w-46vf) · [Unzipper advisory](https://github.com/advisories/GHSA-2756-j7rr-9464)

## Ověření

| Kontrola | Výsledek |
| --- | --- |
| `npm run lint`, `npm run typecheck`, `npm run build` | Prošly po regeneraci typů rout. Ignorovaný adresář `.next/dev/types` obsahoval zastaralé typy z větve s revizí a párováním. Build upozornil na bezpečnostní aktualizaci Next.js. |
| `npm test` | 49/49 včetně 6 integrací proti dočasné PostgreSQL 15.20. Pokryto oddělení pracovních prostorů, kontrola formátu, fronta, opakování, historie a obnovení pokusu. Model je pro tyto integrace nahrazen pevnými citacemi. |
| Produkční běh s PostgreSQL | Smoke 34/34 a sada záznamů prošly na dočasné databázi. Přihlašovací údaje Basic Auth byly vloženy do Playwright kontextu pouze pro tento běh. |
| Produkční demo bez PostgreSQL | Smoke 33/34. Funkční scénáře prošly. Kontrola konzole zachytila 7 odpovědí 503 z API bez nakonfigurovaného backendu. Sidebar prošel. |
| Vývojový běh s PostgreSQL | Samostatná sada dialogů prošla. Smoke 32/34, se zaznamenanou chybou hydratace postranní navigace a timeoutem otevření detailu na mobilu. Next dev také hlásil přístup k `searchParams` mimo `Suspense` na `/projects`. Produkční nastavení s PostgreSQL prošlo oběma scénáři. |
| Produkční načtení existujících nabídek | `e2e/ingestion.mjs --verify` s Basic Auth prošel. Nový proces načetl dvě nabídky a položky PDF. Čerstvé nahrání a obnova přerušeného reálného jobu jsou doloženy předchozí akceptací. [Akceptace M1](ingestion-acceptance.md) |
| Živá extrakce | Na známé regresní sadě 23/23 u přítomnosti, jednotkových cen, cenového základu a umístění zdroje. Oba nečitelné vstupy skončily očekávanými chybami. Test přesnosti je omezený na syntetické dokumenty a jejich deklarovaná pole. |
| Větev `2307b7c` | V dočasné kopii prošel lint, TypeScript, 60/60 testů s PostgreSQL a syntetický benchmark párování. Recall@10 10/10, správnost ověřených dvojic 8/8, recall automatických shod 8/10. Historický nezávislý extrakční test větve ukazuje 7/12 vybraných polí a 7/9 sémanticky správných citací. [Výsledky nezávislé sady](https://github.com/Johnyyy1/supplier-int-rag/blob/2307b7c2015d5052ab17ca5a32f180ca45dc5cd0/eval/results/m2-extraction-independent.json) |

Sdílená paměť odmítla preflight i verify kvůli změně `origin` tohoto checkoutu.

## Čas jednotlivých fází extrakce

Jeden sekvenční běh `eval/run.ts` na Apple M4 s 16 GB RAM, Node 24.15.0 a Ollama 0.40.16, model `qwen3.5:9b-q4_K_M-jonas-16k` (100 % GPU, kontext 16k). První volání začalo se studeným modelem. Prompt `offer-extract@2026-11-03.4`, schéma `offer-v3`, žádné další extrakční joby během měření. Časy zahrnují běžnou souběžnou lokální zátěž při buildu a testech.

| Dokument | Parsování | Volání pro hlavičku nabídky | Volání pro položky | Validace a režie po extrakci¹ | Celkem |
| --- | ---: | ---: | ---: | ---: | ---: |
| PDF, 8 položek | 681 ms | 23,882 s | 100,730 s | 6 ms | 125,306 s |
| XLSX, 8 položek | 288 ms | 13,584 s | 106,818 s | 4 ms | 120,697 s |
| CSV, 7 položek | 3 ms | 15,255 s | 106,407 s | 35 ms | 121,730 s |
| Sken PDF | 616 ms do chyby | — | — | — | 616 ms |
| Neplatný PDF | 2 ms do chyby | — | — | — | 2 ms |

¹ Zbytek z celkového času po odečtu `parseMs` a `llmMs`. Zahrnuje normalizaci, validaci a okolní režii harnessu. Sloupce s voláním měří čas HTTP do přečtení JSON odpovědi. Šest volání sledoval dočasný přednačtený modul, který zaznamenal jen časy, typ požadavku a počty tokenů. Zpět předal stejnou odpověď. Výchozí `npm run eval -- --out /tmp/supplier-eval.json` reprodukuje běh s agregovanými časy parsování a extrakce. [Metriky Ollama API](https://docs.ollama.com/api/chat)

| Dokument a volání | Načtení modelu | Zpracování vstupu | Generování výstupu | Vstupní / výstupní tokeny |
| --- | ---: | ---: | ---: | ---: |
| PDF / hlavička | 5,359 s | 13,871 s | 4,604 s | 2 424 / 73 |
| PDF / položky | 0,012 s | 14,614 s | 86,043 s | 2 572 / 1 434 |
| XLSX / hlavička | 0,009 s | 9,476 s | 4,050 s | 1 534 / 69 |
| XLSX / položky | 0,006 s | 10,118 s | 96,631 s | 1 682 / 1 377 |
| CSV / hlavička | 0,012 s | 9,427 s | 5,657 s | 1 057 / 68 |
| CSV / položky | 0,030 s | 12,683 s | 93,560 s | 1 205 / 1 152 |

Celý balík trval 6 min 8 s. Na čitelných dokumentech tvořila extrakční fáze 99,7 % času, samotná volání pro položky 85,4 %. Jen generování výstupu položek trvalo dohromady 276 s. Zrychlení parsování by mělo v tomto scénáři malý dopad. První priorita je deterministické mapování známých tabulek z `2307b7c` a zachování fallbacku u nejasných formátů. Po změně znovu změřit větší ceník a obtížné PDF na samostatném stroji nebo bez souběžné zátěže.

V samostatném běhu kandidátní větve na stejném stroji a se zahřátým modelem klesl celkový čas XLSX ze 120,697 s na 7,044 s a CSV ze 121,730 s na 5,183 s. V obou souborech zůstalo jediné modelové volání pro hlavičku nabídky. Položky se načetly deterministicky za 5 ms (XLSX) a 1 ms (CSV). Validace zabrala 8 ms a 2 ms. U všech 15 položek prošly kontroly přítomnosti, ceny, základu a umístění zdroje. Běh větve použil pouze dvě tabulky z regresní sady v dočasné kopii. Výsledek platí pro rozpoznaná záhlaví. PDF v tomto běhu zahrnuto nebylo.

Frontu a zápis tento eval neobsahuje. Z dřívějšího lokálního akceptačního projektu vychází od způsobilosti k začátku pokusu 2,222 s pro PDF a 20,003 s pro zotavený XLSX na třetí pokus. Od zahájení transakce výsledků po zapsaný čas dokončení 41 ms (PDF) a 70 ms (XLSX). Tyto hodnoty vycházejí z uložených časových značek a nezahrnují potvrzení commitu. Větev `2307b7c` už přidává samostatné metriky validace, fronty a persistence. [Historické měření workera](https://github.com/Johnyyy1/supplier-int-rag/blob/2307b7c2015d5052ab17ca5a32f180ca45dc5cd0/docs/milestone-1.5.md)

## Milestone 2

Větev `2307b7c` již implementuje revizi extrakce a párování s důkazy. Nejbližší dodávka má převzít tento základ, ověřit migrace a souběh, doplnit strukturované nákupní požadavky a nad schválenými nabídkami dopočítat ceny položek a úplné dodavatelské součty. [Návrh a kritéria akceptace](milestone-2-plan.md)
