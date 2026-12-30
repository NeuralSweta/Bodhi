# Bodhi RAG Evaluation Report: Bodhi & Passport Grounded RAG Benchmark (2.0.0)

- **Generated At**: 2026-12-29T08:23:57.456Z
- **Evaluation Mode**: `full` (promptVersion: `mentor-v1`)
- **Counts**: Total=20, Passed=1, Failed=9, Skipped=0, Errored=10

## Repositories Evaluated
- **NeuralSweta/Bodhi** (`6b0c1a4e187d2b05cffdbc77`) — status: `evaluated`, activeIndexVersion: `2`, commit: `0220a1b14c665c325a225fe385e2b44547155781`
- **jaredhanson/passport** (`6b33388a776ccbdf094db301`) — status: `evaluated`, activeIndexVersion: `1`, commit: `217018dbc46dcd4118dd6f2c60c8d97010c587f8`

## Metrics & Scoring Methodology

### Retrieval Metrics (Deterministic)
- **Hit Rate@K**: 1
- **Recall@K**: 1
- **MRR**: 0.9167
- **Expected Evidence Match Rate**: N/A (not reliably calculable)

### Answer & Grounding Metrics
- **Citation File Accuracy** (*deterministic*): 0.685
- **Citation Evidence Accuracy** (*deterministic*): 0.4
- **Unsupported-Question Refusal Rate** (*deterministic/heuristic*): 1
- **Expected Answer Criteria Coverage** (*heuristic*): 0.9444
- **Cross-File Reasoning Success** (*heuristic*): 1
- **Cases Flagged for Manual Review**: 19

### Operational Metrics (Deterministic)
- **Successful Request Rate**: 0.5
- **Average Latency (ms)**: 289854.1
- **Total Retries**: 24
- **Token Usage**: 63347 — *Observed from provider across 10/20 executed cases*

## Per-Question Results
| ID | Repo | Category | Status | Recall@K | Criteria | Citations | Reason |
|---|---|---|---|---|---|---|---|
| BODHI-01 | NeuralSweta/Bodhi | architecture | failed | 1 | 0.75 | backend/src/app.js, backend/server.js | Mixed citation validity (includes unretrieved or unresolved path) |
| BODHI-02 | NeuralSweta/Bodhi | file_function | failed | 1 | 1 | backend/services/githubService.js | Verification status is partially_verified |
| BODHI-03 | NeuralSweta/Bodhi | cross_file | failed | 1 | 1 | backend/src/modules/analysis/analysis.service.js, backend/src/jobs/jobQueue.js, backend/services/githubService.js, backend/src/app.js, analysis.controller.js | Contradictory claims detected against indexed evidence |
| BODHI-04 | NeuralSweta/Bodhi | retrieval_relevance | failed | 1 | 0.75 | backend/src/jobs/jobQueue.js | Verification status is partially_verified |
| BODHI-05 | NeuralSweta/Bodhi | citation_verification | failed | 1 | 1 | none | Missing explicit file citation in answer |
| BODHI-06 | NeuralSweta/Bodhi | unsupported | passed | N/A (not reliably calculable) | N/A (not reliably calculable) | backend/server.js, backend/services/githubService.js | — |
| BODHI-07 | NeuralSweta/Bodhi | architecture | failed | 1 | 1 | backend/server.js, backend/package.json, backend/src/config/db.js | Contradictory claims detected against indexed evidence |
| BODHI-13 | NeuralSweta/Bodhi | file_function | errored | N/A (not reliably calculable) | N/A (not reliably calculable) | none | AI_RATE_LIMIT: groq rate limit reached. Please wait and try again. |
| BODHI-20 | NeuralSweta/Bodhi | cross_file | errored | N/A (not reliably calculable) | N/A (not reliably calculable) | none | AI_RATE_LIMIT: groq rate limit reached. Please wait and try again. |
| BODHI-27 | NeuralSweta/Bodhi | retrieval_relevance | errored | N/A (not reliably calculable) | N/A (not reliably calculable) | none | AI_RATE_LIMIT: groq rate limit reached. Please wait and try again. |
| PASSPORT-01 | jaredhanson/passport | architecture | errored | N/A (not reliably calculable) | N/A (not reliably calculable) | none | AI_RATE_LIMIT: groq rate limit reached. Please wait and try again. |
| PASSPORT-02 | jaredhanson/passport | file_function | errored | N/A (not reliably calculable) | N/A (not reliably calculable) | none | AI_RATE_LIMIT: groq rate limit reached. Please wait and try again. |
| PASSPORT-03 | jaredhanson/passport | cross_file | failed | 1 | 1 | lib/authenticator.js, lib/framework/connect.js, lib/sessionmanager.js, middleware/initialize.js | Contradictory claims detected against indexed evidence |
| PASSPORT-04 | jaredhanson/passport | retrieval_relevance | failed | 1 | 1 | lib/authenticator.js, lib/index.js | Verification status is partially_verified |
| PASSPORT-05 | jaredhanson/passport | citation_verification | failed | 1 | 1 | none | Missing explicit file citation in answer |
| PASSPORT-06 | jaredhanson/passport | unsupported | errored | N/A (not reliably calculable) | N/A (not reliably calculable) | none | AI_RATE_LIMIT: groq rate limit reached. Please wait and try again. |
| PASSPORT-07 | jaredhanson/passport | architecture | errored | N/A (not reliably calculable) | N/A (not reliably calculable) | none | AI_RATE_LIMIT: groq rate limit reached. Please wait and try again. |
| PASSPORT-13 | jaredhanson/passport | file_function | errored | N/A (not reliably calculable) | N/A (not reliably calculable) | none | AI_RATE_LIMIT: groq rate limit reached. Please wait and try again. |
| PASSPORT-20 | jaredhanson/passport | cross_file | errored | N/A (not reliably calculable) | N/A (not reliably calculable) | none | AI_RATE_LIMIT: groq rate limit reached. Please wait and try again. |
| PASSPORT-27 | jaredhanson/passport | retrieval_relevance | errored | N/A (not reliably calculable) | N/A (not reliably calculable) | none | AI_RATE_LIMIT: groq rate limit reached. Please wait and try again. |
