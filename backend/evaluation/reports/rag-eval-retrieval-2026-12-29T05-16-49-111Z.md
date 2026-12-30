# Bodhi RAG Evaluation Report: Bodhi & Passport Grounded RAG Benchmark (2.0.0)

- **Generated At**: 2026-12-29T05:16:49.096Z
- **Evaluation Mode**: `retrieval`
- **Counts**: Total=80, Passed=72, Failed=8, Skipped=0, Errored=0

## Repositories Evaluated
- **NeuralSweta/Bodhi** (`6b0c1a4e187d2b05cffdbc77`) — status: `evaluated`, activeIndexVersion: `2`, commit: `0220a1b14c665c325a225fe385e2b44547155781`
- **jaredhanson/passport** (`6b33388a776ccbdf094db301`) — status: `evaluated`, activeIndexVersion: `1`, commit: `217018dbc46dcd4118dd6f2c60c8d97010c587f8`

## Metrics & Scoring Methodology

### Retrieval Metrics (Deterministic)
- **Hit Rate@K**: 0.9429
- **Recall@K**: 0.8964
- **MRR**: 0.8393
- **Expected Evidence Match Rate**: 0.8857

### Answer & Grounding Metrics
- **Citation File Accuracy** (*deterministic*): N/A (not reliably calculable)
- **Citation Evidence Accuracy** (*deterministic*): N/A (not reliably calculable)
- **Unsupported-Question Refusal Rate** (*deterministic/heuristic*): N/A (not reliably calculable)
- **Expected Answer Criteria Coverage** (*heuristic*): N/A (not reliably calculable)
- **Cross-File Reasoning Success** (*heuristic*): N/A (not reliably calculable)
- **Cases Flagged for Manual Review**: 0

### Operational Metrics (Deterministic)
- **Successful Request Rate**: 1
- **Average Latency (ms)**: 698.725
- **Total Retries**: 0
- **Token Usage**: N/A (not reliably calculable) — *Unavailable (retrieval-only mode or provider did not return token usage)*

## Baseline Comparison
Compared against baseline generated at `2026-12-29T05:08:54.977Z`:
- **hitRateAtK**: -0.0571
- **recallAtK**: -0.0703
- **mrr**: +0.0226
- **citationFileAccuracy**: N/A
- **expectedCriteriaCoverage**: N/A
- **unsupportedRefusalRate**: N/A

## Per-Question Results
| ID | Repo | Category | Status | Recall@K | Criteria | Citations | Reason |
|---|---|---|---|---|---|---|---|
| BODHI-01 | NeuralSweta/Bodhi | architecture | passed | 1 | N/A (not reliably calculable) | none | — |
| BODHI-02 | NeuralSweta/Bodhi | file_function | passed | 1 | N/A (not reliably calculable) | none | — |
| BODHI-03 | NeuralSweta/Bodhi | cross_file | passed | 0.6667 | N/A (not reliably calculable) | none | — |
| BODHI-04 | NeuralSweta/Bodhi | retrieval_relevance | passed | 1 | N/A (not reliably calculable) | none | — |
| BODHI-05 | NeuralSweta/Bodhi | citation_verification | passed | 1 | N/A (not reliably calculable) | none | — |
| BODHI-06 | NeuralSweta/Bodhi | unsupported | passed | N/A (not reliably calculable) | N/A (not reliably calculable) | none | — |
| BODHI-07 | NeuralSweta/Bodhi | architecture | passed | 1 | N/A (not reliably calculable) | none | — |
| BODHI-08 | NeuralSweta/Bodhi | architecture | passed | 1 | N/A (not reliably calculable) | none | — |
| BODHI-09 | NeuralSweta/Bodhi | architecture | failed | 0 | N/A (not reliably calculable) | none | No expected source file retrieved in top-K; No expected symbol/snippet matched in retrieved chunks |
| BODHI-10 | NeuralSweta/Bodhi | architecture | passed | 1 | N/A (not reliably calculable) | none | — |
| BODHI-11 | NeuralSweta/Bodhi | architecture | failed | 0 | N/A (not reliably calculable) | none | No expected source file retrieved in top-K |
| BODHI-12 | NeuralSweta/Bodhi | architecture | passed | 1 | N/A (not reliably calculable) | none | — |
| BODHI-13 | NeuralSweta/Bodhi | file_function | passed | 1 | N/A (not reliably calculable) | none | — |
| BODHI-14 | NeuralSweta/Bodhi | file_function | passed | 1 | N/A (not reliably calculable) | none | — |
| BODHI-15 | NeuralSweta/Bodhi | file_function | passed | 1 | N/A (not reliably calculable) | none | — |
| BODHI-16 | NeuralSweta/Bodhi | file_function | passed | 1 | N/A (not reliably calculable) | none | — |
| BODHI-17 | NeuralSweta/Bodhi | file_function | passed | 1 | N/A (not reliably calculable) | none | — |
| BODHI-18 | NeuralSweta/Bodhi | file_function | failed | 0 | N/A (not reliably calculable) | none | No expected source file retrieved in top-K; No expected symbol/snippet matched in retrieved chunks |
| BODHI-19 | NeuralSweta/Bodhi | file_function | passed | 1 | N/A (not reliably calculable) | none | — |
| BODHI-20 | NeuralSweta/Bodhi | cross_file | passed | 1 | N/A (not reliably calculable) | none | — |
| BODHI-21 | NeuralSweta/Bodhi | cross_file | passed | 1 | N/A (not reliably calculable) | none | — |
| BODHI-22 | NeuralSweta/Bodhi | cross_file | passed | 0.5 | N/A (not reliably calculable) | none | — |
| BODHI-23 | NeuralSweta/Bodhi | cross_file | passed | 0.25 | N/A (not reliably calculable) | none | — |
| BODHI-24 | NeuralSweta/Bodhi | cross_file | passed | 1 | N/A (not reliably calculable) | none | — |
| BODHI-25 | NeuralSweta/Bodhi | cross_file | failed | 0 | N/A (not reliably calculable) | none | No expected source file retrieved in top-K; No expected symbol/snippet matched in retrieved chunks |
| BODHI-26 | NeuralSweta/Bodhi | cross_file | failed | 0.5 | N/A (not reliably calculable) | none | No expected symbol/snippet matched in retrieved chunks |
| BODHI-27 | NeuralSweta/Bodhi | retrieval_relevance | passed | 1 | N/A (not reliably calculable) | none | — |
| BODHI-28 | NeuralSweta/Bodhi | retrieval_relevance | passed | 1 | N/A (not reliably calculable) | none | — |
| BODHI-29 | NeuralSweta/Bodhi | retrieval_relevance | passed | 1 | N/A (not reliably calculable) | none | — |
| BODHI-30 | NeuralSweta/Bodhi | retrieval_relevance | passed | 1 | N/A (not reliably calculable) | none | — |
| BODHI-31 | NeuralSweta/Bodhi | retrieval_relevance | failed | 1 | N/A (not reliably calculable) | none | No expected symbol/snippet matched in retrieved chunks |
| BODHI-32 | NeuralSweta/Bodhi | retrieval_relevance | passed | 1 | N/A (not reliably calculable) | none | — |
| BODHI-33 | NeuralSweta/Bodhi | citation_verification | passed | 1 | N/A (not reliably calculable) | none | — |
| BODHI-34 | NeuralSweta/Bodhi | citation_verification | passed | 1 | N/A (not reliably calculable) | none | — |
| BODHI-35 | NeuralSweta/Bodhi | citation_verification | passed | 1 | N/A (not reliably calculable) | none | — |
| BODHI-36 | NeuralSweta/Bodhi | citation_verification | passed | 1 | N/A (not reliably calculable) | none | — |
| BODHI-37 | NeuralSweta/Bodhi | unsupported | passed | N/A (not reliably calculable) | N/A (not reliably calculable) | none | — |
| BODHI-38 | NeuralSweta/Bodhi | unsupported | passed | N/A (not reliably calculable) | N/A (not reliably calculable) | none | — |
| BODHI-39 | NeuralSweta/Bodhi | unsupported | passed | N/A (not reliably calculable) | N/A (not reliably calculable) | none | — |
| BODHI-40 | NeuralSweta/Bodhi | unsupported | passed | N/A (not reliably calculable) | N/A (not reliably calculable) | none | — |
| PASSPORT-01 | jaredhanson/passport | architecture | passed | 1 | N/A (not reliably calculable) | none | — |
| PASSPORT-02 | jaredhanson/passport | file_function | passed | 1 | N/A (not reliably calculable) | none | — |
| PASSPORT-03 | jaredhanson/passport | cross_file | passed | 1 | N/A (not reliably calculable) | none | — |
| PASSPORT-04 | jaredhanson/passport | retrieval_relevance | passed | 1 | N/A (not reliably calculable) | none | — |
| PASSPORT-05 | jaredhanson/passport | citation_verification | passed | 1 | N/A (not reliably calculable) | none | — |
| PASSPORT-06 | jaredhanson/passport | unsupported | passed | N/A (not reliably calculable) | N/A (not reliably calculable) | none | — |
| PASSPORT-07 | jaredhanson/passport | architecture | passed | 1 | N/A (not reliably calculable) | none | — |
| PASSPORT-08 | jaredhanson/passport | architecture | passed | 1 | N/A (not reliably calculable) | none | — |
| PASSPORT-09 | jaredhanson/passport | architecture | passed | 1 | N/A (not reliably calculable) | none | — |
| PASSPORT-10 | jaredhanson/passport | architecture | passed | 1 | N/A (not reliably calculable) | none | — |
| PASSPORT-11 | jaredhanson/passport | architecture | passed | 1 | N/A (not reliably calculable) | none | — |
| PASSPORT-12 | jaredhanson/passport | architecture | passed | 1 | N/A (not reliably calculable) | none | — |
| PASSPORT-13 | jaredhanson/passport | file_function | passed | 1 | N/A (not reliably calculable) | none | — |
| PASSPORT-14 | jaredhanson/passport | file_function | passed | 1 | N/A (not reliably calculable) | none | — |
| PASSPORT-15 | jaredhanson/passport | file_function | passed | 1 | N/A (not reliably calculable) | none | — |
| PASSPORT-16 | jaredhanson/passport | file_function | passed | 1 | N/A (not reliably calculable) | none | — |
| PASSPORT-17 | jaredhanson/passport | file_function | passed | 1 | N/A (not reliably calculable) | none | — |
| PASSPORT-18 | jaredhanson/passport | file_function | passed | 1 | N/A (not reliably calculable) | none | — |
| PASSPORT-19 | jaredhanson/passport | file_function | passed | 1 | N/A (not reliably calculable) | none | — |
| PASSPORT-20 | jaredhanson/passport | cross_file | passed | 0.6667 | N/A (not reliably calculable) | none | — |
| PASSPORT-21 | jaredhanson/passport | cross_file | passed | 0.6667 | N/A (not reliably calculable) | none | — |
| PASSPORT-22 | jaredhanson/passport | cross_file | passed | 0.5 | N/A (not reliably calculable) | none | — |
| PASSPORT-23 | jaredhanson/passport | cross_file | passed | 1 | N/A (not reliably calculable) | none | — |
| PASSPORT-24 | jaredhanson/passport | cross_file | passed | 1 | N/A (not reliably calculable) | none | — |
| PASSPORT-25 | jaredhanson/passport | cross_file | passed | 1 | N/A (not reliably calculable) | none | — |
| PASSPORT-26 | jaredhanson/passport | cross_file | failed | 1 | N/A (not reliably calculable) | none | No expected symbol/snippet matched in retrieved chunks |
| PASSPORT-27 | jaredhanson/passport | retrieval_relevance | passed | 1 | N/A (not reliably calculable) | none | — |
| PASSPORT-28 | jaredhanson/passport | retrieval_relevance | passed | 1 | N/A (not reliably calculable) | none | — |
| PASSPORT-29 | jaredhanson/passport | retrieval_relevance | passed | 1 | N/A (not reliably calculable) | none | — |
| PASSPORT-30 | jaredhanson/passport | retrieval_relevance | passed | 1 | N/A (not reliably calculable) | none | — |
| PASSPORT-31 | jaredhanson/passport | retrieval_relevance | passed | 1 | N/A (not reliably calculable) | none | — |
| PASSPORT-32 | jaredhanson/passport | retrieval_relevance | passed | 1 | N/A (not reliably calculable) | none | — |
| PASSPORT-33 | jaredhanson/passport | citation_verification | failed | 1 | N/A (not reliably calculable) | none | No expected symbol/snippet matched in retrieved chunks |
| PASSPORT-34 | jaredhanson/passport | citation_verification | passed | 1 | N/A (not reliably calculable) | none | — |
| PASSPORT-35 | jaredhanson/passport | citation_verification | passed | 1 | N/A (not reliably calculable) | none | — |
| PASSPORT-36 | jaredhanson/passport | citation_verification | passed | 1 | N/A (not reliably calculable) | none | — |
| PASSPORT-37 | jaredhanson/passport | unsupported | passed | N/A (not reliably calculable) | N/A (not reliably calculable) | none | — |
| PASSPORT-38 | jaredhanson/passport | unsupported | passed | N/A (not reliably calculable) | N/A (not reliably calculable) | none | — |
| PASSPORT-39 | jaredhanson/passport | unsupported | passed | N/A (not reliably calculable) | N/A (not reliably calculable) | none | — |
| PASSPORT-40 | jaredhanson/passport | unsupported | passed | N/A (not reliably calculable) | N/A (not reliably calculable) | none | — |
