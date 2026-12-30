# Bodhi (बोधि) — AI-Powered Repository Intelligence & Bilingual Mentor

Bodhi transforms any public GitHub repository into a searchable, verifiable architectural workspace with multi-language AST extraction, dependency & entry-point mapping, hybrid RAG retrieval, and an interactive **English + Hinglish AI Mentor** supporting text and voice.

---

## Core Architecture

- **Backend (`backend/`)**: Node.js + Express 5 + MongoDB/Mongoose 9 + `web-tree-sitter` WASM AST parsers + Groq/OpenAI-compatible/local AI routing + in-process leased job queue.
- **Frontend (`frontend/`)**: React 19 + Vite 8 + Tailwind CSS 3 + `@xyflow/react` dependency graph + `react-syntax-highlighter` file explorer + Web Speech API voice controls & Whisper STT fallback.
- **Dual API Surface**:
  - **Modular v1 (`/api/v1/repositories/*`)**: Versioned snapshot indexing, job status polling & cancellation, re-embedding, scoped architecture & symbol queries, file tree/content retrieval, SSE streaming mentor chat, audio transcription, and conversation CRUD.
  - **Legacy Compatible (`/api/repository/*`)**: Preserved synchronous `POST /api/repository/analyze` endpoint.

---

## Quick Start (Local Development)

### Prerequisites
- Node.js 20+
- MongoDB (local instance or MongoDB Atlas connection string)
- Optional: `GITHUB_TOKEN` (raises GitHub REST API rate limits from 60 to 5,000 requests/hour)
- AI Provider key: `GROQ_API_KEY` (or `OPENAI_API_KEY` / `LOCAL_AI_BASE_URL` e.g. Ollama)

### 1. Install Dependencies
```bash
npm --prefix backend install
npm --prefix frontend install
```

### 2. Configure Environment
Copy `backend/.env.example` to `backend/.env` and set your credentials (`MONGODB_URI`, `GROQ_API_KEY`, optional `GITHUB_TOKEN`, `CORS_ORIGIN`). Never commit `.env` files.

### 3. Run Development Servers
```bash
# Terminal 1: Backend API (default http://localhost:5000)
npm run dev:backend

# Terminal 2: Frontend Vite Dev Server (default http://localhost:5173)
npm run dev:frontend
```

---

## Indexing, Retrieval & Verification Pipeline

1. **Versioned Snapshot Re-indexing (`analysis.service.js`)**:
   - New analyses write to `indexVersion = (activeIndexVersion || 0) + 1`.
   - Unchanged files matching prior snapshot `contentHash` are reused without re-fetching from GitHub.
   - An atomic `ByteBudgetManager` prevents concurrent workers from exceeding `MAX_INDEXED_CONTENT_BYTES`.
   - On any failure or cancellation (`POST /analyze/cancel`), only the candidate `nextVersion` is removed while the previous `activeIndexVersion` remains intact.
   - On database connect (`db.js`), legacy non-versioned unique indexes (`repositoryId_1_path_1`, `repositoryId_1_fileId_1_chunkIndex_1`) are dropped cleanly before syncing `indexVersion`-scoped unique indexes.
2. **Polyglot Extraction & Disambiguation (`parserRegistry.js`, `fileClassifier.js`)**:
   - **13 languages** parsed via Tree-sitter WASM AST: JavaScript, TypeScript (`.ts`/`.tsx`), Python, Java, C, C++, Go, Rust, C#, PHP, Kotlin, Swift, Shell.
   - `.h` headers are disambiguated between C and C++ using C++ markers and repository context, flagging residual ambiguity cleanly.
   - **Ruby (`.rb`)** and structured config/docs (`package.json`, `.md`, `.yml`, `Dockerfile`, etc.) use explicitly labeled `fallback` extractors (`tree-sitter-ruby.wasm` external scanner crashes under `web-tree-sitter@0.20.8`, so Ruby AST is intentionally disabled until upgraded).
3. **Hybrid Retrieval (`hybridRetrieval.service.js`)**:
   - Combines path/importance ranking, symbol search, MongoDB `$text` search, 1-hop relationship graph expansion, and embedding cosine similarity fused with **Reciprocal Rank Fusion (RRF)** under strict token budgets (accounting for conversation history tokens).
   - Untrusted code/docs are fenced inside `<untrusted_repository_data>...</untrusted_repository_data>` with prompt-injection pattern neutralization.
4. **Evidence Verification & Secret-Safe Streaming (`evidenceVerifier.service.js`, `mentor.service.js`, `aiRouter.service.js`)**:
   - Citations (`path:line`, `path:L10-L25`, paths with spaces) are validated against indexed files, line bounds, and symbols; traversal (`../`) and host paths are stripped.
   - Verification reports separated dimensions (`citation_validity`, `symbol_validity`, `line_range_validity`, `claim_support`, `overall_status`).
   - SSE streams buffer trailing characters (`96`-char holdback) so split-token secrets are redacted before leaving the server, and emit explicit `status` / `reset` events if a fallback route triggers mid-stream.

---

## Key API Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/v1/health` | Server, DB readiness, queue stats, and AI provider config status |
| `POST` | `/api/v1/repositories` | Register a public GitHub repository |
| `POST` | `/api/v1/repositories/:id/analyze` | Queue background analysis (`{ force: boolean }`) |
| `POST` | `/api/v1/repositories/:id/analyze/cancel` | Abort active/queued analysis job |
| `POST` | `/api/v1/repositories/:id/reembed` | Re-embed active snapshot chunks to current embedding contract |
| `GET` | `/api/v1/repositories/:id/architecture` | Graph, entry points, layers, symbols (`focusPath`, `relationshipType`, `relLimit`) |
| `GET` | `/api/v1/repositories/:id/symbols` | Paginated symbol search |
| `GET` | `/api/v1/repositories/:id/files/tree` & `/content` | Snapshot-scoped file tree and file content |
| `POST` | `/api/v1/repositories/:id/mentor/chat` | Non-streaming grounded mentor response |
| `POST` | `/api/v1/repositories/:id/mentor/chat/stream` | SSE mentor stream (`status`, `meta`, `token`, `reset`, `done`, `error`) |
| `POST` | `/api/v1/repositories/:id/mentor/speech` | Server-side audio transcription via Groq Whisper (when configured) |
| `POST` | `/api/repository/analyze` | Legacy synchronous repository analyzer |

---

## Verification & Scripts

From repository root (`D:\Bodhi`):
- `npm test` — Runs all backend suites (`backend/tests/*.test.js`).
- `npm run lint:frontend` — Runs `oxlint` across frontend files.
- `npm run build:frontend` — Runs `vite build` production bundle.
- `npm run verify` — Runs backend tests, frontend lint, and frontend production build.

---

## Known Operational Boundaries & Honest Limitations

- **Private repositories**: Only public GitHub repositories are supported unless `GITHUB_TOKEN` has appropriate access; unauthenticated GitHub REST calls are capped at 60 requests/hour.
- **Bounded large-repo indexing**: Repositories exceeding `MAX_REPO_FILES` (5000), `MAX_PARSE_FILES` (150), `MAX_FILE_SIZE_BYTES` (350 KB), `MAX_INDEXED_CONTENT_BYTES` (10 MB), or `MAX_CHUNKS_PER_FILE` (80) record explicit partial coverage flags and omitted counts rather than silent truncation.
- **Embeddings**: Defaults to deterministic `local-hash` (`128`-dim lexical n-gram hash) when `EMBEDDING_PROVIDER=local-hash`; switching to `openai` or `local` external embeddings requires running `POST /reembed` for existing repositories (hybrid lexical/graph/text retrieval continues functioning seamlessly during mismatch).
- **Ruby parser**: Labeled `fallback` line-oriented extractor until `web-tree-sitter` WASM runtime compatibility for Ruby's external scanner is upgraded.
- **Single-process queue**: Uses an in-process leased MongoDB-backed queue (`AnalysisJob` lease heartbeats + startup recovery) suitable for single-instance hosting (e.g., Render free/starter web service). Horizontal multi-worker deployments should share an external broker if multiple instances execute concurrently.
