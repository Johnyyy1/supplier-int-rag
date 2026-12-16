# Inference economics (M5.2, estimate)

What Copilot inference could cost per customer size. **This is a model built from assumptions, not a measurement and not a price list.** It makes no claim about profitability, and nothing is billed. Re-run it with measured usage once a commercial model has been evaluated.

```sh
node scripts/cost-model.ts                                    # defaults below
node scripts/cost-model.ts --input 57073 --output 2128        # M4 p95 turn
node scripts/cost-model.ts --cached-share 0.5 --tiers pilot:3:5,team:15:15
AI_PRICING_JSON='{"openai:<model>":{…,"verifiedAt":"YYYY-MM-DD"}}' node scripts/cost-model.ts
```

## Inputs

| Input | Default | Basis |
|---|---|---|
| Input tokens per turn | 28,990 | M4 Qwen 3.5 9B dev run, mean (all calls of a turn summed). Other models tokenize differently and may need fewer steps. |
| Output tokens per turn | 1,368 | same run |
| Cached share of input | 0 | prompt caching not configured yet; system prompt and tool schemas are a stable prefix, so caching is a likely saving |
| Prices | `src/server/ai/pricing.ts` + `AI_PRICING_JSON` | Anthropic list prices verified 2026-12-16; OpenAI and Gemini not verified, supply them yourself |
| Tiers (users × turns per user per workday × 21 days) | small 5 × 10, medium 25 × 10, large 100 × 10 | **assumption**; no customer usage exists yet. The pilot is meant to measure it. |

## Output with the defaults (USD per month, list price, before tax)

| Model | Per turn | Small (1,050 turns) | Medium (5,250) | Large (21,000) |
|---|---|---|---|---|
| claude-opus-5-5 | 0.143 | 150 | 752 | 3,010 |
| claude-sonnet-5-5 | 0.072 | 75 | 376 | 1,505 |
| claude-haiku-5-5 | 0.0036 | 3.8 | 19 | 75 |
| Local (Ollama) | 0 API | hardware and operations not modelled | | |

With the M4 p95 turn (57k input, 2.1k output) and half the input cached, Sonnet 5.5 is about 0.081 per turn. The hard per-turn ceiling (`AI_COPILOT_MAX_COST_USD`, default 0.50) bounds the worst case at 0.50 × turns.

## What is not included

- Extraction and embeddings: the default extraction is deterministic (no model), embeddings are local or optional. Add them if a paid extraction model is enabled.
- Retries after a crash (tokens spent before the crash are lost; request-key replay prevents duplicate charges only for completed turns).
- Infrastructure (database, storage, compute), support, taxes, currency conversion, volume discounts.
- Quality: the cheapest model is only an option if it passes the safety gates in [provider-evaluation.md](provider-evaluation.md).

## Controls already in place

Per-turn token and cost ceilings, per-user rate limits (`RATE_LIMIT_COPILOT`, default 20 per 5 min), per-user and per-workspace concurrent turn caps, and a cost estimate stored with every answer (`copilot_messages.metrics.costUsd`) so actual spend per workspace can be summed during the pilot.
