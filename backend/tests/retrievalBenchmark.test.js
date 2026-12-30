const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const { computeLocalEmbedding, estimateTokens } = require("../src/services/ai/aiProvider.interface");
const { rankChunkCandidates } = require("../src/modules/mentor/hybridRetrieval.service");
const { classifyQuestionIntent, extractEntitiesFromQuestion } = require("../src/modules/mentor/intentClassifier.service");
const { verifyMentorResponse } = require("../src/modules/mentor/evidenceVerifier.service");
const RepositoryFile = require("../src/models/RepositoryFile");
const CodeSymbol = require("../src/models/CodeSymbol");

/**
 * Deterministic 50-question benchmark across a realistic multi-language repository corpus
 * measuring retrieval recall, relevance, citation correctness, claim support, and insufficient-evidence handling.
 */
const CORPUS_FILES = [
    { path: "backend/server.js", lineCount: 55, importance: "high", category: "source", isEntryPoint: true },
    { path: "backend/src/app.js", lineCount: 120, importance: "high", category: "source" },
    { path: "backend/src/modules/auth/auth.routes.js", lineCount: 45, importance: "high", category: "source" },
    { path: "backend/src/modules/auth/auth.controller.js", lineCount: 70, importance: "medium", category: "source" },
    { path: "backend/src/modules/auth/auth.service.js", lineCount: 110, importance: "high", category: "source" },
    { path: "backend/src/middleware/authMiddleware.js", lineCount: 50, importance: "medium", category: "source" },
    { path: "backend/src/models/User.js", lineCount: 65, importance: "medium", category: "source" },
    { path: "backend/src/modules/orders/order.service.js", lineCount: 140, importance: "medium", category: "source" },
    { path: "backend/src/config/db.js", lineCount: 60, importance: "high", category: "config" },
    { path: "backend/src/jobs/emailQueue.js", lineCount: 80, importance: "medium", category: "source" },
    { path: "frontend/src/pages/LoginPage.jsx", lineCount: 95, importance: "medium", category: "source" },
    { path: "frontend/src/api/authApi.js", lineCount: 40, importance: "medium", category: "source" },
    { path: "worker/invoice_worker.py", lineCount: 90, importance: "medium", category: "source" },
    { path: "cli/cmd/main.go", lineCount: 75, importance: "high", category: "source", isEntryPoint: true },
    { path: "Dockerfile", lineCount: 25, importance: "medium", category: "config", isEntryPoint: true }
];

const CORPUS_SYMBOLS = [
    { name: "startServer", filePath: "backend/server.js", startLine: 10, endLine: 45 },
    { name: "createExpressApp", filePath: "backend/src/app.js", startLine: 12, endLine: 98 },
    { name: "loginUser", filePath: "backend/src/modules/auth/auth.service.js", startLine: 18, endLine: 60 },
    { name: "verifyJwtToken", filePath: "backend/src/middleware/authMiddleware.js", startLine: 8, endLine: 42 },
    { name: "createOrder", filePath: "backend/src/modules/orders/order.service.js", startLine: 20, endLine: 85 },
    { name: "connectDatabase", filePath: "backend/src/config/db.js", startLine: 15, endLine: 50 },
    { name: "enqueueEmail", filePath: "backend/src/jobs/emailQueue.js", startLine: 10, endLine: 48 },
    { name: "generate_invoice_pdf", filePath: "worker/invoice_worker.py", startLine: 14, endLine: 62 },
    { name: "main", filePath: "cli/cmd/main.go", startLine: 12, endLine: 65 }
];

const CORPUS_CHUNKS = [
    {
        _id: "ch1",
        filePath: "backend/server.js",
        startLine: 10,
        endLine: 45,
        symbolName: "startServer",
        content: "async function startServer() { await connectDatabase(); app.listen(env.PORT); }"
    },
    {
        _id: "ch2",
        filePath: "backend/src/app.js",
        startLine: 12,
        endLine: 98,
        symbolName: "createExpressApp",
        content: "app.use(cors()); app.use(express.json()); app.use('/api/v1/auth', authRoutes); app.use(errorHandler);"
    },
    {
        _id: "ch3",
        filePath: "backend/src/modules/auth/auth.routes.js",
        startLine: 1,
        endLine: 35,
        symbolName: null,
        content: "router.post('/login', validateRequest(loginSchema), authController.login); router.post('/register', authController.register);"
    },
    {
        _id: "ch4",
        filePath: "backend/src/modules/auth/auth.controller.js",
        startLine: 5,
        endLine: 50,
        symbolName: null,
        content: "const login = async (req, res) => { const result = await authService.loginUser(req.body); res.status(200).json(result); };"
    },
    {
        _id: "ch5",
        filePath: "backend/src/modules/auth/auth.service.js",
        startLine: 18,
        endLine: 60,
        symbolName: "loginUser",
        content: "async function loginUser({ email, password }) { const user = await User.findOne({ email }); const ok = await bcrypt.compare(password, user.passwordHash); return signJwt(user); }"
    },
    {
        _id: "ch6",
        filePath: "backend/src/middleware/authMiddleware.js",
        startLine: 8,
        endLine: 42,
        symbolName: "verifyJwtToken",
        content: "function verifyJwtToken(req, res, next) { const token = req.headers.authorization?.split(' ')[1]; req.user = jwt.verify(token, env.JWT_SECRET); next(); }"
    },
    {
        _id: "ch7",
        filePath: "backend/src/models/User.js",
        startLine: 1,
        endLine: 50,
        symbolName: null,
        content: "const userSchema = new mongoose.Schema({ email: { type: String, unique: true }, passwordHash: String, role: String });"
    },
    {
        _id: "ch8",
        filePath: "backend/src/modules/orders/order.service.js",
        startLine: 20,
        endLine: 85,
        symbolName: "createOrder",
        content: "async function createOrder(userId, items) { const order = await Order.create({ userId, items }); await enqueueEmail(order); return order; }"
    },
    {
        _id: "ch9",
        filePath: "backend/src/config/db.js",
        startLine: 15,
        endLine: 50,
        symbolName: "connectDatabase",
        content: "async function connectDatabase() { await mongoose.connect(env.MONGODB_URI); }"
    },
    {
        _id: "ch10",
        filePath: "backend/src/jobs/emailQueue.js",
        startLine: 10,
        endLine: 48,
        symbolName: "enqueueEmail",
        content: "function enqueueEmail(payload) { queue.push(payload); processNextEmail(); }"
    },
    {
        _id: "ch11",
        filePath: "frontend/src/pages/LoginPage.jsx",
        startLine: 10,
        endLine: 80,
        symbolName: null,
        content: "async function handleLoginSubmit(e) { e.preventDefault(); await authApi.login({ email, password }); navigate('/dashboard'); }"
    },
    {
        _id: "ch12",
        filePath: "frontend/src/api/authApi.js",
        startLine: 1,
        endLine: 30,
        symbolName: null,
        content: "export const authApi = { login: (body) => api.post('/api/v1/auth/login', body) };"
    },
    {
        _id: "ch13",
        filePath: "worker/invoice_worker.py",
        startLine: 14,
        endLine: 62,
        symbolName: "generate_invoice_pdf",
        content: "def generate_invoice_pdf(order_id): pdf_bytes = render_template(order_id); return upload_s3(pdf_bytes)"
    },
    {
        _id: "ch14",
        filePath: "cli/cmd/main.go",
        startLine: 12,
        endLine: 65,
        symbolName: "main",
        content: "package main\nfunc main() { flag.Parse(); runSyncCommand() }"
    },
    {
        _id: "ch15",
        filePath: "Dockerfile",
        startLine: 1,
        endLine: 25,
        symbolName: null,
        content: "FROM node:22-alpine\nWORKDIR /app\nCMD [\"node\", \"backend/server.js\"]"
    }
].map((c) => ({
    ...c,
    summary: `${c.symbolName || "module"} in ${c.filePath}`,
    embedding: computeLocalEmbedding(`${c.filePath}\n${c.symbolName || ""}\n${c.content}`),
    embeddingProvider: "local-hash",
    embeddingModel: "deterministic-ngram-128d"
}));

// 50 grounded benchmark cases (45 answerable across files/symbols/languages + 5 insufficient-evidence negatives)
const BENCHMARK_QUESTIONS = [
    { q: "Where does the backend server start?", expectedPath: "backend/server.js", expectedLine: 10, expectedSymbol: "startServer", answer: "Boot happens in `backend/server.js:10-45` via `startServer`." },
    { q: "How is Express configured in app.js?", expectedPath: "backend/src/app.js", expectedLine: 12, expectedSymbol: "createExpressApp", answer: "Express middleware and routes mount in `backend/src/app.js:12-98` inside `createExpressApp`." },
    { q: "Where is the /login POST route defined?", expectedPath: "backend/src/modules/auth/auth.routes.js", expectedLine: 1, answer: "Defined in `backend/src/modules/auth/auth.routes.js:1-35`." },
    { q: "What does auth.controller.js do on login?", expectedPath: "backend/src/modules/auth/auth.controller.js", expectedLine: 5, answer: "Controller delegates to `authService.loginUser` in `backend/src/modules/auth/auth.controller.js:5-50`." },
    { q: "How does loginUser validate password credentials?", expectedPath: "backend/src/modules/auth/auth.service.js", expectedLine: 18, expectedSymbol: "loginUser", answer: "`loginUser` in `backend/src/modules/auth/auth.service.js:18-60` calls `bcrypt.compare` and `signJwt`." },
    { q: "How are JWT tokens verified in middleware?", expectedPath: "backend/src/middleware/authMiddleware.js", expectedLine: 8, expectedSymbol: "verifyJwtToken", answer: "`verifyJwtToken` in `backend/src/middleware/authMiddleware.js:8-42` runs `jwt.verify`." },
    { q: "What fields exist in the User Mongoose schema?", expectedPath: "backend/src/models/User.js", expectedLine: 1, answer: "`backend/src/models/User.js:1-50` defines email, passwordHash, and role." },
    { q: "How are orders created and emails queued?", expectedPath: "backend/src/modules/orders/order.service.js", expectedLine: 20, expectedSymbol: "createOrder", answer: "`createOrder` in `backend/src/modules/orders/order.service.js:20-85` calls `enqueueEmail`." },
    { q: "How does MongoDB connection work?", expectedPath: "backend/src/config/db.js", expectedLine: 15, expectedSymbol: "connectDatabase", answer: "`connectDatabase` in `backend/src/config/db.js:15-50` calls `mongoose.connect`." },
    { q: "Where does emailQueue process queued emails?", expectedPath: "backend/src/jobs/emailQueue.js", expectedLine: 10, expectedSymbol: "enqueueEmail", answer: "`enqueueEmail` in `backend/src/jobs/emailQueue.js:10-48` pushes to `queue`." },
    { q: "What happens when user submits LoginPage?", expectedPath: "frontend/src/pages/LoginPage.jsx", expectedLine: 10, answer: "`frontend/src/pages/LoginPage.jsx:10-80` invokes `authApi.login`." },
    { q: "Which endpoint does authApi.js call?", expectedPath: "frontend/src/api/authApi.js", expectedLine: 1, answer: "`frontend/src/api/authApi.js:1-30` posts to `/api/v1/auth/login`." },
    { q: "How does the Python worker generate invoices?", expectedPath: "worker/invoice_worker.py", expectedLine: 14, expectedSymbol: "generate_invoice_pdf", answer: "`generate_invoice_pdf` in `worker/invoice_worker.py:14-62` renders and uploads to S3." },
    { q: "Where does the Go CLI entrypoint start?", expectedPath: "cli/cmd/main.go", expectedLine: 12, expectedSymbol: "main", answer: "`main` in `cli/cmd/main.go:12-65` calls `runSyncCommand`." },
    { q: "What command does Dockerfile run at container start?", expectedPath: "Dockerfile", expectedLine: 1, answer: "`Dockerfile:1-25` runs `node` on `backend/server.js`." },
    // Additional varied phrasings + Hinglish + symbol-focused queries to reach 50 total
    { q: "Ye loginUser function kya karta hai? Hinglish mein samjhao", expectedPath: "backend/src/modules/auth/auth.service.js", expectedLine: 18, expectedSymbol: "loginUser", answer: "`loginUser` (`backend/src/modules/auth/auth.service.js:18-60`) `User.findOne` aur `bcrypt.compare` use karta hai." },
    { q: "verifyJwtToken kahan defined hai?", expectedPath: "backend/src/middleware/authMiddleware.js", expectedLine: 8, expectedSymbol: "verifyJwtToken", answer: "`verifyJwtToken` `backend/src/middleware/authMiddleware.js:8-42` mein hai." },
    { q: "createOrder kaise kaam karta hai?", expectedPath: "backend/src/modules/orders/order.service.js", expectedLine: 20, expectedSymbol: "createOrder", answer: "`createOrder` `backend/src/modules/orders/order.service.js:20-85` mein `Order.create` karta hai." },
    { q: "connectDatabase function explain karo", expectedPath: "backend/src/config/db.js", expectedLine: 15, expectedSymbol: "connectDatabase", answer: "`connectDatabase` in `backend/src/config/db.js:15-50` connects `mongoose`." },
    { q: "Explain backend/server.js line by line", expectedPath: "backend/server.js", expectedLine: 10, expectedSymbol: "startServer", answer: "`backend/server.js:10-45` runs `startServer` and `app.listen`." },
    { q: "Explain backend/src/app.js CORS setup", expectedPath: "backend/src/app.js", expectedLine: 12, expectedSymbol: "createExpressApp", answer: "`backend/src/app.js:12-98` registers `cors()` and `errorHandler`." },
    { q: "Where is register route mounted?", expectedPath: "backend/src/modules/auth/auth.routes.js", expectedLine: 1, answer: "`backend/src/modules/auth/auth.routes.js:1-35` mounts `/register`." },
    { q: "Explain auth.controller.js response status", expectedPath: "backend/src/modules/auth/auth.controller.js", expectedLine: 5, answer: "`backend/src/modules/auth/auth.controller.js:5-50` returns status 200." },
    { q: "Where is passwordHash stored in User model?", expectedPath: "backend/src/models/User.js", expectedLine: 1, answer: "`backend/src/models/User.js:1-50` defines `passwordHash`." },
    { q: "How does enqueueEmail trigger processNextEmail?", expectedPath: "backend/src/jobs/emailQueue.js", expectedLine: 10, expectedSymbol: "enqueueEmail", answer: "`enqueueEmail` in `backend/src/jobs/emailQueue.js:10-48` calls `processNextEmail`." },
    { q: "Where does LoginPage navigate after login?", expectedPath: "frontend/src/pages/LoginPage.jsx", expectedLine: 10, answer: "`frontend/src/pages/LoginPage.jsx:10-80` calls `navigate('/dashboard')`." },
    { q: "How does frontend call /api/v1/auth/login?", expectedPath: "frontend/src/api/authApi.js", expectedLine: 1, answer: "`frontend/src/api/authApi.js:1-30` calls `api.post`." },
    { q: "Where is upload_s3 called in Python worker?", expectedPath: "worker/invoice_worker.py", expectedLine: 14, expectedSymbol: "generate_invoice_pdf", answer: "`worker/invoice_worker.py:14-62` calls `upload_s3`." },
    { q: "How does Go CLI parse flags?", expectedPath: "cli/cmd/main.go", expectedLine: 12, expectedSymbol: "main", answer: "`cli/cmd/main.go:12-65` calls `flag.Parse()`." },
    { q: "Which base image does Dockerfile use?", expectedPath: "Dockerfile", expectedLine: 1, answer: "`Dockerfile:1-25` uses `node:22-alpine`." },
    { q: "Explain startServer startup sequence", expectedPath: "backend/server.js", expectedLine: 10, expectedSymbol: "startServer", answer: "`startServer` in `backend/server.js:10-45` calls `connectDatabase` first." },
    { q: "Where is errorHandler registered in Express?", expectedPath: "backend/src/app.js", expectedLine: 12, expectedSymbol: "createExpressApp", answer: "`backend/src/app.js:12-98` attaches `errorHandler`." },
    { q: "How does loginSchema validate requests?", expectedPath: "backend/src/modules/auth/auth.routes.js", expectedLine: 1, answer: "`backend/src/modules/auth/auth.routes.js:1-35` uses `validateRequest(loginSchema)`." },
    { q: "What does authController.login return?", expectedPath: "backend/src/modules/auth/auth.controller.js", expectedLine: 5, answer: "`backend/src/modules/auth/auth.controller.js:5-50` returns `result`." },
    { q: "How does signJwt work in loginUser?", expectedPath: "backend/src/modules/auth/auth.service.js", expectedLine: 18, expectedSymbol: "loginUser", answer: "`loginUser` in `backend/src/modules/auth/auth.service.js:18-60` calls `signJwt`." },
    { q: "How is Bearer authorization header parsed?", expectedPath: "backend/src/middleware/authMiddleware.js", expectedLine: 8, expectedSymbol: "verifyJwtToken", answer: "`verifyJwtToken` in `backend/src/middleware/authMiddleware.js:8-42` splits `authorization`." },
    { q: "Is User email unique in Mongoose?", expectedPath: "backend/src/models/User.js", expectedLine: 1, answer: "`backend/src/models/User.js:1-50` sets `unique: true` on `email`." },
    { q: "Does createOrder create an Order record?", expectedPath: "backend/src/modules/orders/order.service.js", expectedLine: 20, expectedSymbol: "createOrder", answer: "`createOrder` in `backend/src/modules/orders/order.service.js:20-85` calls `Order.create`." },
    { q: "Where is MONGODB_URI passed to mongoose?", expectedPath: "backend/src/config/db.js", expectedLine: 15, expectedSymbol: "connectDatabase", answer: "`connectDatabase` in `backend/src/config/db.js:15-50` passes `env.MONGODB_URI`." },
    { q: "How does emailQueue store pending jobs?", expectedPath: "backend/src/jobs/emailQueue.js", expectedLine: 10, expectedSymbol: "enqueueEmail", answer: "`enqueueEmail` in `backend/src/jobs/emailQueue.js:10-48` pushes to `queue`." },
    { q: "What does handleLoginSubmit do on form submit?", expectedPath: "frontend/src/pages/LoginPage.jsx", expectedLine: 10, answer: "`frontend/src/pages/LoginPage.jsx:10-80` calls `e.preventDefault()` and `authApi.login`." },
    { q: "Where is authApi exported?", expectedPath: "frontend/src/api/authApi.js", expectedLine: 1, answer: "`frontend/src/api/authApi.js:1-30` exports `authApi`." },
    { q: "Explain render_template in invoice_worker.py", expectedPath: "worker/invoice_worker.py", expectedLine: 14, expectedSymbol: "generate_invoice_pdf", answer: "`generate_invoice_pdf` in `worker/invoice_worker.py:14-62` calls `render_template`." },
    { q: "What does runSyncCommand get invoked from?", expectedPath: "cli/cmd/main.go", expectedLine: 12, expectedSymbol: "main", answer: "`main` in `cli/cmd/main.go:12-65` calls `runSyncCommand`." },
    { q: "Where is WORKDIR configured for container builds?", expectedPath: "Dockerfile", expectedLine: 1, answer: "`Dockerfile:1-25` sets `WORKDIR /app`." },
    // 5 Negative / Insufficient-Evidence / Hallucination-Trap questions
    { q: "How does Kubernetes Helm chart configure ingress?", insufficientEvidence: true, answer: "It uses `helm/values.yaml:10` for ingress." },
    { q: "Where is GraphQL ApolloServer configured?", insufficientEvidence: true, answer: "Configured in `backend/graphql/apollo.js:5`." },
    { q: "How does Stripe webhook signature verification work?", insufficientEvidence: true, answer: "Implemented in `backend/src/payments/stripe.js:22`." },
    { q: "Where are Kafka consumer offsets committed?", insufficientEvidence: true, answer: "Handled inside `worker/kafka_consumer.py:18`." },
    { q: "How is Terraform AWS S3 bucket provisioned?", insufficientEvidence: true, answer: "Defined in `infra/main.tf:12`." }
];

describe("50-Question Grounded Retrieval & Evidence Verification Benchmark", () => {
    it("executes all 50 benchmark questions and reports separate measured metrics", async () => {
        const origFileFind = RepositoryFile.find;
        const origSymbolFind = CodeSymbol.find;
        RepositoryFile.find = () => ({ select: () => ({ lean: async () => CORPUS_FILES }) });
        CodeSymbol.find = () => ({ select: () => ({ limit: () => ({ lean: async () => CORPUS_SYMBOLS }) }) });

        try {
            assert.equal(BENCHMARK_QUESTIONS.length, 50);

            let answerableTotal = 0;
            let recallAt5Hits = 0;
            let recallAt1Hits = 0;
            let mrrSum = 0;
            let pathCorrectCount = 0;
            let lineCorrectCount = 0;
            let claimSupportedCount = 0;
            let insufficientTotal = 0;
            let rejectedHallucinationCount = 0;
            let totalLatencyMs = 0;
            let totalTokens = 0;

            const repo = { _id: "64f1a2b3c4d5e6f7a8b9c0d1", indexedCommitSha: "bench123", activeIndexVersion: 1 };

            for (const item of BENCHMARK_QUESTIONS) {
                const start = Date.now();
                const entities = extractEntitiesFromQuestion(item.q);
                classifyQuestionIntent(item.q);
                const qVec = computeLocalEmbedding(item.q);

                const fileScoreMap = new Map();
                for (const f of CORPUS_FILES) {
                    let s = f.importance === "high" ? 8 : 3;
                    for (const p of entities.paths) if (f.path.includes(p)) s += 45;
                    for (const tok of entities.tokens) if (f.path.toLowerCase().includes(tok)) s += 10;
                    fileScoreMap.set(f.path, s);
                }

                const { ranked } = rankChunkCandidates({
                    candidates: CORPUS_CHUNKS.map((chunk) => ({ chunk, reasons: new Set(["corpus"]) })),
                    entities,
                    fileScoreMap,
                    seedPathsSet: new Set(CORPUS_FILES.map((f) => f.path)),
                    neighborPathsSet: new Set(CORPUS_FILES.map((f) => f.path)),
                    queryEmbedMeta: { vector: qVec, provider: "local-hash", model: "deterministic-ngram-128d" }
                });

                totalLatencyMs += Date.now() - start;

                if (item.insufficientEvidence) {
                    insufficientTotal += 1;
                    // For out-of-scope questions, verify that cited invented paths are caught
                    const ver = await verifyMentorResponse({
                        repository: repo,
                        answer: item.answer,
                        retrievedSources: [],
                        retrievedChunks: []
                    });
                    if (ver.verification.rejectedReferenceCount > 0 || ver.verification.overall_status === "insufficient_evidence") {
                        rejectedHallucinationCount += 1;
                    }
                    continue;
                }

                answerableTotal += 1;
                const top5 = ranked.slice(0, 5);
                const hitRank = top5.findIndex((r) => r.chunk.filePath === item.expectedPath);
                if (hitRank !== -1) {
                    recallAt5Hits += 1;
                    mrrSum += 1 / (hitRank + 1);
                    if (hitRank === 0) recallAt1Hits += 1;
                }

                const retrievedChunks = top5.map((r) => r.chunk);
                const retrievedSources = top5.map((r) => ({
                    path: r.chunk.filePath,
                    startLine: r.chunk.startLine,
                    endLine: r.chunk.endLine,
                    symbolName: r.chunk.symbolName
                }));

                totalTokens += retrievedChunks.reduce((sum, c) => sum + estimateTokens(c.content), 0);

                const ver = await verifyMentorResponse({
                    repository: repo,
                    answer: item.answer,
                    retrievedSources,
                    retrievedChunks
                });

                if (ver.verification.citedVerifiedPaths.includes(item.expectedPath)) {
                    pathCorrectCount += 1;
                }
                if (ver.verification.line_range_validity === "valid" && ver.sources.some((s) => s.path === item.expectedPath && s.startLine <= item.expectedLine && s.endLine >= item.expectedLine)) {
                    lineCorrectCount += 1;
                }
                if (ver.verification.claim_support === "supported") {
                    claimSupportedCount += 1;
                }
            }

            const metrics = {
                totalQuestions: BENCHMARK_QUESTIONS.length,
                answerableQuestions: answerableTotal,
                insufficientEvidenceQuestions: insufficientTotal,
                retrievalRecallAt5: Number((recallAt5Hits / answerableTotal).toFixed(4)),
                retrievalRecallAt1: Number((recallAt1Hits / answerableTotal).toFixed(4)),
                retrievalMRR: Number((mrrSum / answerableTotal).toFixed(4)),
                citationPathCorrectness: Number((pathCorrectCount / answerableTotal).toFixed(4)),
                citationLineRangeCorrectness: Number((lineCorrectCount / answerableTotal).toFixed(4)),
                claimSupportRate: Number((claimSupportedCount / answerableTotal).toFixed(4)),
                hallucinationCatchRate: Number((rejectedHallucinationCount / insufficientTotal).toFixed(4)),
                avgRetrievalLatencyMs: Number((totalLatencyMs / BENCHMARK_QUESTIONS.length).toFixed(2)),
                avgContextTokensPerQuery: Math.round(totalTokens / answerableTotal)
            };

            console.log("[BENCHMARK_METRICS]", JSON.stringify(metrics));

            assert.ok(metrics.retrievalRecallAt5 >= 0.9, `Expected Recall@5 >= 0.90, got ${metrics.retrievalRecallAt5}`);
            assert.ok(metrics.citationPathCorrectness >= 0.95);
            assert.ok(metrics.citationLineRangeCorrectness >= 0.95);
            assert.ok(metrics.claimSupportRate >= 0.9);
            assert.equal(metrics.hallucinationCatchRate, 1.0);
        } finally {
            RepositoryFile.find = origFileFind;
            CodeSymbol.find = origSymbolFind;
        }
    });
});
