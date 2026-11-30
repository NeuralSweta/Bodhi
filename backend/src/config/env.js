
const path = require("path");
const dotenv = require("dotenv");
const { z } = require("zod");

dotenv.config({ path: path.resolve(__dirname, "../../.env") });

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
    GITHUB_TOKEN: z.string().trim().optional().default(""),
    GITHUB_TIMEOUT_MS: z.coerce.number().int().positive().default(15000),
    MAX_PARSE_FILES: z.coerce.number().int().positive().max(200).default(40),
    MAX_FILE_SIZE_BYTES: z.coerce.number().int().positive().default(250000),

    GROQ_API_KEY: z.string().trim().optional().default(""),
    GROQ_MODEL: z.string().trim().default("llama-3.3-70b-versatile"),
    GROQ_TIMEOUT_MS: z.coerce.number().int().positive().default(45000),
    MENTOR_MAX_QUESTION_LENGTH: z.coerce.number().int().min(100).max(10000).default(3000),
    MENTOR_MAX_CONTEXT_CHARS: z.coerce.number().int().min(4000).max(50000).default(22000)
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
    corsOrigins: env.CORS_ORIGIN
        .split(",")
        .map((origin) => origin.trim())
        .filter(Boolean)
};
