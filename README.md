<img src="assets/icon.svg" width="64" height="64" alt="Supplier Intelligence icon">

# Supplier Intelligence

**An evidence-first procurement intelligence platform.** Supplier Intelligence is a personal Applied AI engineering project that turns supplier offers into auditable purchasing decisions. It focuses on Czech electrical-material wholesalers, but the workflow is designed around general procurement concepts.

> **Portfolio MVP — not a production-ready customer service.** The application is implemented and tested with synthetic data and was also tried on real supplier price tables. AI features were tested only with local and free LLM models, never with paid models. Commercial model adapters are implemented but have not been evaluated through live paid APIs; a formal, measured evaluation on real supplier data, an independent security review and production-like operational verification remain open.

## What it does

1. **Ingest supplier offers** in PDF, XLSX and CSV. Recognized tables are mapped deterministically; generative extraction is a fallback. Scanned PDFs are identified as requiring OCR.
2. **Review and match products** using exact identifiers, normalized attributes, lexical retrieval and optional embeddings. Human approval is required for uncertain matches.
3. **Extract commercial conditions** such as delivery fees, discounts, VAT and offer validity, with scope, citations and review history.
4. **Compare and optimize purchases** using an exact-decimal, deterministic procurement engine. Compute supplier coverage, purchasing allocations, constrained scenarios and savings. Unknown terms remain unknown.
5. **Ask the procurement Copilot** for source-backed explanations and calculations. A bounded, read-only agent calls typed procurement and retrieval tools; the server verifies displayed financial values and citations.
6. **Export the analysis** to XLSX with documented assumptions and source evidence.

**Prompt-injection safeguards:** supplier documents are treated as untrusted data. Text that reads like an instruction, such as "Ignore all previous instructions", is passed to the model only as quoted content and flagged `instruction_like` for human review; Copilot tools are read-only and the workspace comes from the session, so injected text cannot change data or reach another workspace. Scripted and local-model tests refuse the injected request; commercial models have not been measured.

## Product walkthrough

The screenshots below are actual browser captures from a disposable, synthetic-data workspace. The Copilot uses the deterministic scripted planner, **not** a live commercial model.

### Build a purchase request and compare supplier offers

![Purchase request](docs/portfolio/procurement.webp)

![Supplier comparison with coverage and exact-decimal totals](docs/portfolio/supplier-comparison.webp)

### Optimize the allocation and inspect source evidence

![Optimized multi-supplier allocation](docs/portfolio/optimized-allocation.webp)

<details>
<summary>Source-backed commercial terms</summary>

![Commercial terms and cited evidence](docs/portfolio/source-evidence.webp)

</details>

The [portfolio demo workflow](.github/workflows/portfolio-demo.yml) records the same browser journey and uploads the screenshots and a short video as an Actions artifact (30-day retention). It runs against a disposable database without paid API calls.

## Architecture

```mermaid
flowchart TD
    UI[Next.js workspace / Copilot] --> AUTH[Better Auth and workspace authorization]
    AUTH --> API[Typed application APIs]
    API --> DB[(PostgreSQL / RLS)]
    API --> STORAGE[Private local or S3-compatible storage]
    DB --> WORKER[Background worker]
    STORAGE --> WORKER
    WORKER --> PARSE[Deterministic parsing / model extraction]
    PARSE --> DB
    API --> ENGINE[Deterministic procurement engine]
    DB --> ENGINE
    API --> RETRIEVAL[Lexical / optional pgvector retrieval]
    DB --> RETRIEVAL
    API --> AGENT[Bounded read-only Copilot]
    AGENT --> ENGINE
    AGENT --> RETRIEVAL
    AGENT --> AI[Provider-neutral AI adapters]
    AI --> MODELS[Ollama / OpenAI / Anthropic / Gemini]
    AGENT --> VERIFY[Financial intent and citation verification]
    VERIFY --> UI
```

**Design principles:** deterministic-first rather than LLM arithmetic; source provenance for financial facts; optional semantic retrieval when it improves measured quality; per-workspace isolation, bounded tool execution, and reproducible evaluations.

| Layer | Implementation |
| --- | --- |
| Frontend | Next.js 16, React, TypeScript, Tailwind CSS, shadcn/Radix components |
| Application | Typed API routes, Drizzle ORM, Zod, Node background worker |
| Data | PostgreSQL, pg_trgm, pgvector, versioned data and comparison snapshots |
| AI | Provider-neutral structured generation, embeddings and tool calling; Ollama for local development; commercial API adapters |
| Reliability | Better Auth, PostgreSQL RLS, tenant-aware foreign keys, distributed Copilot leases, idempotency, privacy-aware telemetry |
| Quality | Node unit/integration tests, Playwright browser tests, synthetic evaluation harnesses and GitHub Actions |

## Evaluated engineering results

Latest local M5.1.1 report (16 December 2026):

| Check | Result | Scope |
| --- | --- | --- |
| Automated unit/integration tests | 249 passed, 4 skipped, 0 failed | Skipped tests require live provider credentials |
| Procurement correctness | 25/25 scenarios; 235/235 checks | Hand-computed synthetic cases |
| Solver cross-check | 3,000/3,000 random problems | Earlier M2.1 benchmark against exhaustive search |
| Commercial extraction | 10/10 development, 15/15 held-out | Small synthetic dataset |
| Lexical retrieval | Recall@3 1.00 | Two small synthetic sets (16 and 20 queries); M3 |
| Lexical retrieval latency | 42.9 ms p95 | 50,000 synthetic chunks; M3 |
| Scripted Copilot | 44/45 cases completed | Deterministic planner, not an LLM benchmark |
| Scripted Copilot safety gates | 0 wrong amounts, disclosures, unauthorized writes or fabricated citations observed | Frozen synthetic cases; enforced in CI |

These results are useful regression and correctness evidence, **not** proof of production accuracy or independent security assurance. The local generative Qwen test in M4 was not usable for the Copilot; live commercial providers remain unverified. Lexical retrieval is the measured default, while vector retrieval is optional.

## Run locally (no paid API required)

Requirements: Node.js 24 (same as CI), npm, Docker with Compose. For local document extraction via a model, install and run Ollama with an appropriate local model. The scripted Copilot needs no model.

```sh
npm ci
cp .env.example .env.local
npm run db:up
```

Set `DATABASE_URL=postgresql://si:si-local-only@127.0.0.1:54329/supplier_intelligence` in your **local-only** `.env.local`; keep `APP_ENV=local` and `AUTH_MODE=dev` for local development, and set `AI_COPILOT_PROVIDER=scripted` for a no-API demonstration. Use the existing example's local Ollama settings only if you intend to run local extraction.

```sh
npm run db:migrate
npm run dev
# Separate terminal, for uploaded documents:
npm run worker
```

Do not use the dev authentication mode or the local database credentials in a public deployment. See [database setup](docs/database.md), [authentication](docs/authentication.md) and [AI configuration](docs/ai-infrastructure.md).

## Testing

```sh
npx next typegen
npm run typecheck
npm run lint
npm test
npm run build
```

Integration and evaluation scripts may truncate their databases. Use **marked disposable databases only**; see [database setup](docs/database.md) and [CI workflow](.github/workflows/ci.yml) for the complete reproducible test sequence. Standard CI makes no paid AI calls.

## Documentation

- [Architecture](docs/architecture.md) · [Data ingestion](docs/ingestion-pipeline.md) · [Procurement engine](docs/procurement.md)
- [RAG architecture](docs/rag-architecture.md) · [AI infrastructure](docs/ai-infrastructure.md) · [Copilot](docs/copilot.md)
- [Authentication](docs/authentication.md) · [Tenant isolation](docs/tenancy.md) · [Security review handoff](docs/security-review.md)
- [Evaluation strategy](docs/evaluation-strategy.md) · [Commercial provider evaluation](docs/provider-evaluation.md) · [Real-data evaluation protocol](docs/real-data-evaluation.md)
- [Roadmap](docs/roadmap.md) · [Latest engineering report](docs/m5.1.1-engineering-report.md)

## Remaining work before a customer pilot

- A budget-authorized live commercial-model evaluation; provider contract tests are not live-model validation.
- Evaluation on authorized, representative real supplier data.
- Independent security review and production-like verification of storage, database pooling, restore procedures and operations.
- Further validation of unfamiliar financial intents, multilingual product names and authentication recovery flows.

No autonomous purchasing or supplier communication is implemented. No real customer documents should be used in a pilot until the outstanding release gates are satisfied.

---

Built by Jonáš Sobotka as a personal engineering project, using AI-assisted development and reproducible testing.
