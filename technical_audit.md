# Bodhi — Technical Audit & Post-Transformation Verification Report

Updated: 2026-12-07
Repository Root: `D:\Bodhi`
Git Base Commit: `0220a1b`

---

## 1. Initial Baseline vs. Post-Transformation State

- **Baseline before changes**: `30/30` tests passed across 10 suites (`npm --prefix backend test`), root `package.json` `"test"` exited `1`, `oxlint` passed with 1 warning, `vite build` succeeded.
- **Confirmed P0–P4 defects identified and resolved in-place**:
  1. Strict citation parsing (`path:line`, `L10-L25`, root-level files, paths with spaces, traversal rejection), duplicate symbol disambiguation, strict symbol/line-range ownership verification, separated verification dimensions (`overall_status`, `citation_validity`, `symbol_validity`, `line_range_validity`, `claim_support`), and deterministic claim-to-evidence checks (`evidenceVerifier.service.js`).
  2. 96-character holdback buffered stream secret sanitizer preventing split-token leaks prior to SSE token emission (`mentor.service.js`), explicit `onStatus` & `onReset` stream fallback events preventing response concatenation (`aiRouter.service.js`, `mentor.controller.js`, `AIMentorPage.jsx`), and accurate disconnect abort detection (`req.on("aborted")` + premature `res.on("close")` without aborting on `req` body close).
  3. Unified `v1` embedding contract metadata (`CodeChunk.js`, `aiRouter.service.js`), compatibility gating (`isEmbeddingCompatible`), and non-destructive `POST /api/v1/repositories/:repositoryId/reembed` (`embedding.service.js`).
  4. Non-destructive versioned snapshot re-indexing (`activeIndexVersion` atomic pointer activation, rollback cleanup of failed `nextVersion`, incremental `contentHash` file reuse, atomic `ByteBudgetManager` reservations, continuation chunk reporting in `astChunker.js`, legacy unique index migration helper `ensureSnapshotIndexes` in `db.js`).
  5. Cancellable job queue with `AbortSignal` propagation (`jobQueue.js`, `githubService.js`, `POST /analyze/cancel`) and lease-heartbeat worker recovery (`recoverStalledJobs` in `analysis.service.js`).
  6. 14-language polyglot verification (`polyglotFixtures.test.js`): **13 languages AST-verified** (`JavaScript`, `TypeScript`, `Python`, `Java`, `C`, `C++`, `Go`, `Rust`, `C#`, `PHP`, `Kotlin`, `Swift`, `Shell`), **Ruby** routed to an explicitly labeled non-AST fallback (`tree-sitter-ruby.wasm` external scanner incompatible with `web-tree-sitter@0.20.8`), and `.h` C/C++ header disambiguation (`fileClassifier.js`, `treeSitterParser.js`).
  7. Hybrid RRF retrieval (`hybridRetrieval.service.js`) with full-snapshot vector candidate scan, conversation-history token accounting, and strict `<untrusted_repository_data>` prompt-injection defense; `AITelemetry` MongoDB persistence (`mentor.service.js`); `X-Request-Id` request correlation (`app.js`, `errorHandler.js`); frontend cancel/warning/graph-bound UX (`AnalysisPage.jsx`, `AIMentorPage.jsx`, `ArchitecturePage.jsx`); workspace scripts (`package.json`) and documentation (`README.md`, `BODHI_CONTINUATION.md`).

---

## 2. Final Verification Results (Observed)

| Check | Command | Result |
| --- | --- | --- |
| Backend Test Suite | `npm --prefix d:\Bodhi\backend test` | **66 passed, 0 failed across 18 suites** |
| Retrieval & Verification Benchmark | Included (`tests/retrievalBenchmark.test.js`, 50 queries) | `recall@5 = 1.0`, `recall@1 = 0.7333`, `MRR = 0.8537`, `citationPath = 1.0`, `lineRange = 1.0`, `claimSupport = 1.0`, `hallucinationCatch = 1.0`, `avgLatency = 0.94ms`, `avgContextTokens = 151` |
| Frontend Linter | `npm --prefix d:\Bodhi\frontend run lint` | **0 errors, 1 pre-existing warning** (`src/context/ThemeContext.jsx:56`) |
| Frontend Production Build | `npm --prefix d:\Bodhi\frontend run build` | **Succeeded** (`dist/` built in `7.68s`, `2973` modules) |
| HTTP Server Health Probe | `GET http://127.0.0.1:5099/api/v1/health` | **HTTP 200**, `X-Request-Id` header set, separated `server`, `databaseReady`, `queue`, and `ai` fields |

> **Mocked vs. Live Scope**: All offline backend unit/mocked tests pass (`npm test`, with opt-in live suites skipped when `BODHI_TEST_MONGODB_URI` / `BODHI_TEST_GITHUB_LIVE` / `BODHI_TEST_GROQ_API_KEY` / `BODHI_TEST_GEMINI_LIVE` are unset). Live validation has executed against **disposable Docker `mongo:7`** (`mongodb.integration.test.js`: **7 passed, 0 failed**; `semanticRetrieval.test.js`: **8 passed, 0 failed**; `geminiEmbeddings.test.js`: **5 passed, 0 failed** proving real MongoDB `3072d` `gemini` / `gemini-embedding-001` vector scan & `128d` exclusion), **live GitHub API (`expressjs/cors`) + Docker `mongo:7`** (`githubIngestion.integration.test.js`: **3 passed, 0 failed**; 32 HTTP calls, `200: 30`, `ERR_CANCELED: 2`, avg `274ms`, `x-ratelimit-remaining: 28/60`), and **Day 3 MongoDB RAG + controlled provider failure-path tests** (`aiRagValidation.integration.test.js`: **4 passed, 0 failed**; `vectorScanCount=1`, `compatibleVectors=1`, `semanticStatus="lexical_feature_hash"`, `verifiedStatus="verified"`).
>
> **Day 7 Migration Safety Audit**: Added `inFlightReembeds` coalescing in `embedding.service.js` and `backend/tests/migrationSafety.test.js` (**3 passed, 0 failed** against disposable `mongo:7`), verifying 128d snapshot retention on batch-1/batch-2/wrong-dim/abort failures, `repository.save()` failure idempotency, and overlapping re-embed coalescing. Important limitation: `reembedRepositoryChunks` overwrites `CodeChunk` vectors in place once all batches succeed (no second `local-hash` snapshot is retained); rollback works by setting `EMBEDDING_PROVIDER=local-hash` (lexical fallback stays functional) and re-running `/reembed`. `/api/v1/health` exposes only `ai.provider` (`groq`); verify the active embedding provider/model safely via `GET /api/v1/repositories/:id/mentor/capabilities` (`embeddings` object). **GO for migrating one low-risk repository first.**
>
> **Day 8 Final Production Migration Hardening**:
> - **Fail-closed Gemini config**: `env.js` fails `NODE_ENV=production` startup if `EMBEDDING_PROVIDER=gemini` without `GEMINI_API_KEY`; `aiRouter.service.js` (`getActiveEmbeddingContract`, `embedTexts`) refuses silent `local-hash` fallback in strict mode (`NODE_ENV=production` or `AI_ENABLE_FALLBACK=false` or `options.strict=true`) while preserving dev/test fallback; `logger.js` redacts `AIza...` keys.
> - **Partial `bulkWrite` & `repository.save()` recovery**: `reembedRepositoryChunks` is **not** multi-document atomic (`CodeChunk.bulkWrite(..., { ordered: false })` + `repository.save()`). On partial `bulkWrite` failure, `isEmbeddingCompatible()` prevents mixed `128d`/`3072d` vector scoring while keeping lexical/symbol/path retrieval active, and retrying `reembedRepositoryChunks` embeds only remaining stale chunks without duplication. On `repository.save()` failure after `bulkWrite`, `Repository.embeddingMetadata` is temporarily stale relative to `CodeChunk` vectors; `embedding.service.js` now detects and repairs stale `embeddingMetadata` on retry even when `staleChunks.length === 0`, without re-calling Gemini.
> - **Verification**: `day8MigrationHardening.test.js` with `BODHI_TEST_MONGODB_URI=mongodb://127.0.0.1:27019/bodhi_disposable_test`: **6 passed, 0 failed, 0 skipped**. Full backend suite (`npm --prefix d:\Bodhi\backend test`): **84 passed, 0 failed across 34 suites**. **GO for a single-repository production migration.**
>
> **Day 9 Production Gemini Migration Verification**:
> - Added `backend/tests/day9MigrationVerification.test.js` and fixed `GeminiEmbeddingAdapter._fetchWithTimeout` in `backend/src/services/ai/geminiEmbeddingAdapter.js` so internal timeout aborts normalize to `504 AI_TIMEOUT` instead of `502 AI_PROVIDER_ERROR`.
> - **Test Isolation Fix**: `node --test tests/*.test.js` runs all 8 MongoDB integration files concurrently; sharing a single `BODHI_TEST_MONGODB_URI` database caused cross-suite `dropDatabase()`/`deleteMany({})` races. Added `backend/tests/helpers/disposableMongo.js` (`resolveIsolatedDisposableUri`) so each integration file uses an isolated local disposable database (`<baseDbName>_<slug>`) with all safety guards preserved.
> - **Verification**: Two consecutive full runs of `BODHI_TEST_MONGODB_URI=mongodb://127.0.0.1:27019/bodhi_disposable_test npm --prefix d:\Bodhi\backend test` both passed **101 passed, 0 failed across 36 suites** (opt-in live Groq/Gemini/GitHub API suites skipped when credentials/flags are unset).
> - **Recommendation**: **GO for single-repository production migration** on Render once `GEMINI_API_KEY` and `EMBEDDING_PROVIDER=gemini` are configured and verified via `/api/v1/health` + `/mentor/capabilities` before triggering `POST /api/v1/repositories/:id/reembed`.
