const fs = require("fs");
const path = require("path");
const { z } = require("zod");

const QUESTION_CATEGORIES = [
    "architecture",
    "file_function",
    "cross_file",
    "retrieval_relevance",
    "citation_verification",
    "unsupported"
];

const MENTOR_MODES = [
    "beginner",
    "intermediate",
    "advanced",
    "interview",
    "walkthrough",
    "debugging",
    "architecture"
];

const questionSchema = z.object({
    id: z.string().trim().min(1),
    category: z.enum(QUESTION_CATEGORIES),
    question: z.string().trim().min(3),
    mode: z.enum(MENTOR_MODES).optional().default("intermediate"),
    expectedAnswerCriteria: z.array(z.string().trim().min(1)).default([]),
    expectedSourceFiles: z.array(z.string().trim().min(1)).default([]),
    expectedEvidence: z
        .object({
            symbols: z.array(z.string().trim().min(1)).optional().default([]),
            snippets: z.array(z.string().trim().min(1)).optional().default([])
        })
        .optional()
        .default({ symbols: [], snippets: [] }),
    requiresCrossFile: z.boolean().optional().default(false),
    expectUnsupported: z.boolean().optional().default(false),
    topK: z.number().int().positive().max(25).optional().default(8)
}).superRefine((val, ctx) => {
    if (!val.expectUnsupported && val.expectedSourceFiles.length === 0) {
        ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["expectedSourceFiles"],
            message: "Answerable benchmark questions must specify at least one expectedSourceFiles entry"
        });
    }
    if (val.requiresCrossFile && !val.expectUnsupported && val.expectedSourceFiles.length < 2) {
        ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["expectedSourceFiles"],
            message: "Cross-file questions must specify at least two expectedSourceFiles"
        });
    }
});

const repositoryBenchmarkSchema = z.object({
    fullName: z.string().trim().min(3).optional(),
    repoUrl: z.string().trim().url().optional(),
    groundTruthCommitSha: z.string().trim().min(7).optional(),
    groundTruthIndexVersion: z.number().int().positive().optional(),
    questions: z.array(questionSchema).min(1)
}).superRefine((val, ctx) => {
    if (!val.fullName && !val.repoUrl) {
        ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["fullName"],
            message: "Repository entry must specify fullName or repoUrl"
        });
    }
});

const datasetSchema = z.object({
    name: z.string().trim().min(1),
    version: z.string().trim().min(1),
    description: z.string().trim().optional().default(""),
    repositories: z.array(repositoryBenchmarkSchema).min(1)
});

const validateDatasetObject = (raw) => {
    const parsed = datasetSchema.safeParse(raw);
    if (!parsed.success) {
        const issues = parsed.error.issues
            .map((i) => `${i.path.join(".") || "root"}: ${i.message}`)
            .join("; ");
        throw new Error(`Invalid benchmark dataset: ${issues}`);
    }
    return parsed.data;
};

const loadAndValidateDataset = (datasetPath) => {
    const resolved = path.resolve(datasetPath);
    if (!fs.existsSync(resolved)) {
        throw new Error(`Benchmark dataset not found at ${resolved}`);
    }
    const raw = JSON.parse(fs.readFileSync(resolved, "utf8"));
    return validateDatasetObject(raw);
};

module.exports = {
    QUESTION_CATEGORIES,
    datasetSchema,
    validateDatasetObject,
    loadAndValidateDataset
};
