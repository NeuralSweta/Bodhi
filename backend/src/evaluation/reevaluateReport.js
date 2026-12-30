const fs = require("fs");
const path = require("path");
const { loadAndValidateDataset } = require("./datasetSchema");
const {
    computeAnswerAndCitationMetrics,
    classifyAnswerQuality,
    aggregateCaseMetrics
} = require("./metrics");
const { writeReports } = require("./reportGenerator");

const reevaluateSavedReport = (savedReport, dataset) => {
    const qMap = new Map();
    for (const rSpec of dataset.repositories) {
        for (const q of rSpec.questions) {
            qMap.set(`${rSpec.fullName}::${q.id}`, q);
        }
    }

    const rescoredCases = [];
    const changes = [];

    for (const c of savedReport.cases || []) {
        if (c.status === "errored" || c.status === "skipped") {
            rescoredCases.push({
                ...c,
                operationalStatus: c.status === "errored" ? "errored" : "skipped",
                answerQualityStatus: "not_evaluated"
            });
            continue;
        }

        const qSpec = qMap.get(`${c.repository}::${c.id}`);
        if (!qSpec) {
            rescoredCases.push(c);
            continue;
        }

        const retrievedSources = (c.retrievedChunks && c.retrievedChunks.length > 0)
            ? c.retrievedChunks
            : (c.retrievedSourceFiles || []).map((p) => ({ path: p }));

        const answerMetrics = computeAnswerAndCitationMetrics({
            questionSpec: qSpec,
            answer: c.answer || c.answerPreview || "",
            retrievedSources,
            verification: c.verification || null
        });

        const { answerQualityStatus, reasons } = classifyAnswerQuality({
            questionSpec: qSpec,
            retrievalMetrics: c.retrievalMetrics,
            answerMetrics,
            verification: c.verification || null
        });

        const updated = {
            ...c,
            operationalStatus: "completed",
            answerQualityStatus,
            status: answerQualityStatus === "passed" ? "passed" : "failed",
            answerMetrics,
            citations: answerMetrics.citedFiles,
            needsManualReview: answerQualityStatus !== "passed",
            failureReasons: reasons,
            originalStatus: c.status,
            originalCitationFileAccuracy: c.answerMetrics?.citationFileAccuracy ?? null,
            originalCitationEvidenceAccuracy: c.answerMetrics?.citationEvidenceAccuracy ?? null
        };
        rescoredCases.push(updated);

        changes.push({
            id: c.id,
            originalStatus: c.status,
            correctedAnswerQualityStatus: answerQualityStatus,
            originalFileAcc: c.answerMetrics?.citationFileAccuracy ?? null,
            correctedFileAcc: answerMetrics.citationFileAccuracy,
            originalEvidenceAcc: c.answerMetrics?.citationEvidenceAccuracy ?? null,
            correctedEvidenceAcc: answerMetrics.citationEvidenceAccuracy,
            reasons
        });
    }

    const summary = aggregateCaseMetrics(rescoredCases);
    return {
        report: {
            ...savedReport,
            generatedAt: new Date().toISOString(),
            reevaluatedFrom: savedReport.generatedAt || null,
            summary,
            cases: rescoredCases
        },
        changes
    };
};

if (require.main === module) {
    const argv = process.argv.slice(2);
    const reportArg = argv[argv.indexOf("--report") + 1];
    const datasetArg = argv.includes("--dataset")
        ? argv[argv.indexOf("--dataset") + 1]
        : path.resolve(__dirname, "../../evaluation/datasets/bodhi-passport.benchmark.json");
    const outArg = argv.includes("--out")
        ? argv[argv.indexOf("--out") + 1]
        : path.resolve(__dirname, "../../evaluation/reports");

    if (!reportArg || !fs.existsSync(path.resolve(reportArg))) {
        console.error("Usage: node src/evaluation/reevaluateReport.js --report <saved-report.json>");
        process.exit(1);
    }

    const saved = JSON.parse(fs.readFileSync(path.resolve(reportArg), "utf8"));
    const dataset = loadAndValidateDataset(path.resolve(datasetArg));
    const { report, changes } = reevaluateSavedReport(saved, dataset);
    const { jsonPath, mdPath } = writeReports({
        report,
        outputDir: path.resolve(outArg),
        prefix: "rag-eval-full-rescored"
    });

    console.log(JSON.stringify({
        originalSummary: saved.summary.answerAndGrounding,
        correctedSummary: report.summary.answerAndGrounding,
        correctedCounts: report.summary.counts,
        changes,
        jsonPath,
        mdPath
    }, null, 2));
}

module.exports = { reevaluateSavedReport };
