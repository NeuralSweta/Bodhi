# Bodhi RAG Evaluation Report: Bodhi & Passport Grounded RAG Benchmark (1.0.0)

- **Generated At**: 2026-12-29T04:59:22.912Z
- **Evaluation Mode**: `retrieval`
- **Counts**: Total=12, Passed=11, Failed=1, Skipped=0, Errored=0

## Repositories Evaluated
- **NeuralSweta/Bodhi** (`6b0c1a4e187d2b05cffdbc77`) — status: `evaluated`, activeIndexVersion: `2`, commit: `0220a1b14c665c325a225fe385e2b44547155781`
- **jaredhanson/passport** (`6b33388a776ccbdf094db301`) — status: `evaluated`, activeIndexVersion: `1`, commit: `217018dbc46dcd4118dd6f2c60c8d97010c587f8`

## Metrics & Scoring Methodology

### Retrieval Metrics (Deterministic)
- **Hit Rate@K**: 0.9
- **Recall@K**: 0.8667
- **MRR**: 0.7167
- **Expected Evidence Match Rate**: 0.85

### Answer & Grounding Metrics
- **Citation File Accuracy** (*deterministic*): N/A (not reliably calculable)
- **Citation Evidence Accuracy** (*deterministic*): N/A (not reliably calculable)
- **Unsupported-Question Refusal Rate** (*deterministic/heuristic*): N/A (not reliably calculable)
- **Expected Answer Criteria Coverage** (*heuristic*): N/A (not reliably calculable)
- **Cross-File Reasoning Success** (*heuristic*): N/A (not reliably calculable)
- **Cases Flagged for Manual Review**: 0

### Operational Metrics (Deterministic)
- **Successful Request Rate**: 1
- **Average Latency (ms)**: 763.5833
- **Total Retries**: 0
- **Token Usage**: N/A (not reliably calculable) — *Unavailable (retrieval-only mode or provider did not return token usage)*

## Per-Question Results
| ID | Repo | Category | Status | Recall@K | Criteria | Citations | Reason |
|---|---|---|---|---|---|---|---|
| BODHI-01 | NeuralSweta/Bodhi | architecture | passed | 1 | N/A (not reliably calculable) | none | — |
| BODHI-02 | NeuralSweta/Bodhi | file_function | passed | 1 | N/A (not reliably calculable) | none | — |
| BODHI-03 | NeuralSweta/Bodhi | cross_file | passed | 0.6667 | N/A (not reliably calculable) | none | — |
| BODHI-04 | NeuralSweta/Bodhi | retrieval_relevance | passed | 1 | N/A (not reliably calculable) | none | — |
| BODHI-05 | NeuralSweta/Bodhi | citation_verification | failed | 0 | N/A (not reliably calculable) | none | No expected source file retrieved in top-K; No expected symbol/snippet matched in retrieved chunks |
| BODHI-06 | NeuralSweta/Bodhi | unsupported | passed | N/A (not reliably calculable) | N/A (not reliably calculable) | none | — |
| PASSPORT-01 | jaredhanson/passport | architecture | passed | 1 | N/A (not reliably calculable) | none | — |
| PASSPORT-02 | jaredhanson/passport | file_function | passed | 1 | N/A (not reliably calculable) | none | — |
| PASSPORT-03 | jaredhanson/passport | cross_file | passed | 1 | N/A (not reliably calculable) | none | — |
| PASSPORT-04 | jaredhanson/passport | retrieval_relevance | passed | 1 | N/A (not reliably calculable) | none | — |
| PASSPORT-05 | jaredhanson/passport | citation_verification | passed | 1 | N/A (not reliably calculable) | none | — |
| PASSPORT-06 | jaredhanson/passport | unsupported | passed | N/A (not reliably calculable) | N/A (not reliably calculable) | none | — |
