const path = require("path");
const RepositoryFile = require("../../models/RepositoryFile");
const CodeSymbol = require("../../models/CodeSymbol");

const SECRET_LEAK_PATTERNS = [
    /(mongodb(?:\+srv)?:\/\/)([^:@\s]+):([^@\s]+)@/gi,
    /(gh[pousr]_[A-Za-z0-9_]{8,})/g,
    /(gsk_[A-Za-z0-9_]{8,})/g,
    /(sk-[A-Za-z0-9_-]{14,})/g,
    /(-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |OPENSSH )?PRIVATE KEY-----)/g,
    /((?:API_KEY|SECRET|PASSWORD|TOKEN)\s*[=:]\s*["']?)([A-Za-z0-9_./-]{16,})(["']?)/gi
];

const redactAccidentalSecrets = (text) => {
    let output = String(text || "");
    output = output.replace(SECRET_LEAK_PATTERNS[0], "$1***:***@");
    output = output.replace(SECRET_LEAK_PATTERNS[1], "[REDACTED_TOKEN]");
    output = output.replace(SECRET_LEAK_PATTERNS[2], "[REDACTED_KEY]");
    output = output.replace(SECRET_LEAK_PATTERNS[3], "[REDACTED_KEY]");
    output = output.replace(SECRET_LEAK_PATTERNS[4], "[REDACTED_PRIVATE_KEY]");
    output = output.replace(SECRET_LEAK_PATTERNS[5], "$1[REDACTED_SECRET]$3");
    return output;
};

const KNOWN_FILE_EXTENSIONS = new Set([
    "js", "jsx", "mjs", "cjs", "ts", "tsx", "mts", "cts",
    "py", "pyw", "java", "c", "h", "cpp", "cc", "cxx", "hpp", "hh",
    "go", "rs", "rb", "php", "cs", "kt", "kts", "swift", "sh", "bash",
    "json", "yaml", "yml", "toml", "ini", "env", "conf", "xml", "gradle",
    "md", "mdx", "txt", "rst", "html", "htm", "css", "scss", "sql", "lock"
]);

const KNOWN_EXTENSIONLESS_FILES = new Set([
    "dockerfile", "makefile", "procfile", "gemfile", "rakefile", "license", "readme", "changelog"
]);

/**
 * Normalizes a candidate repository-relative path and rejects traversal / absolute host paths.
 */
const normalizeRepoPath = (rawPath) => {
    if (!rawPath || typeof rawPath !== "string") return { valid: false, reason: "empty_path" };
    let cleaned = rawPath.trim().replace(/\\/g, "/");
    if (!cleaned || /^https?:\/\//i.test(cleaned)) {
        return { valid: false, reason: "url_not_path" };
    }
    if (/^[a-zA-Z]:\//.test(cleaned) || cleaned.startsWith("//")) {
        return { valid: false, reason: "absolute_host_path" };
    }
    cleaned = cleaned.replace(/^\/+/, "").replace(/^\.\//, "");
    const segments = cleaned.split("/");
    if (segments.some((seg) => seg === ".." || seg === "")) {
        if (segments.includes("..")) {
            return { valid: false, reason: "path_traversal" };
        }
        cleaned = segments.filter(Boolean).join("/");
    }
    const normalized = path.posix.normalize(cleaned);
    if (!normalized || normalized === "." || normalized.startsWith("../")) {
        return { valid: false, reason: "path_traversal" };
    }
    return { valid: true, path: normalized };
};

const looksLikeRepoFilePath = (candidate, knownPathsSet = null) => {
    if (!candidate) return false;
    if (knownPathsSet && knownPathsSet.has(candidate)) return true;
    const base = path.posix.basename(candidate);
    const lowerBase = base.toLowerCase();
    if (KNOWN_EXTENSIONLESS_FILES.has(lowerBase)) return true;
    const dotIdx = lowerBase.lastIndexOf(".");
    if (dotIdx <= 0 || dotIdx === lowerBase.length - 1) return false;
    const ext = lowerBase.slice(dotIdx + 1);
    if (!KNOWN_FILE_EXTENSIONS.has(ext)) return false;
    // Reject obvious version numbers or abbreviations like v1.2 or e.g.
    if (/^\d+$/.test(ext) || /^v?\d+\.\d+/.test(base)) return false;
    return true;
};

const SHELL_COMMAND_PREFIX_RE = /^(?:node|npm|npx|pnpm|yarn|python3?|git|docker|curl|wget|ls|cd|cat|echo|rm|mkdir|chmod|sh|bash|powershell|pwsh|nodemon)\s+/i;

const resolveUniquePathInSet = (candidatePath, knownPathsSet) => {
    if (!knownPathsSet || knownPathsSet.size === 0) return candidatePath;
    if (knownPathsSet.has(candidatePath)) return candidatePath;
    // Resolve bare basenames or shortened relative suffixes only when uniquely matched.
    const matches = [];
    for (const known of knownPathsSet) {
        if (known === candidatePath || known.endsWith(`/${candidatePath}`)) {
            matches.push(known);
            if (matches.length > 1) {
                return candidatePath;
            }
        }
    }
    return matches.length === 1 ? matches[0] : candidatePath;
};

/**
 * Parses practical citation formats (backticked, plain text, spaces inside backticks/quotes,
 * root files like `server.js:10`, `:L10-L25`, etc.) without relying on one brittle regex.
 */
const parseCitations = (answerText, knownPathsSet = null) => {
    const text = String(answerText || "");
    const parsed = [];
    const seenKeys = new Set();

    // Strip fenced code blocks so code examples inside blocks aren't misread as prose citations
    const proseOnly = text.replace(/```[\s\S]*?```/g, "\n");

    const pushCandidate = (raw, rawPath, startStr, endStr) => {
        const trimmedRawPath = String(rawPath || "").trim();
        // Skip shell command invocations like `node server.js`
        if (SHELL_COMMAND_PREFIX_RE.test(trimmedRawPath)) {
            return;
        }

        const hasLineRef = startStr !== undefined && startStr !== null;
        const norm = normalizeRepoPath(trimmedRawPath);
        if (!norm.valid) {
            if (norm.reason === "absolute_host_path") {
                parsed.push({
                    raw,
                    path: rawPath,
                    normalizedPath: null,
                    pathValid: false,
                    pathError: norm.reason,
                    startLine: hasLineRef ? Number(startStr) : null,
                    endLine: endStr ? Number(endStr) : (hasLineRef ? Number(startStr) : null)
                });
                return;
            }
            if (norm.reason === "path_traversal") {
                // Skip bare extensionless JS/TS relative import fragments (e.g. `../middleware/authenticate`)
                const base = path.posix.basename(trimmedRawPath.replace(/\\/g, "/"));
                const hasExtension = base.includes(".") && !base.startsWith(".");
                if (!hasExtension && !hasLineRef) {
                    return;
                }
                parsed.push({
                    raw,
                    path: rawPath,
                    normalizedPath: null,
                    pathValid: false,
                    pathError: norm.reason,
                    startLine: hasLineRef ? Number(startStr) : null,
                    endLine: endStr ? Number(endStr) : (hasLineRef ? Number(startStr) : null)
                });
            }
            return;
        }

        let candidatePath = norm.path;
        if (!looksLikeRepoFilePath(candidatePath, knownPathsSet)) {
            return;
        }

        candidatePath = resolveUniquePathInSet(candidatePath, knownPathsSet);

        const startLine = hasLineRef ? Number(startStr) : null;
        const endLine = endStr !== undefined && endStr !== null ? Number(endStr) : startLine;
        const dedupeKey = `${candidatePath}:${startLine ?? ""}-${endLine ?? ""}`;
        if (seenKeys.has(dedupeKey)) return;
        seenKeys.add(dedupeKey);

        parsed.push({
            raw,
            path: candidatePath,
            normalizedPath: candidatePath,
            pathValid: true,
            pathError: null,
            startLine,
            endLine
        });
    };

    // Pass 1: Backticked citations (supports spaces in filenames like `docs/my guide.md:L10-L20`)
    const backtickRe = /`([^`\n]+?)`/g;
    let m;
    while ((m = backtickRe.exec(proseOnly)) !== null) {
        const inner = m[1].trim();
        const lineSplit = inner.match(/^(.+?):L?(\d+)(?:\s*[-–]\s*L?(\d+))?$/i);
        if (lineSplit) {
            pushCandidate(m[0], lineSplit[1], lineSplit[2], lineSplit[3]);
        } else if (!/\s{2,}|[(){}=;]/.test(inner)) {
            pushCandidate(m[0], inner, null, null);
        }
    }

    // Pass 1b: CJK lenticular bracket citations emitted by models such as openai/gpt-oss-120b
    // e.g. 【backend/src/middleware/errorHandler.js:1-2】
    const lenticularRe = /【([^】\n]+?)】/g;
    while ((m = lenticularRe.exec(proseOnly)) !== null) {
        const inner = m[1].trim();
        const lineSplit = inner.match(/^(.+?):L?(\d+)(?:\s*[-–]\s*L?(\d+))?$/i);
        if (lineSplit) {
            pushCandidate(m[0], lineSplit[1], lineSplit[2], lineSplit[3]);
        } else if (!/\s{2,}|[(){}=;]/.test(inner)) {
            pushCandidate(m[0], inner, null, null);
        }
    }

    // Pass 2: Unbackticked path citations in prose (e.g. backend/src/app.js:10-25 or server.js:L10)
    const plainRe = /(?:^|[\s(,[])((?:\.\.?\/|\/|[a-zA-Z]:\\)?[a-zA-Z0-9_.-]+(?:[\\/][a-zA-Z0-9_.-]+)*\.[a-zA-Z0-9]+)(?::L?(\d+)(?:\s*[-–]\s*L?(\d+))?)?(?=$|[\s),.;!?\]])/gm;
    while ((m = plainRe.exec(proseOnly)) !== null) {
        pushCandidate(m[0].trim(), m[1], m[2], m[3]);
    }

    return parsed;
};

/**
 * Backward-compatible alias.
 */
const extractCitedPathsAndLines = (answerText, knownPathsSet = null) =>
    parseCitations(answerText, knownPathsSet);

/**
 * Extracts explicit symbol mentions inside backticks (e.g. `verifyMentorResponse` or `Repo.analyze`)
 * excluding paths, numbers, and shell flags.
 */
const extractCitedSymbols = (answerText, allSymbolNamesSet) => {
    const proseOnly = String(answerText || "").replace(/```[\s\S]*?```/g, "\n");
    const backtickRe = /`([A-Za-z_][A-Za-z0-9_.]*(?:\(\))?)`/g;
    const found = new Set();
    let m;
    while ((m = backtickRe.exec(proseOnly)) !== null) {
        const clean = m[1].replace(/\(\)$/, "");
        if (looksLikeRepoFilePath(clean)) continue;
        if (allSymbolNamesSet.has(clean) || /^[A-Z][a-zA-Z0-9]+|[a-z]+[A-Z][a-zA-Z0-9]+|\.[A-Za-z_][A-Za-z0-9_]*$/.test(clean)) {
            found.add(clean);
        }
    }
    return Array.from(found);
};

/**
 * Evaluates repository-specific claims in the answer against retrieved chunks & indexed symbols.
 */
const evaluateClaimsAgainstEvidence = ({
    answerText,
    retrievedChunks = [],
    fileByPath,
    symbolsByBareName,
    citedVerifiedPaths,
    rejectedCitations
}) => {
    const prose = String(answerText || "")
        .replace(/```[\s\S]*?```/g, "\n")
        .replace(/^>.*$/gm, "");

    const rawSentences = prose
        .split(/(?<=[.!?])\s+|\n+/)
        .map((s) => s.trim())
        .filter((s) => s.length >= 20 && !/^#{1,6}\s/.test(s) && !/couldn't verify/i.test(s));

    const chunkCorpus = retrievedChunks
        .map((c) => `${c.filePath}\n${c.symbolName || ""}\n${c.content || ""}`)
        .join("\n")
        .toLowerCase();

    const rejectedPathSet = new Set(rejectedCitations.map((r) => String(r.path || "").toLowerCase()));
    const claims = [];

    for (const sentence of rawSentences.slice(0, 20)) {
        const backticked = Array.from(sentence.matchAll(/`([^`]+)`/g)).map((m) => m[1].replace(/\(\)$/, ""));
        const repoTokens = backticked.filter((tok) => tok.length >= 3 && !/^(get|post|put|patch|delete|true|false|null)$/i.test(tok));

        // Only evaluate sentences that make concrete repository-specific assertions
        const isRepoClaim =
            repoTokens.length > 0 ||
            /\b(this file|this function|this class|endpoint|route|controller|service|model|exports|imports|calls|defined in|starts at|line \d+)\b/i.test(sentence);

        if (!isRepoClaim) continue;

        let referencesInvalidPath = false;
        let matchedEvidenceCount = 0;
        let totalCheckableRefs = 0;

        for (const tok of repoTokens) {
            const lowerTok = tok.toLowerCase();
            const bareTok = lowerTok.split(":")[0];
            if (rejectedPathSet.has(bareTok)) {
                referencesInvalidPath = true;
                totalCheckableRefs += 1;
                continue;
            }
            if (fileByPath.has(tok.split(":")[0]) || citedVerifiedPaths.has(tok.split(":")[0])) {
                totalCheckableRefs += 1;
                if (chunkCorpus.includes(bareTok)) {
                    matchedEvidenceCount += 1;
                }
                continue;
            }
            if (symbolsByBareName.has(tok.split(".").pop())) {
                totalCheckableRefs += 1;
                if (chunkCorpus.includes(lowerTok.split(".").pop())) {
                    matchedEvidenceCount += 1;
                }
                continue;
            }
            // Identifier mentioned in backticks (route, variable, function)
            if (/^[A-Za-z_/][A-Za-z0-9_./:-]{2,}$/.test(tok)) {
                totalCheckableRefs += 1;
                if (chunkCorpus.includes(lowerTok)) {
                    matchedEvidenceCount += 1;
                }
            }
        }

        // Check keyword overlap against retrieved chunks when no explicit backticks
        if (totalCheckableRefs === 0) {
            const words = (sentence.toLowerCase().match(/[a-z0-9_]{4,}/g) || [])
                .filter((w) => !["this", "that", "with", "from", "into", "when", "where", "which", "function", "file", "code"].includes(w));
            const hits = words.filter((w) => chunkCorpus.includes(w));
            if (retrievedChunks.length === 0) {
                claims.push({ text: sentence.slice(0, 180), status: "unsupported", reason: "No retrieved chunks available" });
            } else if (hits.length >= 2 || words.length === 0) {
                claims.push({ text: sentence.slice(0, 180), status: "supported", reason: "Supported by retrieved chunk evidence" });
            } else {
                claims.push({ text: sentence.slice(0, 180), status: "unsupported", reason: "Insufficient overlap with retrieved chunks" });
            }
            continue;
        }

        if (referencesInvalidPath) {
            claims.push({ text: sentence.slice(0, 180), status: "contradictory", reason: "Cites path not present in indexed repository" });
        } else if (matchedEvidenceCount === totalCheckableRefs) {
            claims.push({ text: sentence.slice(0, 180), status: "supported", reason: "Referenced paths/symbols verified in retrieved evidence" });
        } else if (matchedEvidenceCount > 0) {
            claims.push({ text: sentence.slice(0, 180), status: "unsupported", reason: "Some referenced identifiers were absent from retrieved chunks" });
        } else {
            claims.push({ text: sentence.slice(0, 180), status: "unsupported", reason: "Referenced identifiers not found in retrieved chunks" });
        }
    }

    const contradictoryCount = claims.filter((c) => c.status === "contradictory").length;
    const unsupportedCount = claims.filter((c) => c.status === "unsupported").length;
    const supportedCount = claims.filter((c) => c.status === "supported").length;

    let claimSupport = "supported";
    if (contradictoryCount > 0) claimSupport = "contradictory";
    else if (claims.length === 0 && retrievedChunks.length === 0) claimSupport = "unsupported";
    else if (unsupportedCount > 0 && supportedCount === 0) claimSupport = "unsupported";
    else if (unsupportedCount > 0) claimSupport = "partially_supported";

    return {
        claimSupport,
        supportedCount,
        unsupportedCount,
        contradictoryCount,
        totalEvaluated: claims.length,
        claims: claims.slice(0, 10)
    };
};

/**
 * Verifies LLM answer against indexed repository files, symbols, line ranges, and retrieved chunks.
 * Separates verification dimensions rather than collapsing everything into one boolean.
 */
const verifyMentorResponse = async ({
    repository,
    answer,
    retrievedSources = [],
    retrievedChunks = [],
    intent = "onboarding",
    language = "english"
}) => {
    let cleanAnswer = redactAccidentalSecrets(answer);

    const fileQuery = { repositoryId: repository._id };
    const symbolQuery = { repositoryId: repository._id };
    if (repository.activeIndexVersion) {
        fileQuery.indexVersion = repository.activeIndexVersion;
        symbolQuery.indexVersion = repository.activeIndexVersion;
    }

    const [indexedFiles, indexedSymbols] = await Promise.all([
        RepositoryFile.find(fileQuery)
            .select("path lineCount parseStatus")
            .lean(),
        CodeSymbol.find(symbolQuery)
            .select("name filePath startLine endLine")
            .limit(5000)
            .lean()
    ]);

    const fileByPath = new Map(indexedFiles.map((f) => [f.path, f]));
    const knownPathsSet = new Set(fileByPath.keys());

    const symbolsByFile = new Map();
    const symbolsByFullName = new Map();
    const symbolsByBareName = new Map();
    const allSymbolNamesSet = new Set();

    for (const sym of indexedSymbols) {
        allSymbolNamesSet.add(sym.name);
        const bare = sym.name.split(".").pop();
        if (bare) allSymbolNamesSet.add(bare);

        if (!symbolsByFile.has(sym.filePath)) symbolsByFile.set(sym.filePath, []);
        symbolsByFile.get(sym.filePath).push(sym);

        if (!symbolsByFullName.has(sym.name)) symbolsByFullName.set(sym.name, []);
        symbolsByFullName.get(sym.name).push(sym);

        if (bare) {
            if (!symbolsByBareName.has(bare)) symbolsByBareName.set(bare, []);
            symbolsByBareName.get(bare).push(sym);
        }
    }

    // 1. Citation parsing & path/line validation
    const citations = parseCitations(cleanAnswer, knownPathsSet);
    const citedVerifiedPaths = new Set();
    const rejectedCitations = [];
    const invalidLineRanges = [];

    for (const cite of citations) {
        if (!cite.pathValid) {
            rejectedCitations.push({ path: cite.path, reason: cite.pathError });
            continue;
        }
        const file = fileByPath.get(cite.path);
        if (!file) {
            rejectedCitations.push({ path: cite.path, reason: "path_not_in_indexed_repository" });
            continue;
        }

        let rangeOk = true;
        if (cite.startLine !== null) {
            if (!Number.isInteger(cite.startLine) || cite.startLine < 1) {
                rangeOk = false;
                invalidLineRanges.push({ path: cite.path, startLine: cite.startLine, endLine: cite.endLine, reason: "start_line_below_1" });
            } else if (cite.endLine !== null && cite.endLine < cite.startLine) {
                rangeOk = false;
                invalidLineRanges.push({ path: cite.path, startLine: cite.startLine, endLine: cite.endLine, reason: "reversed_line_range" });
            } else if (file.lineCount > 0) {
                if (cite.startLine > file.lineCount) {
                    rangeOk = false;
                    invalidLineRanges.push({ path: cite.path, startLine: cite.startLine, endLine: cite.endLine, reason: `start_line_exceeds_${file.lineCount}` });
                } else if (cite.endLine !== null && cite.endLine > file.lineCount) {
                    rangeOk = false;
                    invalidLineRanges.push({ path: cite.path, startLine: cite.startLine, endLine: cite.endLine, reason: `end_line_exceeds_${file.lineCount}` });
                }
            }
        }

        if (rangeOk) {
            citedVerifiedPaths.add(cite.path);
        }
    }

    // 2. Validate symbols cited in the answer
    const citedSymbolCandidates = extractCitedSymbols(cleanAnswer, allSymbolNamesSet);
    const validatedSymbols = [];
    const ambiguousSymbols = [];
    const unrecognizedSymbols = [];

    for (const symName of citedSymbolCandidates) {
        const bare = symName.split(".").pop();
        const matches = symbolsByFullName.get(symName) || symbolsByBareName.get(bare) || [];
        if (matches.length === 0) {
            // Only flag symbol-like camelCase/dotted names that are not known files
            if (!knownPathsSet.has(symName) && (symName.includes(".") || /[a-z][A-Z]/.test(symName))) {
                unrecognizedSymbols.push(symName);
            }
        } else if (matches.length === 1) {
            validatedSymbols.push({ name: symName, filePath: matches[0].filePath, startLine: matches[0].startLine, endLine: matches[0].endLine, match: "exact" });
        } else {
            // Disambiguate if one match belongs to a cited file
            const inCited = matches.filter((m) => citedVerifiedPaths.has(m.filePath));
            if (inCited.length === 1) {
                validatedSymbols.push({ name: symName, filePath: inCited[0].filePath, startLine: inCited[0].startLine, endLine: inCited[0].endLine, match: "exact_in_cited_file" });
            } else {
                ambiguousSymbols.push({ name: symName, files: [...new Set(matches.map((m) => m.filePath))].slice(0, 5) });
            }
        }
    }

    // 3. Validate retrieved sources strictly (never preserve an unverified symbolName!)
    const verifiedSources = [];
    const seenSourceKeys = new Set();

    for (const src of retrievedSources) {
        const norm = normalizeRepoPath(src.path);
        if (!norm.valid) continue;
        const file = fileByPath.get(norm.path);
        if (!file) continue;

        const maxLine = file.lineCount > 0 ? file.lineCount : src.endLine;
        let safeStart = src.startLine ? Math.max(1, Number(src.startLine)) : null;
        let safeEnd = src.endLine ? Number(src.endLine) : safeStart;
        if (safeStart && maxLine && safeStart > maxLine) safeStart = maxLine;
        if (safeEnd && maxLine && safeEnd > maxLine) safeEnd = maxLine;
        if (safeStart && safeEnd && safeEnd < safeStart) safeEnd = safeStart;

        const key = `${norm.path}:${safeStart || 0}-${safeEnd || 0}`;
        if (seenSourceKeys.has(key)) continue;
        seenSourceKeys.add(key);

        // Validate symbol against the exact file and overlapping range
        let verifiedSymbolName = null;
        let symbolMatchStatus = "none";
        if (src.symbolName) {
            const fileSymbols = symbolsByFile.get(norm.path) || [];
            const bareTarget = src.symbolName.split(".").pop();
            const matchingFileSyms = fileSymbols.filter((s) =>
                (s.name === src.symbolName || s.name.split(".").pop() === bareTarget) &&
                (!safeStart || !safeEnd || (s.endLine >= safeStart && s.startLine <= safeEnd))
            );
            if (matchingFileSyms.length === 1) {
                verifiedSymbolName = matchingFileSyms[0].name;
                symbolMatchStatus = "exact";
            } else if (matchingFileSyms.length > 1) {
                verifiedSymbolName = matchingFileSyms[0].name;
                symbolMatchStatus = "ambiguous";
            } else {
                symbolMatchStatus = "invalid_or_missing";
            }
        }

        const isCited = citedVerifiedPaths.has(norm.path);
        verifiedSources.push({
            path: norm.path,
            startLine: safeStart,
            endLine: safeEnd,
            symbolName: verifiedSymbolName,
            symbolMatchStatus,
            evidenceType: src.evidenceType || "chunk",
            reason: src.reason || "Retrieved from indexed repository",
            commitSha: src.commitSha || repository.indexedCommitSha || null,
            indexVersion: repository.activeIndexVersion || null,
            verificationStatus: isCited ? "validated_and_cited" : "retrieved_and_validated",
            confidence: isCited ? "high" : (src.confidence || "medium")
        });
    }

    // 4. Claim-to-evidence checking
    const claimCheck = evaluateClaimsAgainstEvidence({
        answerText: cleanAnswer,
        retrievedChunks,
        fileByPath,
        symbolsByBareName,
        citedVerifiedPaths,
        rejectedCitations
    });

    // 5. Separated verification dimensions
    const sourceExists = verifiedSources.length > 0;
    const citationValidity = citations.length === 0
        ? "none"
        : rejectedCitations.length === 0
            ? "valid"
            : citedVerifiedPaths.size > 0
                ? "mixed"
                : "invalid";

    const symbolValidity = citedSymbolCandidates.length === 0
        ? "none"
        : unrecognizedSymbols.length > 0
            ? "invalid"
            : ambiguousSymbols.length > 0
                ? "ambiguous"
                : "valid";

    const hasLineCitations = citations.some((c) => c.startLine !== null);
    const lineRangeValidity = !hasLineCitations
        ? "not_specified"
        : invalidLineRanges.length === 0
            ? "valid"
            : "invalid";

    const evidenceCoverage = verifiedSources.length === 0
        ? "insufficient"
        : (citedVerifiedPaths.size > 0 && verifiedSources.length >= 1)
            ? "strong"
            : "partial";

    let overallStatus = "verified";
    if (!sourceExists) {
        overallStatus = "insufficient_evidence";
    } else if (rejectedCitations.length > 0 || invalidLineRanges.length > 0 || unrecognizedSymbols.length > 0) {
        overallStatus = citedVerifiedPaths.size > 0 ? "partially_verified" : "invalid_references";
    } else if (claimCheck.claimSupport === "contradictory" || claimCheck.claimSupport === "unsupported") {
        overallStatus = "unverified_claims";
    } else if (claimCheck.claimSupport === "partially_supported" || citations.length === 0) {
        overallStatus = "partially_verified";
    }

    // High confidence requires ALL strict conditions to pass
    const confidence = overallStatus === "verified" &&
        citedVerifiedPaths.size >= 1 &&
        claimCheck.claimSupport === "supported"
        ? "high"
        : (overallStatus === "insufficient_evidence" || overallStatus === "invalid_references")
            ? "low"
            : "medium";

    const warnings = [];
    if (rejectedCitations.length > 0) {
        const uniqueRejected = [...new Set(rejectedCitations.map((r) => r.path))];
        warnings.push(`Unverified file path(s) mentioned: ${uniqueRejected.join(", ")}`);
    }
    if (invalidLineRanges.length > 0) {
        warnings.push(
            `Invalid line range(s): ${invalidLineRanges.map((r) => `${r.path}:${r.startLine}-${r.endLine} (${r.reason})`).join(", ")}`
        );
    }
    if (unrecognizedSymbols.length > 0) {
        warnings.push(`Unrecognized symbol(s) not found in index: ${unrecognizedSymbols.join(", ")}`);
    }
    if (claimCheck.contradictoryCount > 0 || claimCheck.unsupportedCount > 0) {
        warnings.push(
            `${claimCheck.contradictoryCount} contradictory and ${claimCheck.unsupportedCount} unsupported repository claim(s) detected.`
        );
    }
    if (!sourceExists) {
        warnings.push("No direct source chunks matched this query in the indexed repository.");
    }
    if (sourceExists && citations.length === 0) {
        warnings.push("Answer did not include explicit file/line citations.");
    }

    // Append conservative notice when problems occur
    if (overallStatus === "insufficient_evidence" && !/couldn't verify|insufficient|not present in the indexed/i.test(cleanAnswer)) {
        const notice = language === "hinglish"
            ? "\n\n> **Verification Note:** I couldn't verify this from the indexed repository chunks alone. Please check if relevant files were skipped or point me to a specific file path."
            : "\n\n> **Verification Note:** I couldn't verify this completely from the indexed repository. Try asking about a specific indexed file or symbol.";
        cleanAnswer += notice;
    } else if (rejectedCitations.length > 0 || invalidLineRanges.length > 0) {
        const parts = [];
        if (rejectedCitations.length > 0) {
            const uniqueRejected = [...new Set(rejectedCitations.map((r) => r.path))];
            parts.push(`unverified path(s): \`${uniqueRejected.join("`, `")}\``);
        }
        if (invalidLineRanges.length > 0) {
            parts.push(`invalid line range(s): \`${invalidLineRanges.map((r) => `${r.path}:${r.startLine}-${r.endLine}`).join("`, `")}\``);
        }
        const notice = language === "hinglish"
            ? `\n\n> **Source Verification Warning:** Indexed repository mein ye verify nahi ho sake (${parts.join("; ")}). Sirf niche diye gaye verified sources par bharosa karein.`
            : `\n\n> **Source Verification Warning:** Could not verify ${parts.join("; ")} against the indexed repository. Rely only on the verified sources below.`;
        cleanAnswer += notice;
    }

    const legacyStatus = overallStatus === "verified"
        ? "verified"
        : overallStatus === "insufficient_evidence"
            ? "insufficient_evidence"
            : overallStatus === "invalid_references"
                ? "invalid_references"
                : "partial";

    const nextSteps = buildLearningNextSteps({ intent, language, verifiedSources });

    return {
        answer: cleanAnswer,
        sources: verifiedSources,
        verification: {
            status: legacyStatus,
            overall_status: overallStatus,
            source_exists: sourceExists,
            citation_validity: citationValidity,
            symbol_validity: symbolValidity,
            line_range_validity: lineRangeValidity,
            evidence_coverage: evidenceCoverage,
            claim_support: claimCheck.claimSupport,
            confidence,
            verifiedSourceCount: verifiedSources.length,
            citedVerifiedPaths: Array.from(citedVerifiedPaths),
            rejectedReferenceCount: rejectedCitations.length,
            invalidLineRangeCount: invalidLineRanges.length,
            unrecognizedSymbols,
            ambiguousSymbols,
            claimEvaluation: {
                totalEvaluated: claimCheck.totalEvaluated,
                supportedCount: claimCheck.supportedCount,
                unsupportedCount: claimCheck.unsupportedCount,
                contradictoryCount: claimCheck.contradictoryCount,
                claims: claimCheck.claims
            },
            warnings
        },
        nextSteps
    };
};

const buildLearningNextSteps = ({ intent, language, verifiedSources }) => {
    const topFile = verifiedSources[0]?.path;
    if (language === "hinglish") {
        if (intent === "request_lifecycle") {
            return [
                "Request validation aur middleware kaise kaam karta hai?",
                "Database operation aur error handling trace karo",
                topFile ? `${topFile} ko line by line samjhao` : "Main entry points dikhao"
            ];
        }
        if (intent === "architecture") {
            return [
                "Application execution kahan se start hota hai?",
                "Main API request ka complete flow samjhao",
                "Beginner ke liye onboarding guide do"
            ];
        }
        return [
            topFile ? `${topFile} ko beginner-friendly tareeke se samjhao` : "Project ki architecture samjhao",
            "Ye files aapas mein kaise connect hoti hain?",
            "Is flow se related interview questions batao"
        ];
    }

    if (intent === "request_lifecycle") {
        return [
            "Explain request validation and middleware in this flow",
            "Trace how errors and database updates are handled",
            topFile ? `Walk through ${topFile} line by line` : "Show the main entry points"
        ];
    }
    if (intent === "architecture") {
        return [
            "Where does execution start in this repository?",
            "Trace an end-to-end API request lifecycle",
            "How can I safely add a new feature here?"
        ];
    }
    return [
        topFile ? `Explain ${topFile} line by line` : "Explain the overall architecture",
        "How do these modules connect with each other?",
        "Give me interview questions based on this design"
    ];
};

module.exports = {
    verifyMentorResponse,
    redactAccidentalSecrets,
    parseCitations,
    extractCitedPathsAndLines,
    normalizeRepoPath,
    evaluateClaimsAgainstEvidence
};
