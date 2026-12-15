# Milestone 3 retrieval baseline

On 2026-12-15, remote main was `32688f4`. Its GitHub Actions run succeeded. M2.2 was 13 commits ahead at `138e72b`, with main as its merge base. The engineering report's commit table ends at the parent `37361f7` because `138e72b` adds the report itself. The remote already had the same M2.2 HEAD and open PR #5. Local main was 36 commits behind remote main. M3 branches from the verified M2.2 tip.

From `138e72b`, run `EVAL_DATABASE_URL=<marked si_eval> node eval/retrieval/run.ts --ollama`. This replaces data in the marked evaluation database. The diagnostic runner uses the same judgments ordered by fixture position and emits ranking details with `--details`. Local Ollama, `qwen3-embedding:0.6b`, 1024 dimensions, 12 current documents and 16 queries. The repeated run reproduced all aggregate relevance metrics.

| Mode | Recall@3 | Precision@3 | MRR@3 | nDCG@3 | Mean ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| Exact + lexical | .6875 | .2500 | .7500 | .7016 | 1.97 |
| Vector | .6563 | .2500 | .7188 | .6544 | 17.63 |
| Hybrid | .7813 | .2917 | .8438 | .7794 | 27.08 |

| Query with missing gold at rank 3 | Modes | Diagnosis |
| --- | --- | --- |
| payment terms | all | English hit ranks first. Czech invoice maturity shares no lexical tokens and its vector rank is outside the cutoff. |
| splatnost faktur | all | Czech hit ranks first. English payment clause has the reciprocal bilingual mismatch. |
| platnost nabidky | vector | Exact folded lexical tokens retrieve the Czech validity clause. Semantic neighbors are other commercial topics. |
| skladem | vector | Lexical stock token succeeds. The short Czech query does not rank the stock evidence in the vector top three. |
| when does the quote expire | all | English paraphrase versus Czech clause. Lexical has no candidate and vector ranks lead time and payment higher. |
| jak dlouho čekáme na expedici | lexical | Czech paraphrase versus English lead time. An unrelated Czech validity hit is lexical noise. |
| cost of transport | all | Lexical has no candidates. Vector and hybrid retrieve the English charge only, omitting the Czech free-delivery threshold. |
| discount for bulk purchases | all | Generic English overlap ranks fees ahead of the Czech quantity discount. The relevant clause has no lexical overlap and its vector misses the cutoff. |

All other queries fully retrieved their judgments in all modes. Every missed passage was in the indexed corpus. One CSV row per document means this baseline cannot diagnose chunk boundaries, table relationships, missing surrounding context, or citation support. Stale versions, obsolete runs and a foreign workspace were deliberately seeded and excluded. There are no judgments for conflicts, unanswerable questions, historical access, or stale catalog members. Short all-numeric identifiers are also absent.

An initial intervention should target bilingual procurement terminology and inflected forms while leaving numeric literals and identifiers intact. An additional reranker cannot recover an absent lexical candidate. Section expansion requires separate evidence of benefit. The frozen M3 synthetic judgments were authored from fixtures before implementation and cover these blind spots. The original 16 queries serve as development and regression data.
