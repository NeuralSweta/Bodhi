const fs = require("fs");
const path = require("path");
const { connectDatabase, disconnectDatabase } = require("../config/db");
const { loadAndValidateDataset } = require("./datasetSchema");
const { runBenchmark } = require("./evalRunner");
const { writeReports } = require("./reportGenerator");

const parseArgs = (argv) => {
    const args = {
        dataset: path.resolve(__dirname, "../../evaluation/datasets/bodhi-passport.benchmark.json"),
        mode: "retrieval",
        repo: "",
        limit: Infinity,
        sample: Infinity,
        delay: 0,
        maxRetries: 2,
        retryDelay: 35000,
        checkpoint: "",
        resume: false,
        out: path.resolve(__dirname, "../../evaluation/reports"),
        baseline: ""
    };

    for (let i = 0; i < argv.length; i++) {
        const flag = argv[i];
        const next = argv[i + 1];
        if (flag === "--dataset" && next) { args.dataset = path.resolve(next); i += 1; }
        else if (flag === "--mode" && next) { args.mode = next === "full" ? "full" : "retrieval"; i += 1; }
        else if (flag === "--repo" && next) { args.repo = next; i += 1; }
        else if ((flag === "--limit" || flag === "--batch-size") && next) { args.limit = Math.max(1, Number(next) || Infinity); i += 1; }
        else if (flag === "--sample" && next) { args.sample = Math.max(1, Number(next) || Infinity); i += 1; }
        else if (flag === "--delay" && next) { args.delay = Math.max(0, Number(next) || 0); i += 1; }
        else if (flag === "--max-retries" && next) { args.maxRetries = Math.max(0, Number(next) || 0); i += 1; }
        else if (flag === "--retry-delay" && next) { args.retryDelay = Math.max(0, Number(next) || 35000); i += 1; }
        else if (flag === "--checkpoint" && next) { args.checkpoint = path.resolve(next); i += 1; }
        else if (flag === "--resume") { args.resume = true; }
        else if (flag === "--out" && next) { args.out = path.resolve(next); i += 1; }
        else if (flag === "--baseline" && next) { args.baseline = path.resolve(next); i += 1; }
    }
    return args;
};

(async () => {
    const opts = parseArgs(process.argv.slice(2));
    const dataset = loadAndValidateDataset(opts.dataset);
    const baselineReport = opts.baseline && fs.existsSync(opts.baseline)
        ? JSON.parse(fs.readFileSync(opts.baseline, "utf8"))
        : null;

    const connected = await connectDatabase();
    if (!connected) {
        throw new Error("MongoDB connection is required to run live RAG evaluation.");
    }

    try {
        const report = await runBenchmark({
            dataset,
            mode: opts.mode,
            repoFilter: opts.repo,
            maxQuestions: opts.limit,
            sampleSize: opts.sample,
            delayMs: opts.delay,
            maxRetries: opts.maxRetries,
            retryDelayMs: opts.retryDelay,
            checkpointPath: opts.checkpoint,
            resume: opts.resume,
            baselineReport
        });

        const { jsonPath, mdPath } = writeReports({
            report,
            outputDir: opts.out,
            prefix: `rag-eval-${opts.mode}`
        });

        console.log(JSON.stringify({
            mode: report.mode,
            counts: report.summary.counts,
            retrieval: report.summary.retrieval,
            answerAndGrounding: report.summary.answerAndGrounding,
            operational: report.summary.operational,
            jsonPath,
            mdPath
        }, null, 2));
    } finally {
        await disconnectDatabase();
    }
})().catch((err) => {
    console.error("Evaluation failed:", err.message);
    process.exit(1);
});
