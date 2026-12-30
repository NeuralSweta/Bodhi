const fs = require("fs");
const path = require("path");

const fmt = (val) => (val === null || val === undefined ? "N/A (not reliably calculable)" : String(val));

const formatMarkdownReport = (report) => {
    const lines = [];
    lines.push(`# Bodhi RAG Evaluation Report: ${report.benchmarkName} (${report.benchmarkVersion})`);
    lines.push("");
    lines.push(`- **Generated At**: ${report.generatedAt}`);
    lines.push(`- **Evaluation Mode**: \`${report.mode}\`${report.promptVersion ? ` (promptVersion: \`${report.promptVersion}\`)` : ""}`);
    lines.push(`- **Counts**: Total=${report.summary.counts.total}, Passed=${report.summary.counts.passed}, Failed=${report.summary.counts.failed}, Skipped=${report.summary.counts.skipped}, Errored=${report.summary.counts.errored}`);
    lines.push("");

    lines.push("## Repositories Evaluated");
    for (const r of report.repositories) {
        lines.push(`- **${r.fullName}** (\`${r.repositoryId || "unresolved"}\`) — status: \`${r.status}\`, activeIndexVersion: \`${r.activeIndexVersion ?? "none"}\`, commit: \`${r.indexedCommitSha || "unknown"}\`${r.reason ? ` (${r.reason})` : ""}`);
    }
    lines.push("");

    lines.push("## Metrics & Scoring Methodology");
    lines.push("");
    lines.push("### Retrieval Metrics (Deterministic)");
    lines.push(`- **Hit Rate@K**: ${fmt(report.summary.retrieval.hitRateAtK)}`);
    lines.push(`- **Recall@K**: ${fmt(report.summary.retrieval.recallAtK)}`);
    lines.push(`- **MRR**: ${fmt(report.summary.retrieval.mrr)}`);
    lines.push(`- **Expected Evidence Match Rate**: ${fmt(report.summary.retrieval.expectedEvidenceMatchRate)}`);
    lines.push("");

    lines.push("### Answer & Grounding Metrics");
    lines.push(`- **Citation File Accuracy** (*deterministic*): ${fmt(report.summary.answerAndGrounding.citationFileAccuracy.value)}`);
    lines.push(`- **Citation Evidence Accuracy** (*deterministic*): ${fmt(report.summary.answerAndGrounding.citationEvidenceAccuracy.value)}`);
    lines.push(`- **Unsupported-Question Refusal Rate** (*deterministic/heuristic*): ${fmt(report.summary.answerAndGrounding.unsupportedRefusalRate.value)}`);
    lines.push(`- **Expected Answer Criteria Coverage** (*heuristic*): ${fmt(report.summary.answerAndGrounding.expectedCriteriaCoverage.value)}`);
    lines.push(`- **Cross-File Reasoning Success** (*heuristic*): ${fmt(report.summary.answerAndGrounding.crossFileReasoningSuccess.value)}`);
    lines.push(`- **Cases Flagged for Manual Review**: ${report.summary.answerAndGrounding.manualReviewRequiredCount}`);
    lines.push("");

    lines.push("### Operational Metrics (Deterministic)");
    lines.push(`- **Successful Request Rate**: ${fmt(report.summary.operational.successfulRequestRate)}`);
    lines.push(`- **Average Latency (ms)**: ${fmt(report.summary.operational.avgLatencyMs)}`);
    lines.push(`- **Total Retries**: ${report.summary.operational.totalRetries}`);
    lines.push(`- **Token Usage**: ${fmt(report.summary.operational.totalTokens)} — *${report.summary.operational.tokenUsageNote}*`);
    lines.push("");

    if (report.baselineComparison) {
        lines.push("## Baseline Comparison");
        lines.push(`Compared against baseline generated at \`${report.baselineComparison.baselineTimestamp || "unknown"}\`:`);
        for (const [k, v] of Object.entries(report.baselineComparison.deltas)) {
            lines.push(`- **${k}**: ${v === null ? "N/A" : (v >= 0 ? `+${v}` : String(v))}`);
        }
        lines.push("");
    }

    lines.push("## Per-Question Results");
    lines.push("| ID | Repo | Category | Status | Recall@K | Criteria | Citations | Reason |");
    lines.push("|---|---|---|---|---|---|---|---|");
    for (const c of report.cases) {
        const recall = fmt(c.retrievalMetrics?.recallAtK);
        const crit = fmt(c.answerMetrics?.criteria?.score);
        const cites = c.answerMetrics?.citedFiles?.length ? c.answerMetrics.citedFiles.join(", ") : "none";
        const reason = (c.failureReasons || []).join("; ") || (c.skipReason || "—");
        lines.push(`| ${c.id} | ${c.repository} | ${c.category} | ${c.status} | ${recall} | ${crit} | ${cites} | ${reason} |`);
    }
    lines.push("");

    return lines.join("\n");
};

const writeReports = ({ report, outputDir, prefix = "rag-eval" }) => {
    fs.mkdirSync(outputDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const jsonPath = path.join(outputDir, `${prefix}-${stamp}.json`);
    const mdPath = path.join(outputDir, `${prefix}-${stamp}.md`);

    fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2), "utf8");
    fs.writeFileSync(mdPath, formatMarkdownReport(report), "utf8");

    return { jsonPath, mdPath };
};

module.exports = {
    formatMarkdownReport,
    writeReports
};
