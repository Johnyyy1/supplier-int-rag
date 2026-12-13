# Milestone 2 — párování produktů a porovnání dodavatelů

Cílem je vyhodnotit skutečný nákupní projekt od požadovaných množství přes ověřené položky nabídek až po srovnání cen a podmínek s dohledatelnými zdroji. Rozsah vychází z FR-05, FR-06, FR-07, FR-09 a FR-10 v [PRD](../PRD.md).

## 1. Převzít existující revizi a párování

Základem je commit `2307b7c` z větve `feat/document-ingestion-pipeline`. Obsahuje lidské opravy a schvalování, deterministické mapování tabulek se známými záhlavími a párování se zdroji, historií a invalidací při změně vstupů. Změny převzít přes PR vůči aktuálnímu `main`. Ověřit migrace 0001–0003 na kopii schématu M1 s existujícím projektem i na prázdné DB. Projít také návrat na předchozí verzi aplikace s již aplikovanými migracemi. [Commit s implementací](https://github.com/Johnyyy1/supplier-int-rag/commit/2307b7c2015d5052ab17ca5a32f180ca45dc5cd0)

- Zachovat konzervativní automatické schvalování shody podle schváleného platného GTIN nebo výrobce a MPN spolu s ověřenými vlastnostmi. U kabelů kontrolovat typ, počet žil a průřez, u jističů proud, póly, charakteristiku a vypínací schopnost. Konflikt parametrů zůstane důvodem k odmítnutí i při shodě identifikátoru.
- Kandidáty získávat podle identifikátorů a lexikálně. Nejasné shody, možné alternativy a nespárované položky zobrazit v kontrolní frontě. Potvrzení, zamítnutí a opětovné otevření ukládat s důvodem a autorem. Přínos embeddings posoudit na skutečných zmeškaných shodách z validačního korpusu.
- Před převzetím ověřit souběh spuštění párování, zpracování workerem a zápisu rozhodnutí. Statická kontrola větve našla rozdílné pořadí zámků projektu a běhu ve workeru a v kontrolním API. Doplnit kontrolu, že čekající projekt s probíhající extrakcí nezdržuje připravené projekty.
- Větší, nezávisle zkontrolovaný korpus zmrazit před laděním pravidel. Zahrnout matoucí dvojice se stejným popisem, konfliktní identifikátory, varianty balení, duplicity, chybějící parametry a češtinu z různých zdrojových formátů. Vyhodnocovat automatickou precision, pokrytí automatických rozhodnutí, recall@10, objem ruční kontroly a nesprávná seskupení. Existujících 8/8 správných automatických shod z 18 syntetických řádků slouží jako regresní test.

## 2. Zavést strukturované nákupní požadavky

Každý požadavek má stabilní ID, označení produktu, množství jako desetinnou hodnotu a požadovanou jednotku (`ks`, `bal`, `m`, `kg`). Existující volný text z projektu zpřístupnit jako předvyplněný návrh, který nákupčí doplní a následně propojí s ověřeným produktem nebo skupinou nabídkových řádků. Množství z dokumentu zachovat jako údaj nabídky. Změna množství požadavku přepočítá ceny bez nového běhu extrakce nebo párování.

## 3. Porovnat skutečné nabídky

V projektu s nahranými dokumenty přidat tabulku po položkách a souhrn nákupu od jednoho dodavatele. Pro stav a ovládání tabulek využít komponenty stávajícího workspace. Výpočet provádět deterministicky na serveru. Vstupy tvoří pouze čerstvý úspěšný běh párování a schválené hodnoty z revize. Propojit je pomocí ID řádku, extrakčního běhu a revize. Verze výpočtu, datum srovnání a ID vstupů zůstanou dostupné pro audit a export.

- **Po položkách** zobrazit původní cenu, odvozenou jednotkovou cenu bez DPH, objednávané množství, cenu řádku, MOQ, dodací lhůtu a zdroj. Samostatně vyznačit nejnižší jednotkovou cenu a nejnižší doložený výdaj pro požadované množství. Při shodě cen zobrazit shodu.
- **Za dodavatele** vyhodnotit pokrytí po unikátních požadavcích a použít jednu doloženou variantu pro každý požadavek. Nabídky s různými obchodními podmínkami kombinovat pouze tehdy, když lze podmínky společného odběru doložit. Dopravu počítat na úrovni objednávky. Při chybějící ceně, požadavku, kurzu, dopravě nebo jiné podmínce nutné pro výpočet zobrazit neúplný součet a důvod.
- **Pravidla výpočtu** postavit na desetinné aritmetice z ingestu. Mít samostatné hodnoty pro cenový základ, fyzické balení a MOQ. Například 1 850 Kč za 100 m znamená 18,50 Kč/m. O nutnosti koupit celých 100 m rozhoduje doložené balení nebo MOQ. Cenou s DPH dělit podle schválené sazby. Převod měny vyžaduje doložený kurz, měnový pár a datum. Chybějící údaje musí být viditelné a nabídka s prošlou platností nesmí vyhrát.
- **Export XLSX** sestavit ze stejného výsledku jako UI. Uvést množství, dodavatele, ceny, podmínky, stav úplnosti a citace. Změna revize, zvoleného běhu nebo rozhodnutí o shodě zneplatní starý výsledek pro aktuální rozhodování. Jeho zdroje a parametry zůstanou dostupné pro kontrolu.

## Akceptace

| Oblast | Podmínka |
| --- | --- |
| Identita | Alespoň 99 % precision automaticky schválených shod podle PRD na nezávisle zkontrolovaných případech. Uvést čitatel, jmenovatel, pokrytí a objem ruční práce. Zkontrolovat žádná nepovolená sloučení v testech konfliktů, neúplných vazeb a duplicit. |
| Výpočty | 100 % shoda s ručně spočítanými očekáváními u případů s DPH, kurzem, balením, MOQ, dopravou, expirací, nulovou či neznámou cenou a duplicitami. Zkontrolovat případ, kdy levnější jednotková cena vede k vyšší útratě. |
| Zdroje | Každá vítězná položka i hodnota tvořící úplný součet má doklad, citaci nebo auditovanou ruční hodnotu. Ruční opravy a nové extrakce zůstávají dohledatelné po restartu. |
| Průchod | Nahrát nabídky alespoň dvou dodavatelů, opravit sporný údaj, ručně rozhodnout nejasnou shodu, změnit množství, zkontrolovat obě porovnání a stáhnout XLSX. Zopakovat po reprocessingu a ověřit, že předchozí výsledek už neslouží k rozhodování. |
| Výkon | Opakovaně změřit stejný balík se studeným i zahřátým modelem a větší reálný ceník. Vykázat zvlášť frontu, parsování, extrakci metadat, extrakci položek, validaci, zápis, párování a výpočet srovnání. Dvouminutový cíl PRD vyhodnotit nad celým balíkem. |

První vydání plánuje doložené jednotkové ceny a jednoduché potvrzené podmínky dopravy. Pokročilé množstevní slevy, optimalizaci rozděleného nákupu a RAG ponechává na další iterace. Samostatný předpoklad pro pilot je vyhodnocení bezpečnostních aktualizací závislostí a zlepšení kvality na nezávislém extrakčním korpusu.
