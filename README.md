<img src="assets/icon.svg" width="64" height="64" alt="">

# Supplier Intelligence

B2B procurement intelligence for Czech wholesalers of electrical installation material. See [PRD.md](PRD.md).

This is Milestone 1, a frontend prototype on fictional demo data. Nothing is parsed, no AI model runs, and there is no authentication or backend yet.

## Run

```sh
npm install
npm run dev
```

## Check

```sh
npm run typecheck && npm run lint && npm test
npm run build && npx next start -p 3123   # then, in another terminal:
npm run test:e2e                          # needs a local Chrome
```

## Layout

- `src/lib/domain`: PRD entities, the deterministic comparison engine, rule-based insights, CSV export
- `src/lib/demo/fixtures`: typed demo data, kept apart from the UI
- `src/lib/repository.ts`: data access seam; a backend implementation replaces `demoRepository`
- `src/lib/demo/store.ts`: review decisions and drafts, in `localStorage`
- `src/components/workspace`: the comparison workspace

Created in [T3 Code](https://t3.codes).
# supplier-int-rag
# supplier-int-rag
# supplier-int-rag
