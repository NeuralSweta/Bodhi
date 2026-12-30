const path = require("path");
const dotenv = require("dotenv");
const { z } = require("zod");

if (process.env.BODHI_DISABLE_DOTENV !== "1") {
    dotenv.config({ path: path.resolve(__dirname, "../../.env") });
}

const envSchema = z.object({
    PORT: z.coerce.number().int().positive().default(5000),
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),

    MONGODB_URI: z
        .string()
        .trim()
        .optional()
        .default("")
        .refine(
            (val) => val === "" || val.startsWith("mongodb://") || val.startsWith("mongodb+srv://"),
            { message: "MONGODB_URI must start with mongodb:// or mongodb+srv://" }
        ),

    CORS_ORIGIN: z.string().trim().default("http://localhost:5173"),
    BODHI_API_KEY: z.string().trim().optional().default(""),
    AI_RATE_LIMIT_PER_MIN: z.coerce.number().int().min(1).max(300).default(20),
    GITHUB_TOKEN: z.string().trim().optional().default(""),
    GITHUB_TIMEOUT_MS: z.coerce.number().int().positive().default(15000),

    // Configurable repository ingestion & indexing limits
    MAX_REPO_SIZE_KB: z.coerce.number().int().positive().default(512000), // 500 MB
    MAX_REPO_FILES: z.coerce.number().int().positive().max(25000).default(5000),
    MAX_PARSE_FILES: z.coerce.number().int().positive().max(1500).default(150),
    MAX_FILE_SIZE_BYTES: z.coerce.number().int().positive().default(350000),
    MAX_INDEXED_CONTENT_BYTES: z.coerce.number().int().positive().default(10 * 1024 * 1024),
    MAX_CHUNKS_PER_FILE: z.coerce.number().int().positive().max(300).default(80),
    CHUNK_TARGET_CHARS: z.coerce.number().int().min(400).max(8000).default(1800),
    PARSE_TIMEOUT_MS: z.coerce.number().int().positive().default(5000),
    JOB_TIMEOUT_MS: z.coerce.number().int().positive().default(300000),
    ANALYSIS_CONCURRENCY: z.coerce.number().int().min(1).max(8).default(2),
    SNAPSHOT_RETENTION_COUNT: z.coerce.number().int().min(1).max(20).default(2),

    // AI provider abstraction & task-aware model routing
    AI_PROVIDER: z.enum(["groq", "openai", "local"]).default("groq"),
    AI_ENABLE_FALLBACK: z
        .enum(["true", "false"])
        .optional()
        .default("true")
        .transform((val) => val !== "false"),

    GROQ_API_KEY: z.string().trim().optional().default(""),
    GROQ_BASE_URL: z.string().trim().default("https://api.groq.com/openai/v1"),
    GROQ_MODEL: z.string().trim().default("openai/gpt-oss-120b"),
    GROQ_FAST_MODEL: z.string().trim().default("openai/gpt-oss-20b"),
    GROQ_REASONING_MODEL: z.string().trim().optional().default(""),
    GROQ_WHISPER_MODEL: z.string().trim().default("whisper-large-v3-turbo"),
    GROQ_TIMEOUT_MS: z.coerce.number().int().positive().default(45000),

    OPENAI_API_KEY: z.string().trim().optional().default(""),
    OPENAI_BASE_URL: z.string().trim().default("https://api.openai.com/v1"),
    OPENAI_MODEL: z.string().trim().default("gpt-4o-mini"),
    OPENAI_EMBEDDING_MODEL: z.string().trim().default("text-embedding-3-small"),

    LOCAL_AI_BASE_URL: z.string().trim().optional().default(""),
    LOCAL_AI_MODEL: z.string().trim().default("qwen2.5-coder:7b"),
    LOCAL_EMBEDDING_MODEL: z.string().trim().default("nomic-embed-text"),

    GEMINI_API_KEY: z.string().trim().optional().default(""),
    GEMINI_BASE_URL: z.string().trim().default("https://generativelanguage.googleapis.com/v1beta"),
    GEMINI_EMBEDDING_MODEL: z.string().trim().default("gemini-embedding-001"),
    GEMINI_EMBEDDING_DIMENSIONS: z.coerce.number().int().positive().default(3072),
    GEMINI_TIMEOUT_MS: z.coerce.number().int().positive().default(30000),

    EMBEDDING_PROVIDER: z.enum(["local-hash", "gemini", "openai", "local"]).default("local-hash"),

    MENTOR_MAX_QUESTION_LENGTH: z.coerce.number().int().min(100).max(10000).default(3000),
    MENTOR_MAX_CONTEXT_CHARS: z.coerce.number().int().min(4000).max(80000).default(18000),
    MENTOR_CONTEXT_TOKEN_BUDGET: z.coerce.number().int().min(1000).max(24000).default(4500)
}).superRefine((val, ctx) => {
    if (val.NODE_ENV === "production" && val.EMBEDDING_PROVIDER === "gemini" && !val.GEMINI_API_KEY) {
        ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["GEMINI_API_KEY"],
            message: "GEMINI_API_KEY is required when EMBEDDING_PROVIDER=gemini in production"
        });
    }
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
    const issues = parsed.error.issues
        .map((i) => `${i.path.join(".")}: ${i.message}`)
        .join("; ");

    throw new Error(`Invalid environment configuration: ${issues}`);
}

const env = parsed.data;

module.exports = {
    ...env,
    isMongoConfigured: Boolean(env.MONGODB_URI),
    isGroqConfigured: Boolean(env.GROQ_API_KEY),
    isGeminiConfigured: Boolean(env.GEMINI_API_KEY),
    isOpenAIConfigured: Boolean(env.OPENAI_API_KEY),
    isLocalAIConfigured: Boolean(env.LOCAL_AI_BASE_URL),
    isAnyAIConfigured: Boolean(env.GROQ_API_KEY || env.OPENAI_API_KEY || env.LOCAL_AI_BASE_URL),
    corsOrigins: env.CORS_ORIGIN
        .split(",")
        .map((origin) => origin.trim())
        .filter(Boolean)
};
