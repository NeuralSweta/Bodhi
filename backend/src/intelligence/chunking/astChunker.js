const crypto = require("crypto");
const env = require("../../config/env");
const { estimateTokens, computeLocalEmbedding, LOCAL_EMBEDDING_DIMS } = require("../../services/ai/aiProvider.interface");
const { EMBEDDING_CONTRACT_VERSION } = require("../../services/ai/aiRouter.service");

const IMPORT_LINE_RE = /^\s*(import\s|from\s+\S+\s+import|const\s+.*=\s*require\(|require\(|#include\s|using\s|use\s|package\s)/;

const sha256 = (value) =>
    crypto.createHash("sha256").update(String(value || "")).digest("hex");

/**
 * Extracts top-of-file imports/package header so every chunk keeps module context.
 */
const extractImportsHeader = (lines) => {
    const headerLines = [];
    const scanLimit = Math.min(lines.length, 45);
    for (let i = 0; i < scanLimit; i++) {
        const trimmed = lines[i].trim();
        if (
            IMPORT_LINE_RE.test(lines[i]) ||
            (headerLines.length > 0 && (trimmed === "" || trimmed.startsWith(")") || trimmed.startsWith("}") || trimmed.endsWith(",")))
        ) {
            headerLines.push(lines[i]);
        } else if (headerLines.length > 0 && !trimmed.startsWith("//") && !trimmed.startsWith("#")) {
            break;
        }
        if (headerLines.join("\n").length > 600) {
            break;
        }
    }
    return headerLines.join("\n").trim().slice(0, 600);
};

const buildChunkSummary = ({ filePath, language, startLine, endLine, symbolName, symbolType, parentSymbol }) => {
    const langPrefix = language ? `${language} ` : "";
    if (symbolName) {
        const parentInfo = parentSymbol ? ` in ${parentSymbol}` : "";
        return `${langPrefix}${symbolType || "symbol"} ${symbolName}${parentInfo} (${filePath}:${startLine}-${endLine})`;
    }
    return `${langPrefix}code block in ${filePath}:${startLine}-${endLine}`;
};

/**
 * Splits a source file into AST-aware chunks and returns explicit coverage metadata
 * so chunk limits never silently discard the remainder of large files.
 */
const chunkSourceFileWithReport = ({
    filePath,
    language = null,
    content = "",
    symbols = [],
    contentHash = null,
    commitSha = null,
    indexVersion = 1,
    targetChars = env.CHUNK_TARGET_CHARS,
    maxChunks = env.MAX_CHUNKS_PER_FILE,
    skipEmbedding = false
}) => {
    const raw = String(content || "");
    if (!raw.trim()) {
        return {
            chunks: [],
            totalChunksGenerated: 0,
            chunksOmitted: 0,
            partialCoverage: false,
            omittedLineStart: null,
            omittedLineEnd: null,
            linesTotal: 0,
            linesIndexed: 0
        };
    }

    const lines = raw.split(/\r?\n/);
    const totalLines = lines.length;
    const importsHeader = extractImportsHeader(lines);

    const sortedSymbols = [...symbols]
        .filter((s) => s.startLine >= 1 && s.endLine >= s.startLine && s.endLine <= totalLines)
        .sort((a, b) => a.startLine - b.startLine || (b.endLine - b.startLine) - (a.endLine - a.startLine));

    const topLevelUnits = [];
    let coveredUntil = 0;

    for (const sym of sortedSymbols) {
        if (sym.startLine <= coveredUntil) {
            continue;
        }
        const spanText = lines.slice(sym.startLine - 1, sym.endLine).join("\n");
        if (spanText.length > targetChars * 2.2) {
            const childMethods = sortedSymbols.filter(
                (child) =>
                    child !== sym &&
                    child.startLine >= sym.startLine &&
                    child.endLine <= sym.endLine &&
                    child.endLine - child.startLine < sym.endLine - sym.startLine
            );
            if (childMethods.length > 0) {
                let cursor = sym.startLine;
                for (const method of childMethods) {
                    if (method.startLine > cursor) {
                        topLevelUnits.push({
                            startLine: cursor,
                            endLine: method.startLine - 1,
                            symbolName: sym.name,
                            symbolType: sym.type,
                            parentSymbol: sym.parentSymbol || null
                        });
                    }
                    topLevelUnits.push({
                        startLine: method.startLine,
                        endLine: method.endLine,
                        symbolName: method.name,
                        symbolType: method.type,
                        parentSymbol: method.parentSymbol || sym.name
                    });
                    cursor = method.endLine + 1;
                }
                if (cursor <= sym.endLine) {
                    topLevelUnits.push({
                        startLine: cursor,
                        endLine: sym.endLine,
                        symbolName: sym.name,
                        symbolType: sym.type,
                        parentSymbol: sym.parentSymbol || null
                    });
                }
                coveredUntil = sym.endLine;
                continue;
            }
        }

        topLevelUnits.push({
            startLine: sym.startLine,
            endLine: sym.endLine,
            symbolName: sym.name,
            symbolType: sym.type,
            parentSymbol: sym.parentSymbol || null
        });
        coveredUntil = sym.endLine;
    }

    const fullSegments = [];
    let lineCursor = 1;
    for (const unit of topLevelUnits) {
        if (unit.startLine > lineCursor) {
            fullSegments.push({
                startLine: lineCursor,
                endLine: unit.startLine - 1,
                symbolName: null,
                symbolType: null,
                parentSymbol: null
            });
        }
        fullSegments.push(unit);
        lineCursor = unit.endLine + 1;
    }
    if (lineCursor <= totalLines) {
        fullSegments.push({
            startLine: lineCursor,
            endLine: totalLines,
            symbolName: null,
            symbolType: null,
            parentSymbol: null
        });
    }

    const rawChunks = [];
    let bufferUnit = null;

    const flushBuffer = () => {
        if (!bufferUnit) return;
        const text = lines.slice(bufferUnit.startLine - 1, bufferUnit.endLine).join("\n");
        if (text.trim()) {
            rawChunks.push({ ...bufferUnit, content: text });
        }
        bufferUnit = null;
    };

    for (const seg of fullSegments) {
        const segText = lines.slice(seg.startLine - 1, seg.endLine).join("\n");
        if (!segText.trim()) continue;

        if (segText.length > targetChars * 1.8) {
            flushBuffer();
            let subStart = seg.startLine;
            while (subStart <= seg.endLine) {
                let charAcc = 0;
                let subEnd = subStart;
                while (subEnd <= seg.endLine) {
                    const lineLen = lines[subEnd - 1].length + 1;
                    if (charAcc + lineLen > targetChars && subEnd > subStart) {
                        break;
                    }
                    charAcc += lineLen;
                    subEnd += 1;
                }
                const effectiveEnd = Math.min(seg.endLine, Math.max(subStart, subEnd - 1));
                const chunkText = lines.slice(subStart - 1, effectiveEnd).join("\n");
                if (chunkText.trim()) {
                    rawChunks.push({
                        startLine: subStart,
                        endLine: effectiveEnd,
                        symbolName: seg.symbolName,
                        symbolType: seg.symbolType,
                        parentSymbol: seg.parentSymbol,
                        content: chunkText
                    });
                }
                subStart = effectiveEnd + 1;
            }
            continue;
        }

        if (!bufferUnit) {
            bufferUnit = { ...seg };
            continue;
        }

        const mergedText = lines.slice(bufferUnit.startLine - 1, seg.endLine).join("\n");
        if (mergedText.length <= targetChars && !bufferUnit.symbolName && !seg.symbolName) {
            bufferUnit.endLine = seg.endLine;
        } else if (mergedText.length <= Math.floor(targetChars * 0.75) && (!bufferUnit.symbolName || !seg.symbolName)) {
            bufferUnit.endLine = seg.endLine;
            bufferUnit.symbolName = bufferUnit.symbolName || seg.symbolName;
            bufferUnit.symbolType = bufferUnit.symbolType || seg.symbolType;
            bufferUnit.parentSymbol = bufferUnit.parentSymbol || seg.parentSymbol;
        } else {
            flushBuffer();
            bufferUnit = { ...seg };
        }
    }
    flushBuffer();

    const totalChunksGenerated = rawChunks.length;
    let selectedRaw = rawChunks;
    let chunksOmitted = 0;
    let omittedLineStart = null;
    let omittedLineEnd = null;

    if (rawChunks.length > maxChunks) {
        // Keep the first (maxChunks - 1) chunks plus a structured continuation index chunk summarizing omitted symbols/lines
        const headCount = Math.max(1, maxChunks - 1);
        const kept = rawChunks.slice(0, headCount);
        const omitted = rawChunks.slice(headCount);
        chunksOmitted = omitted.length;
        omittedLineStart = omitted[0].startLine;
        omittedLineEnd = omitted[omitted.length - 1].endLine;

        const omittedSymbolsSummary = omitted
            .map((c) => c.symbolName ? `${c.symbolName} (L${c.startLine}-${c.endLine})` : `lines ${c.startLine}-${c.endLine}`)
            .slice(0, 25)
            .join(", ");

        const continuationChunk = {
            startLine: omittedLineStart,
            endLine: omittedLineEnd,
            symbolName: null,
            symbolType: null,
            parentSymbol: null,
            isContinuation: true,
            content: `[PARTIAL FILE COVERAGE NOTICE: ${chunksOmitted} additional chunks covering lines ${omittedLineStart}-${omittedLineEnd} exceeded MAX_CHUNKS_PER_FILE=${maxChunks}. Unindexed sections include: ${omittedSymbolsSummary}]`
        };
        selectedRaw = maxChunks >= 2 ? [...kept, continuationChunk] : kept;
    }

    const now = new Date();
    const chunks = selectedRaw.map((chunk, chunkIndex) => {
        const summary = chunk.isContinuation
            ? `Continuation notice for ${filePath}:${chunk.startLine}-${chunk.endLine}`
            : buildChunkSummary({
                filePath,
                language,
                startLine: chunk.startLine,
                endLine: chunk.endLine,
                symbolName: chunk.symbolName,
                symbolType: chunk.symbolType,
                parentSymbol: chunk.parentSymbol
            });
        const embeddingInput = `${filePath}\n${summary}\n${importsHeader}\n${chunk.content}`;
        return {
            indexVersion,
            filePath,
            language,
            chunkIndex,
            chunkHash: sha256(`${filePath}:${chunk.startLine}:${chunk.endLine}:${chunk.content}`),
            contentHash,
            startLine: chunk.startLine,
            endLine: chunk.endLine,
            symbolName: chunk.symbolName,
            symbolType: chunk.symbolType,
            parentSymbol: chunk.parentSymbol,
            importsHeader,
            content: chunk.content,
            summary,
            isContinuation: Boolean(chunk.isContinuation),
            tokensEstimate: estimateTokens(chunk.content),
            embedding: skipEmbedding ? [] : computeLocalEmbedding(embeddingInput),
            embeddingProvider: "local-hash",
            embeddingModel: "deterministic-ngram-128d",
            embeddingDimension: skipEmbedding ? 0 : LOCAL_EMBEDDING_DIMS,
            embeddingVersion: EMBEDDING_CONTRACT_VERSION,
            embeddedAt: now,
            commitSha
        };
    });

    const linesIndexed = chunks
        .filter((c) => !c.isContinuation)
        .reduce((sum, c) => sum + (c.endLine - c.startLine + 1), 0);

    return {
        chunks,
        totalChunksGenerated,
        chunksOmitted,
        partialCoverage: chunksOmitted > 0,
        omittedLineStart,
        omittedLineEnd,
        linesTotal: totalLines,
        linesIndexed: Math.min(totalLines, linesIndexed)
    };
};

/**
 * Backward-compatible array-returning wrapper.
 */
const chunkSourceFile = (params) => chunkSourceFileWithReport(params).chunks;

module.exports = {
    chunkSourceFile,
    chunkSourceFileWithReport,
    extractImportsHeader
};
