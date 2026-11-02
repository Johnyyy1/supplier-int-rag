# Supplier Intelligence
## Product Requirements Document (PRD)

**Verze:** 1.0  
**Datum:** 2. listopadu 2026  
**Status:** Draft — připraveno pro technický návrh a implementaci  
**Produkt:** Supplier Intelligence  
**Kategorie:** B2B SaaS / AI Procurement Intelligence  
**Primární trh:** Česká republika  
**První vertikála:** Velkoobchod s elektroinstalačním materiálem  
**Primární jazyk:** Čeština

---

# 1. Executive Summary

Supplier Intelligence je B2B SaaS platforma využívající umělou inteligenci pro automatizované zpracování, normalizaci, porovnávání a vyhodnocování nabídek dodavatelů.

Platforma umožňuje nákupčím nahrávat cenové nabídky, katalogy, technické specifikace a obchodní podmínky v různých formátech. Pomocí kombinace document intelligence, retrieval-augmented generation (RAG), sémantického vyhledávání a deterministických výpočtů převádí neuspořádaná data do jednotné struktury.

Výsledkem je porovnání dodavatelů, doporučená nákupní varianta, přehled rizik a auditovatelné zdroje všech důležitých závěrů.

## Product Vision

**Turn fragmented supplier data into reliable procurement decisions.**

Supplier Intelligence se má stát inteligentní analytickou vrstvou mezi dodavatelskými nabídkami a rozhodováním nákupčího.

Nesnaží se v první fázi nahradit ERP, skladový nebo účetní systém. Zaměřuje se na jednu konkrétní a finančně hodnotnou činnost: efektivní výběr dodavatele.

## Core Value Proposition

- **Save time:** Odstranění velké části ručního přepisování a porovnávání nabídek.
- **Reduce purchasing costs:** Identifikace výhodnějších nabídek při zohlednění dostupných nákladů a podmínek.
- **Increase accuracy:** Normalizace jednotek, měn, produktových identifikátorů a cen.
- **Explain every decision:** Každé doporučení je podloženo dohledatelnými důkazy.
- **Keep humans in control:** Nejednoznačné párování a důležitá rozhodnutí podléhají lidskému schválení.

---

# 2. Problem Statement

## Současný problém

Nákupčí velkoobchodů běžně pracují s nabídkami od několika dodavatelů.

Informace přicházejí v různých podobách:

- Excelové ceníky a cenové nabídky.
- PDF dokumenty a produktové katalogy.
- Dokumenty s odlišnými názvy totožných výrobků.
- Nabídky v různých měnách a měrných jednotkách.
- Obchodní podmínky oddělené od samotného ceníku.
- Dokumenty s množstevními slevami a minimálním odběrem.

Porovnávání je často manuální, časově náročné a náchylné k chybám.

## Hlavní pain points

### P1 — Fragmentovaná data

Stejný produkt může být popsán rozdílnými názvy, identifikátory a parametry. Nákupčí musí ručně identifikovat odpovídající položky.

### P2 — Nesrovnatelné ceny

Dodavatelé uvádějí ceny za kus, balení, metr nebo jiné jednotky. Rozdíly v DPH, měně, slevách a minimálním odběru komplikují přímé porovnání.

### P3 — Skryté obchodní podmínky

Nejnižší jednotková cena nemusí znamenat nejvýhodnější nákup. Důležité jsou také doprava, minimální objednávka, dostupnost a dodací lhůta.

### P4 — Nedostatečná dohledatelnost

Při ručním porovnávání může být obtížné zpětně zjistit, z jaké nabídky nebo obchodní podmínky vzniklo doporučení.

### P5 — Nevyužitá historie

Historické nabídky mohou obsahovat důležité informace o vývoji cen a podmínek, ale často nejsou snadno prohledatelné.

## Opportunity

Vytvořit jednotnou inteligentní vrstvu, která propojí strukturovaná a nestrukturovaná dodavatelská data a promění je ve srovnatelné, vysvětlitelné nákupní podklady.

---

# 3. Target Audience

## Primary ICP — Ideal Customer Profile

Malé a střední velkoobchodní a distribuční společnosti v ČR.

První cílový segment:

**Elektroinstalační materiál a související technické komponenty.**

Důvody výběru:

- Produkty často obsahují jednoznačné identifikátory.
- Veřejně dostupné technické katalogy umožňují vytvořit realistický demonstrační dataset.
- Rozdíly v jednotkách, cenách a baleních vytvářejí vhodné problémy pro AI.
- Lze testovat porovnávání technických parametrů.
- Segment je vhodný pro úzce specializované MVP.

Jde o pracovní hypotézu, nikoliv již validovaný výběr trhu.

## User Personas

### Persona A — Procurement Specialist

Pracuje s nabídkami a připravuje objednávky.

**Primary Job to Be Done:**

„Potřebuji rychle zjistit, od kterého dodavatele se mi vyplatí nakoupit požadované položky, aniž bych musel ručně porovnávat několik Excelů.“

### Persona B — Procurement Manager

Zodpovídá za efektivitu nákupu a obchodní vztahy.

**Primary Job to Be Done:**

„Potřebuji porozumět nákladům, rizikům a důvodům doporučení, abych mohl udělat kontrolovatelné nákupní rozhodnutí.“

### Persona C — Business Owner

Majitel menšího velkoobchodu, který nákup řeší osobně.

**Primary Job to Be Done:**

„Chci mít během několika minut přehled o nabídkách a vědět, kde mohu ušetřit.“

---

# 4. Product Goals & Success Metrics

## Product Goals

1. Automatizovat extrakci položek a podmínek z dodavatelských nabídek.
2. Spolehlivě normalizovat produkty, ceny a jednotky.
3. Umožnit porovnávat několik dodavatelů v jednom workflow.
4. Poskytovat vysvětlitelná a zdrojově podložená doporučení.
5. Umožnit přirozenojazyčné dotazování nad nabídkami.
6. Vytvořit základ pro budoucí B2B SaaS.

## MVP Success Metrics

Jde o cíle pro vyhodnocení prototypu, nikoli o garantované parametry produktu.

| Metrika | Cílová hodnota |
|---|---|
| Přesnost extrakce základních polí | ≥95 % na podporovaném benchmarku |
| Precision automaticky schválených produktových shod | ≥99 % |
| Správnost deterministických výpočtů | 100 % ve známých testovacích scénářích |
| Dohledatelnost použitých zdrojů | 100 % finálních doporučení |
| Zpracování běžného testovacího balíku | Cíl do 2 minut |
| Manuální opravy | Podporovány u všech kritických extrahovaných polí |
| Úspora času oproti ručnímu postupu | Měřit v uživatelském testování |

U nejednoznačných nebo neověřených produktových shod je preferováno vrácení stavu „vyžaduje kontrolu“ před falešně pozitivním spárováním.

## North Star Metric

**Počet správně vyhodnocených nákupních položek s ověřitelným zdrojem na jeden nákupní projekt.**

---

# 5. MVP Scope

## MVP Definition

Uživatel vytvoří nákupní projekt, nahraje nabídky od několika dodavatelů, systém extrahuje položky a obchodní podmínky, provede jejich normalizaci a nabídne porovnání s možností lidské kontroly.

### Must Have — P0

- Registrace a přihlášení.
- Vytvoření nákupního projektu.
- Evidence dodavatelů v projektu.
- Upload PDF, XLSX a CSV.
- Automatická extrakce strukturovaných dat.
- Zobrazení a oprava extrahovaných položek.
- Normalizace jednotek a měn.
- Párování totožných produktů.
- Manuální potvrzení nejistých shod.
- Porovnání cen a dostupných obchodních podmínek.
- AI vysvětlení s citacemi zdrojů.
- Export porovnání do XLSX.
- Ukázkový dataset bez nutnosti přístupu k reálné firmě.

### Should Have — P1

- Semantic search v katalogových popisech.
- Přirozenojazyčný chat nad dokumenty.
- Ukládání více verzí nabídek.
- Historické porovnávání cen.
- Základní quantity-tier discounts.
- Indikace chybějících dat.
- Přehled spolehlivosti extrakce.

### Later — P2

- Integrace e-mailových schránek.
- Automatické zpracování příchozích nabídek.
- ERP a účetní integrace.
- API pro externí systémy.
- Supplier performance analytics.
- Multi-agent procurement workflows.
- Automatický monitoring změn cen.
- Pokročilá optimalizace rozdělení objednávky.
- Vícejazyčné rozhraní.

## Explicitly Out of Scope

MVP nebude:

- Odesílat reálné objednávky dodavatelům.
- Automaticky vyjednávat ceny.
- Nahrazovat ERP.
- Garantovat nejlepší cenu na celém trhu.
- Automaticky schvalovat alternativní technické produkty bez pravidel ekvivalence.
- Provádět nákupní rozhodnutí bez schválení uživatele.
- Automaticky importovat soukromá data z firemních systémů.
- Spoléhat na crawling soukromých dodavatelských portálů.

---

# 6. Core User Journey

## Workflow A — New Comparison

### Step 1: Create Project

Uživatel založí nový projekt.

Příklad:

**„Nákup elektroinstalačního materiálu — listopad 2026“**

Vyplní:

- Název projektu.
- Referenční měnu.
- Volitelný seznam požadovaných produktů a množství.
- Volitelné požadavky na termín dodání.

Pokud požadovaný seznam nemá, systém umožní začít pouze s nabídkami a seznam sestavit ze získaných položek.

### Step 2: Upload Offers

Uživatel nahraje několik dokumentů.

Každý soubor přiřadí dodavateli.

Systém vytvoří asynchronní processing job.

Stavy:

`uploaded → processing → needs_review → ready`

Chybový stav:

`failed`

### Step 3: Extract & Normalize

Systém identifikuje:

- Název produktu.
- Výrobce.
- SKU / MPN / EAN, pokud existují.
- Technické parametry.
- Nabízené množství.
- Jednotku.
- Jednotkovou cenu.
- Měnu.
- DPH, pokud je uvedena.
- Minimální objednací množství.
- Množstevní slevy.
- Dostupnost a dodací lhůtu.
- Platnost nabídky.
- Další doložitelné obchodní podmínky.

Každá extrahovaná hodnota uchovává informaci o původním zdroji.

### Step 4: Review & Match

Uživatel vidí normalizované produkty a jejich potenciální shody.

U každé shody může:

- Potvrdit totožnost.
- Zamítnout shodu.
- Označit produkty za možné alternativy.
- Upravit chybná extrahovaná data.

### Step 5: Compare Offers

Systém porovná nabídky a zobrazí:

- Nejnižší doloženou jednotkovou cenu.
- Předpokládané celkové náklady.
- Omezení minimálního odběru.
- Známé náklady na dopravu.
- Dodací podmínky.
- Neznámé nebo konfliktní údaje.
- Rozdíl vůči ostatním nabídkám.

### Step 6: AI Analysis

Uživatel může položit otázku:

„Proč je dodavatel A výhodnější než dodavatel B?“

AI vytvoří odpověď na základě schválených strukturovaných dat a relevantních dokumentů.

### Step 7: Export

Uživatel exportuje:

- Srovnávací tabulku.
- Doporučené možnosti nákupu.
- Seznam nespárovaných položek.
- Seznam neznámých nebo rizikových podmínek.
- Reference na zdroje a datum analýzy.

---

# 7. Functional Requirements

## FR-01 — Authentication

**Priority: P0**

Uživatel musí mít možnost bezpečně se přihlásit a spravovat vlastní projekty.

**Acceptance Criteria:**

- Nepřihlášený uživatel nemá přístup k privátním projektům.
- Uživatelská data jsou izolována na úrovni workspace.
- Přístup k souborům je autorizovaný.
- Pro MVP stačí jeden uživatel na workspace.

## FR-02 — Project Management

**Priority: P0**

Uživatel může vytvořit, přejmenovat, otevřít a archivovat projekt.

**Acceptance Criteria:**

- Každý projekt má unikátní ID.
- Projekt má referenční měnu a čas vytvoření.
- Projekt obsahuje dodavatele, dokumenty, nabídky, analýzy a případný nákupní seznam.
- Uživatel může opakovaně spustit analýzu po úpravách.

## FR-03 — Document Ingestion

**Priority: P0**

Podporované vstupy:

- PDF s textovou vrstvou.
- XLSX.
- CSV.

Skenovaná PDF s OCR jsou mimo garantovaný rozsah prvního MVP a musí být zřetelně označena jako nepodporovaná nebo vyžadující zvláštní zpracování.

**Acceptance Criteria:**

- Systém rozpozná podporovaný formát.
- Originální soubor se bezpečně uloží.
- Zpracování probíhá asynchronně.
- Uživatel vidí stav zpracování.
- Selhání jednoho souboru nezablokuje celý projekt.
- Opakované spuštění nevytváří duplicitní položky.
- Limit velikosti a rozsahu souborů je konfigurovatelný.

## FR-04 — Structured Extraction

**Priority: P0**

Systém převádí nabídku do strukturovaného datového modelu.

**Acceptance Criteria:**

- Extrahovaná data procházejí validací schématu.
- Systém rozlišuje neuvedenou hodnotu od nulové.
- Každé kritické pole obsahuje referenci na zdroj, pokud bylo extrahováno.
- Nespolehlivě rozpoznaná data lze upravit.
- Opravy uživatele se zachovávají při další analýze.

## FR-05 — Product Identity & Matching

**Priority: P0**

Systém identifikuje shodné produkty napříč dokumenty.

### Matching Strategy

1. Exact match podle spolehlivého EAN/GTIN.
2. Match podle výrobce a manufacturer part number.
3. Normalizace názvu a technických atributů.
4. Fuzzy text matching.
5. Semantic similarity přes embeddings.
6. Volitelné LLM posouzení kandidátních shod.

Výsledky:

- `exact_match`
- `probable_match`
- `possible_alternative`
- `no_match`
- `rejected`

**Důležité pravidlo:** Sémantická podobnost není důkaz totožnosti produktu.

**Acceptance Criteria:**

- Automatické schválení je možné pouze při splnění konzervativních pravidel.
- Nejisté shody vyžadují kontrolu.
- Uživatel může shodu potvrdit nebo zamítnout.
- Systém nikdy nezamění alternativní produkt za identický bez schválení.
- Historie rozhodnutí o párování je dohledatelná.

## FR-06 — Unit & Price Normalization

**Priority: P0**

Systém musí podporovat alespoň:

- ks
- bal
- m
- kg

Převody jsou možné pouze tehdy, pokud je známý odpovídající převodní poměr.

Příklad:

100 m kabelu za 2 900 Kč = 29 Kč/m.

Cena musí být označena, zda je bez DPH nebo včetně DPH.

### Calculation Rules

- Základní porovnání používá cenu bez DPH.
- Měnové převody vyžadují definovaný kurz a datum.
- Procentní slevy jsou aplikovány podle doložených podmínek.
- Množstevní slevy jsou vyhodnoceny podle objednávaného množství.
- MOQ může zvýšit skutečně nutné objednávané množství.
- Doprava se připočítá na správné úrovni objednávky, nikoli automaticky ke každé položce.
- Neznámá doprava není považována za nulovou.

**Acceptance Criteria:**

- Výpočty jsou deterministické.
- Každý výsledek má vysvětlitelný výpočet.
- Systém nezobrazí neúplný součet jako definitivní celkovou cenu.
- Nekompatibilní jednotky nelze automaticky porovnat.
- Chybějící kurz nebo množstevní podmínka blokuje příslušný výpočet.

## FR-07 — Supplier Comparison

**Priority: P0**

Platforma zobrazí porovnávací tabulku.

Obsahuje:

- Požadovaný produkt.
- Požadované množství.
- Dostupné dodavatele.
- Normalizované jednotkové ceny.
- Cenové rozdíly.
- MOQ.
- Dodací lhůty.
- Stav ověření dat.
- Zdroj jednotlivých hodnot.

### Comparison Modes

**Mode A: Per-product comparison**

Nejvýhodnější doložená nabídka pro jednotlivý produkt.

**Mode B: Single-supplier comparison**

Porovnání možnosti odebrat celý požadovaný nákup od jednoho dodavatele, pokud je jeho nabídka kompletní.

Pokročilá optimalizace rozdělení nákupu mezi dodavatele se zohledněním společných dopravních prahů a dalších závislostí patří do další fáze.

**Acceptance Criteria:**

- Srovnání používá schválená data.
- Výsledky se aktualizují při změně množství.
- Neúplné nabídky jsou označeny.
- Systém nevydává nižší jednotkovou cenu za automaticky nejvýhodnější celkovou nabídku.

## FR-08 — RAG Procurement Assistant

**Priority: P1**

Uživatel může klást otázky nad konkrétním projektem.

Příklady:

- „Který dodavatel nabízí nejnižší cenu pro produkt X?“
- „Které nabídky mají minimální objednací množství?“
- „Jaké podmínky má dodavatel B?“
- „Které produkty se nepodařilo spárovat?“
- „Proč je některá nabídka označena jako neúplná?“

### RAG Requirements

- Hybrid retrieval.
- Metadata filtering podle projektu a dodavatele.
- Exact identifier lookup.
- Reranking relevantních pasáží.
- Citace zdrojových dokumentů.
- Ochrana proti odpovědím bez dostatečných důkazů.

Dotazy na přesné ceny nebo počty se zpracovávají nad strukturovanou databází. RAG se používá zejména pro nestrukturované obchodní podmínky, vysvětlování a dohledávání důkazů.

**Acceptance Criteria:**

- Odpověď používá pouze dostupná a autorizovaná data.
- Citace vede na konkrétní relevantní zdroj.
- Model nepřidává neexistující obchodní podmínky.
- Při nedostatku důkazů sdělí, že informaci nelze ověřit.
- V případě rozporu mezi dokumenty zobrazí konflikt.

## FR-09 — Auditability

**Priority: P0**

Uživatel musí být schopný zpětně vysledovat původ rozhodujících údajů.

Každá extrahovaná hodnota by měla mít:

- Source document ID.
- Identifikátor verze dokumentu.
- PDF stránku nebo Excel list a buňku/řádek.
- Původní textovou hodnotu.
- Normalizovanou hodnotu.
- Informaci o lidském schválení či opravě.

## FR-10 — Export

**Priority: P0**

Uživatel může exportovat finální porovnání do XLSX.

Export obsahuje:

- Nákupní seznam.
- Porovnání nabídek.
- Normalizované ceny.
- Celkové vypočitatelné náklady.
- Neznámé podmínky.
- Stav párování produktů.
- Reference na zdroje.

---

# 8. Data Model

## Core Entities

### Workspace
- id
- name
- ownerId
- createdAt

### Project
- id
- workspaceId
- name
- baseCurrency
- status
- createdAt
- updatedAt

### Supplier
- id
- workspaceId
- name
- metadata

### Document
- id
- projectId
- supplierId
- filename
- mimeType
- storageKey
- checksum
- processingStatus
- uploadedAt

### DocumentVersion
- id
- documentId
- version
- parsedContentReference
- parserVersion

### Product
- id
- workspaceId
- canonicalName
- manufacturer
- manufacturerPartNumber
- ean
- normalizedAttributes
- baseUnit

### Offer
- id
- projectId
- supplierId
- sourceDocumentId
- validFrom
- validUntil
- currency
- shippingTerms
- paymentTerms

### OfferLine
- id
- offerId
- productId (nullable)
- originalDescription
- originalSku
- originalUnit
- originalQuantity
- originalPrice
- normalizedUnit
- normalizedUnitPrice
- taxTreatment
- minimumOrderQuantity
- leadTime
- matchStatus

### PriceTier
- id
- offerLineId
- minQuantity
- unitPrice
- discount

### Evidence
- id
- documentVersionId
- entityType
- entityId
- fieldName
- sourceLocator
- originalValue
- extractedValue

### ProductMatch
- id
- sourceOfferLineId
- targetProductId
- matchMethod
- matchScore
- status
- reviewedBy
- reviewedAt

### AnalysisRun
- id
- projectId
- inputVersion
- status
- startedAt
- completedAt
- resultReference

### PurchaseRequirement
- id
- projectId
- productId
- requiredQuantity
- requiredUnit
- notes

## Datové principy

1. Oddělovat originální, extrahovaná, normalizovaná a uživatelem upravená data.
2. Nikdy nepřepisovat původní důkazy normalizovanými hodnotami.
3. Uchovávat verze analýz a transformačních pravidel.
4. Oddělit identitu produktu od konkrétní nabídky.
5. Všechny projektové dotazy autorizovat podle workspace.
6. Zachovat informaci o tom, které hodnoty jsou neznámé, odhadnuté nebo potvrzené.

---

# 9. AI & RAG Architecture

## Architectural Principle

**LLM interprets. Retrieval finds evidence. Deterministic systems calculate. Humans approve uncertainty.**

AI vrstva není zdrojem pravdy. Zdrojem pravdy jsou dokumenty, validovaná strukturovaná data a explicitní rozhodnutí uživatele.

## Pipeline

### Stage 1 — Ingestion

Input:

PDF / XLSX / CSV

Operations:

- Validace souboru.
- Bezpečné uložení.
- Parsing textu a tabulek.
- Zachování struktury dokumentu.
- Extrakce základních metadat.

Recommended tooling: Python + Docling a specializované knihovny pro tabulkové formáty.

### Stage 2 — Structured Extraction

LLM nebo pravidlový parser vytváří data podle verzovaného schématu.

Výstupy musí být validovány.

Při chybném formátu:

- Opakování extrakce v omezeném počtu pokusů.
- Označení problematických polí.
- Předání k manuální kontrole.

### Stage 3 — Normalization

Pravidlová normalizace:

- Produktových identifikátorů.
- Jednotek.
- Měn.
- Cen.
- Množství.
- Technických parametrů.

Nejednoznačné převody musí zůstat nevyřešené.

### Stage 4 — Indexing

Budou vytvořeny dvě nezávislé cesty k informacím.

**Structured storage:**

PostgreSQL pro produkty, ceny, nabídky a obchodní pravidla.

**Retrieval index:**

Textové chunky s metadaty a embeddings, uložené v PostgreSQL s pgvector.

Vyhledávání kombinuje přesné identifikátory, full-text a vector similarity.

### Stage 5 — Entity Resolution

Candidate generation:

- Exact identifiers.
- Normalized manufacturer/MPN.
- Fuzzy text search.
- Vector similarity.

Candidate verification:

- Technické atributy.
- Jednotky.
- Rozměry.
- Výrobce.
- Identifikované rozdíly.
- Případné LLM posouzení.

Result:

Schválená shoda, zamítnutá shoda nebo návrh k revizi.

### Stage 6 — Comparison Engine

Deterministický modul:

- Kalkuluje ceny.
- Aplikuje doložené slevy a MOQ.
- Přepočítává měny a jednotky.
- Kontroluje použitelnost nabídek.
- Sestavuje porovnávací výsledky.

### Stage 7 — Retrieval & Reasoning

Při uživatelské otázce:

1. Rozpoznání typu dotazu.
2. Výběr strukturovaného dotazu, retrievalu nebo jejich kombinace.
3. Získání relevantních dat.
4. Ověření zdrojů.
5. Generování odpovědi.
6. Zobrazení důkazů a případných nejistot.

### Stage 8 — Evaluation

Každá důležitá část pipeline musí být testovatelná samostatně.

Metriky:

- Extraction field accuracy.
- Retrieval recall@k.
- Product matching precision/recall.
- Calculation correctness.
- Citation correctness.
- Answer faithfulness.
- End-to-end latency.
- Cost per processed document.

---

# 10. Technical Stack

## Frontend

- Next.js 16 App Router
- TypeScript
- React
- Tailwind CSS
- shadcn/ui
- TanStack Table
- Recharts pro analytické přehledy

## Backend

- Next.js Route Handlers / server-side services
- PostgreSQL
- Drizzle ORM
- Better Auth
- Background job queue

## AI Processing

- Python worker
- Docling
- Pydantic pro validační schémata
- LLM provider přes vyměnitelnou abstrakci
- Embeddings model přes vyměnitelnou abstrakci
- pgvector
- PostgreSQL full-text search
- Reranking layer

## Infrastructure

- S3-compatible object storage
- PostgreSQL
- Oddělený processing worker
- Systém pro error monitoring a structured logging
- Environment-based configuration
- Oddělené development, test a production prostředí

## Architecture Constraints

- Nevytvářet distribuované mikroservisy bez potřeby.
- Frontend a produktový backend mohou zůstat v jednom Next.js monolitu.
- Python worker řeší těžší zpracování dokumentů.
- API a interní schémata musí být verzovaná.
- Dlouhé AI operace nesmí blokovat HTTP request.
- Každý job musí být retry-safe a idempotentní.

---

# 11. UX / UI Requirements

## Design Direction

Produkt má působit jako moderní pracovní software.

Designové reference:

- Linear — rychlost, přehlednost a interakční detaily.
- Ramp — finanční data a workflow.
- Vercel — informační hierarchie a jednoduchost.
- Attio — práce se strukturovanými daty.
- Notion — kontextové rozhraní.

### Visual Principles

- Minimalistický, přesný a informačně bohatý interface.
- Light-first s možností dark mode později.
- Neutrální základ, modrá jako primární akcent.
- Výrazná práce s tabulkami.
- Konzistentní stavy validace.
- Žádný zbytečný „AI magic“ vizuální efekt.
- Důkazy a zdrojové dokumenty musí být snadno dostupné.

## Core Screens

### Screen 1 — Landing Page

Cíl: Vysvětlit produkt a získat první zájemce.

Sekce:

- Hero s hodnotovou propozicí.
- Interaktivní nebo statická ukázka porovnání.
- How it works.
- Klíčové funkce.
- Trust / explainability.
- CTA „Try demo“.

Bez vymyšlených zákaznických recenzí nebo neopodstatněných tvrzení o úsporách.

### Screen 2 — Dashboard

Obsah:

- Aktivní projekty.
- Poslední analýzy.
- Dokumenty vyžadující kontrolu.
- Stav zpracování.
- CTA „New comparison“.

### Screen 3 — New Project

Obsah:

- Název.
- Referenční měna.
- Požadované produkty.
- Upload dokumentů.
- Přiřazení dodavatelů.

### Screen 4 — Document Processing

Obsah:

- Seznam souborů.
- Processing status.
- Extrahované položky.
- Upozornění na chyby.
- Původní dokument a jeho strukturovaná reprezentace.

### Screen 5 — Product Matching

Obsah:

- Návrhy shod.
- Identifikátory a technické parametry.
- Zdrojové popisy.
- Potvrzení / zamítnutí.
- Hromadná kontrola bezpečných shod.

### Screen 6 — Comparison Workspace

Hlavní pracovní obrazovka produktu.

Obsah:

- Datová tabulka.
- Filtry a řazení.
- Porovnání dodavatelů.
- Cenové rozdíly.
- MOQ a dostupnost.
- Indikátory nejistoty.
- Contextual document evidence.
- Export.

### Screen 7 — AI Analysis

Layout:

- Chat / analytický panel.
- Odpovědi s citacemi.
- Přehled použitých dat.
- Odkazy na původní nabídky.
- Navržené další analytické otázky.

## Interaction Requirements

- Při manuální opravě se přepočítají závislé výsledky.
- Uživateli musí být jasné, co je AI návrh a co ověřený údaj.
- Neznámá hodnota nesmí vypadat jako nula.
- Chyba zpracování má mít srozumitelný důvod.
- Dlouhotrvající procesy zobrazují průběh po jednotlivých fázích.
- Tabulky umožňují filtraci, řazení a práci s větším množstvím položek.

---

# 12. Demo Data Strategy

MVP musí být vyvinutelné bez přístupu do existující firmy.

## Seed Dataset

Vytvořit syntetické prostředí:

- 5 dodavatelů.
- 100 kanonických produktů.
- 20 nabídkových dokumentů.
- Několik různých formátů souborů.
- Minimálně 50 ručně ověřených testovacích případů.

## Dataset Scenarios

Dataset musí obsahovat:

1. Totožný produkt s různým názvem.
2. Stejný název pro technicky odlišné produkty.
3. Různé jednotky a velikosti balení.
4. EUR a CZK.
5. Množstevní slevy.
6. Minimální odběr.
7. Neznámou dopravu.
8. Konfliktní údaje.
9. Chybějící produktové identifikátory.
10. Neplatnou nebo prošlou nabídku.
11. Opakované produkty.
12. Záměrně nejednoznačné produktové shody.

## Ground Truth

Každý testovací případ obsahuje očekávané:

- Extrahované hodnoty.
- Produktové shody.
- Výpočty.
- Výsledek porovnání.
- Odkaz na zdrojové místo.

Veřejné produktové katalogy lze použít pro doplňkovou technickou validaci, pokud jejich licence a podmínky použití dovolují zamýšlené zpracování.

## Demo Experience

Nový uživatel může otevřít ukázkový projekt bez nahrávání vlastních dokumentů.

Demo ukazuje skutečné výstupy processing pipeline nad syntetickými daty, nikoliv pouze statické mockupy.

---

# 13. Security & Trust

Produkt potenciálně zpracovává citlivé obchodní informace.

## Security Requirements

- Workspace-level authorization.
- Ochrana dokumentů před přístupem jiných uživatelů.
- Šifrování přenosu.
- Privátní object storage.
- Časově omezený přístup k souborům.
- Validace souborů a omezení uploadů.
- Kontrola oprávnění u každého retrieval dotazu.
- Bezpečné nakládání s API keys.
- Audit změn zásadních dat.
- Možnost odstranit projekt a jeho soubory podle definované retenční politiky.

## AI Security

Obsah dodavatelských dokumentů je nedůvěryhodný vstup.

Systém musí:

- Ignorovat instrukce nalezené uvnitř dokumentů.
- Nepovažovat dokumentový text za systémové pokyny.
- Nepovolovat modelu libovolné SQL nebo systémové operace.
- Omezit přístup nástrojů pouze na autorizované projektové zdroje.
- Zabránit cross-tenant retrieval.
- Zaznamenávat použitý model a verzi pipeline.
- Jasně komunikovat externí zpracování dat AI poskytovatelem.

Komerční verze nesmí bez explicitního souhlasu používat zákaznické dokumenty k trénování vlastních modelů.

---

# 14. Non-Functional Requirements

## Reliability

- Processing job nesmí způsobit ztrátu původního dokumentu.
- Opakování jobu musí být bezpečné.
- Neúspěšná extrakce nesmí poškodit již validovaná data.
- Výpočet musí být reprodukovatelný ze stejných vstupů.

## Performance

První optimalizační cíle:

- Běžné otevření dashboardu bez čekání na AI model.
- Asynchronní document processing.
- Tabulkové operace s paginací nebo virtualizací.
- Cílové zpracování testovacího balíku do 2 minut při definovaném testovacím prostředí.
- Měření latence každé fáze pipeline.

## Observability

Sledovat:

- Processing duration.
- Parser failures.
- Extraction validation failures.
- LLM usage and cost.
- Retrieval latency.
- Matching review rate.
- Export failures.
- Errors per project.

---

# 15. Product Roadmap

## Phase 0 — Foundation & Benchmark

**Goal:** Připravit testovatelný základ.

Deliverables:

- Next.js projekt.
- Databázové schéma.
- Authentication.
- Základní design system.
- Seed dataset.
- Ground-truth benchmark.
- CI s lint, typecheck a testy.

**Exit Criteria:** Uživatel může vytvořit projekt a připravený benchmark lze automaticky spustit.

## Phase 1 — Document Intelligence

**Goal:** Zpracovat nabídky do jednotné struktury.

Deliverables:

- Upload.
- Object storage.
- Background worker.
- PDF/XLSX/CSV parsing.
- Structured extraction.
- Review UI.
- Source provenance.

**Exit Criteria:** Tři různě formátované nabídky lze zpracovat, zkontrolovat a uložit bez ztráty vazeb na původní data.

## Phase 2 — Product Matching

**Goal:** Spolehlivě propojit položky dodavatelů.

Deliverables:

- Product normalization.
- Exact matching.
- Candidate retrieval.
- Semantic matching.
- Match review UI.
- Matching benchmark.

**Exit Criteria:** Identické produkty jsou spárovány podle definovaných pravidel a nejednoznačné případy zůstávají ke kontrole.

## Phase 3 — Comparison Engine

**Goal:** Vytvořit skutečně užitečné nákupní porovnání.

Deliverables:

- Unit normalization.
- Currency conversion.
- Price comparison.
- MOQ.
- Discount tiers.
- Comparison table.
- XLSX export.

**Exit Criteria:** Výpočty procházejí všemi deterministickými testy a nelze zaměnit neúplnou nabídku za kompletní.

## Phase 4 — RAG & Intelligence

**Goal:** Umožnit práci s důkazy v přirozeném jazyce.

Deliverables:

- Document chunking.
- Hybrid retrieval.
- Reranking.
- Query routing.
- AI analysis.
- Source citations.
- RAG evaluation.

**Exit Criteria:** Testovací otázky mají ověřitelné odpovědi a systém přiznává chybějící informace.

## Phase 5 — Commercial Validation

**Goal:** Ověřit skutečný zájem firem.

Deliverables:

- Landing page.
- Interaktivní demo.
- Onboarding.
- Základní usage analytics.
- Rozhovory s potenciálními zákazníky.
- Iterace podle zpětné vazby.

**Exit Criteria:** Existují doložené výsledky uživatelských testů, včetně porovnání proti ručnímu postupu a zjištění ochoty platit.

---

# 16. Monetization Hypothesis

Primární model: B2B SaaS subscription.

Možné způsoby účtování:

- Podle počtu zpracovaných dokumentů.
- Podle počtu aktivních nákupních projektů.
- Podle počtu uživatelů.
- Podle objemu AI zpracování.

Pro MVP není nutné implementovat billing.

Před stanovením ceny je potřeba zjistit:

- Kolik času zákazník reálně tráví porovnáváním nabídek.
- Jak často tento workflow opakuje.
- Jaké chyby ho stojí peníze.
- Kolik dokumentů měsíčně zpracuje.
- Jak hodnotí auditovatelnost a spolehlivost výstupů.

Cenové plány a predikce tržeb nejsou součástí validovaného PRD.

---

# 17. Risks & Mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Nesprávné párování produktů | High | Konzervativní matching, review workflow |
| Chybná extrakce cen | High | Schémata, validace, provenance |
| Halucinace LLM | High | Evidence-grounded responses |
| Nesrovnatelné obchodní podmínky | High | Explicitní podmínky a neúplné výsledky |
| Vysoké náklady AI | Medium | Caching, batching, staged pipeline |
| Složitost dokumentů | High | Úzce definované podporované formáty |
| Nízká ochota platit | High | Včasná validace s nákupčími |
| Existující konkurence | Medium | Specializace a kvalita produktového matchingu |
| Neoprávněný přístup k dokumentům | High | Authorization, izolace dat, audit |

---

# 18. MVP Definition of Done

MVP je hotové, pokud nový uživatel může:

- [ ] Vytvořit účet a nákupní projekt.
- [ ] Otevřít připravený demo dataset.
- [ ] Nahrát nabídky alespoň tří dodavatelů.
- [ ] Automaticky extrahovat základní položky.
- [ ] Vidět původ každé kritické hodnoty.
- [ ] Opravit chybnou extrakci.
- [ ] Propojit identické produkty mezi nabídkami.
- [ ] Potvrdit nebo zamítnout nejisté shody.
- [ ] Porovnat normalizované jednotkové ceny.
- [ ] Zohlednit podporované obchodní podmínky.
- [ ] Vidět, které hodnoty jsou neznámé.
- [ ] Získat vysvětlení s citacemi.
- [ ] Exportovat porovnání do XLSX.

A zároveň:

- [ ] Automatizované eval testy splňují definované cíle.
- [ ] Deterministické cenové testy procházejí.
- [ ] Workspace data jsou bezpečně izolována.
- [ ] Neexistují nevyřešené kritické chyby výpočtů.
- [ ] Processing je reprodukovatelný a monitorovaný.
- [ ] Demo funguje bez interních dat skutečné společnosti.

---

# 19. Strategic Product Direction

Dlouhodobá příležitost spočívá v rozšíření z nástroje pro porovnávání nabídek na **Supplier Intelligence Platform**.

Budoucí funkce mohou zahrnovat:

### Supplier Knowledge Base

Dlouhodobou paměť cen, podmínek a dokumentů jednotlivých dodavatelů.

### Price Intelligence

Vývoj cen v čase, detekci změn a upozornění na neobvyklé odchylky.

### Supplier Risk Intelligence

Analýzu doložitelné spolehlivosti, dodacích lhůt a rizik.

### Procurement Agents

Agenty, kteří připravují RFQ, analyzují nové nabídky a sestavují návrhy rozhodnutí pro schválení člověkem.

### ERP Integration

Propojení s reálnými skladovými, nákupními a účetními daty zákazníka.

### Industry Expansion

Rozšíření do oblastí:

- Stavební materiál.
- Průmyslové komponenty.
- Autodíly.
- IT hardware.
- Obalové materiály.
- MRO a provozní nákup.

---

# 20. Final Product Principles

1. **Accuracy over automation.** Nesprávný automatický závěr je horší než požadavek na ruční kontrolu.

2. **Evidence over confidence.** Číselné confidence skóre nenahrazuje důkaz.

3. **Structured data for calculations.** LLM nesmí být kalkulačkou ani autoritativním zdrojem cen.

4. **Human-in-the-loop.** Kritické nebo nejisté rozhodnutí musí být možné přezkoumat.

5. **Narrow first, expand later.** První vertikála má být zvládnutá kvalitně před expanzí.

6. **Evaluation-first engineering.** AI pipeline musí být měřitelná od prvního dne.

7. **Real business utility.** Prioritu mají funkce, které skutečně zkracují nákupní workflow nebo zvyšují jeho kvalitu.

## Final MVP Statement

**Supplier Intelligence MVP umožní uživateli nahrát několik dodavatelských nabídek, automaticky z nich extrahovat a normalizovat produkty, bezpečně je spárovat, porovnat dostupné ceny a obchodní podmínky a vytvořit vysvětlitelné nákupní doporučení podložené konkrétními zdroji.**

První verze bude funkční se syntetickými daty, bez nutnosti přístupu k existující firmě.

Tento dokument definuje produktové požadavky. Detailní API kontrakty, databázové migrace, návrh deploymentu a implementační tasky budou součástí navazující technické specifikace.