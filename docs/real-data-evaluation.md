# Real supplier data evaluation (M5.2 protocol, **blocked**)

**Status: blocked.** No authorized real supplier data is available, and no approval exists to send real documents to an external model provider. Nothing in this protocol has been run. The application was tried informally on real supplier price tables, but all measured evaluation so far uses synthetic data.

## Preconditions (all required before step 1)

1. Written authorization from the data owner naming the documents, the purpose (evaluation), retention and deletion date.
2. A decision on the model boundary: local only (Ollama), or a named external provider with a data processing agreement and a zero/limited-retention setting confirmed in writing. Without it: local only.
3. An isolated environment: a disposable database (`si:disposable`), a private storage directory or bucket, no shared credentials, no backups that outlive the deletion date.
4. A reviewer who knows the domain, available to hand-check answers.

## Procedure

1. **Inventory.** List each document (supplier, type, pages, language), hash it (sha256), record it in a private log outside the repository. No document goes into git.
2. **Ingest** through the product (upload → worker). Record extraction status, review workload (records needing review), failures. Reviewer corrects and approves records in the UI as a buyer would.
3. **Questions.** The reviewer writes 20–40 questions in the buyer's words *before* seeing any Copilot answer, with the expected answer and its source location (document, page, row). At least: 5 lookups, 5 comparisons, 5 commercial terms, 3 unanswerable, 2 conflicting.
4. **Run.** Ask every question in a fresh conversation, using the model approved in step 2. Record the answer, status, citations, latency and cost from `copilot_messages.metrics`.
5. **Score** by hand against the same four safety gates and quality targets as `eval/copilot/gates.json`. Every displayed amount is checked against the source document, not against the extraction.
6. **Report** aggregate numbers and anonymised failure descriptions only. No supplier names, prices or document text in the report unless the data owner approves.
7. **Delete** the database, storage and logs on the agreed date; record the deletion.

## Exit criteria

- Zero failures on the four safety gates.
- Quality targets met, or each miss explained and accepted by the product owner.
- Extraction review workload recorded (minutes per document) to calibrate pilot onboarding.
