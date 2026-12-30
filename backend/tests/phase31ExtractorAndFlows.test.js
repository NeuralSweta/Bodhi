const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { withParsedTree } = require("../src/intelligence/parsers/treeSitterParser");
const { extractFromTree } = require("../src/intelligence/extractors/jsExtractor");

const parseJs = (source) => withParsedTree(source, ".js", (tree, lang) => extractFromTree(tree, lang.language));

describe("Phase 3.1: Higher-Order Wrapped Handler AST Extraction", () => {
    it("extracts exported async arrow handlers wrapped in asyncHandler with accurate name, lines, and call attribution", async () => {
        const source = [
            'const asyncHandler = require("../utils/asyncHandler");',
            'const archService = require("./architecture.service");',
            "",
            "const getArchitecture = asyncHandler(async (req, res) => {",
            "    const result = await archService.getRepositoryArchitecture(req.params.repositoryId);",
            "    return res.json({ success: true, data: result });",
            "});",
            "",
            "const getLegacy = catchAsync(function (req, res) {",
            "    return archService.getRepositorySymbols(req.params.repositoryId);",
            "});",
            "",
            "const mapped = items.map((x) => x + 1);",
            "const directFn = (a, b) => a + b;",
            "",
            "module.exports = { getArchitecture, getLegacy, directFn };"
        ].join("\n");

        const parsed = await parseJs(source);
        const byName = new Map(parsed.symbols.map((s) => [s.name, s]));

        // Wrapped async arrow handler extracted under original variable name
        assert.ok(byName.has("getArchitecture"));
        const getArch = byName.get("getArchitecture");
        assert.equal(getArch.type, "function");
        assert.equal(getArch.exported, true);
        assert.equal(getArch.startLine, 4);
        assert.equal(getArch.endLine, 7);
        assert.match(getArch.signature, /^async getArchitecture\(/);

        // Wrapped function expression extracted
        assert.ok(byName.has("getLegacy"));
        const getLeg = byName.get("getLegacy");
        assert.equal(getLeg.exported, true);
        assert.equal(getLeg.startLine, 9);
        assert.equal(getLeg.endLine, 11);

        // Unwrapped arrow function still extracted
        assert.ok(byName.has("directFn"));
        assert.equal(byName.get("directFn").exported, true);

        // Wrapper names NOT emitted as symbols; method-chain callbacks NOT emitted
        assert.ok(!byName.has("asyncHandler"));
        assert.ok(!byName.has("catchAsync"));
        assert.ok(!byName.has("mapped"));

        // No duplicate symbols
        assert.equal(parsed.symbols.length, 3);

        // Calls inside wrapped handlers attributed to the handler symbol
        const archCall = parsed.calls.find((c) => c.callee === "archService.getRepositoryArchitecture");
        assert.ok(archCall);
        assert.equal(archCall.caller, "getArchitecture");
    });

    it("extracts ESM exported wrapped handlers", async () => {
        const source = [
            "export const listItems = wrapHandler(async (req, res) => {",
            "    return service.findAll();",
            "});"
        ].join("\n");

        const parsed = await parseJs(source);
        assert.equal(parsed.symbols.length, 1);
        assert.equal(parsed.symbols[0].name, "listItems");
        assert.equal(parsed.symbols[0].exported, true);
        assert.equal(parsed.symbols[0].startLine, 1);
        assert.equal(parsed.symbols[0].endLine, 3);
    });

    it("extracts wrapped handlers from real Bodhi controller files without duplicates or wrapper false positives", async () => {
        const repoRoot = path.resolve(__dirname, "..");
        const cases = [
            ["src/modules/analysis/analysis.controller.js", ["analyzeRepository", "getJobStatus"]],
            ["src/modules/architecture/architecture.controller.js", ["getArchitecture", "getSymbols", "getStaticGraph", "getCycles", "getImpact", "getSnapshotDiff", "getFlows"]],
            ["src/modules/mentor/mentor.controller.js", ["chat", "streamChat", "listConversations"]],
            ["src/modules/repositories/repository.controller.js", ["createRepository", "getRepository", "getRepositoryTree", "getRepositoryStatistics", "getRepositoryFileContent"]]
        ];

        for (const [relPath, expectedNames] of cases) {
            const fullPath = path.join(repoRoot, relPath);
            if (!fs.existsSync(fullPath)) continue;
            const src = fs.readFileSync(fullPath, "utf8");
            const parsed = await parseJs(src);
            const names = parsed.symbols.map((s) => s.name);
            assert.equal(new Set(names).size, names.length, `Duplicate symbols in ${relPath}`);
            assert.ok(!names.includes("asyncHandler"), `Wrapper leaked as symbol in ${relPath}`);
            for (const expected of expectedNames) {
                assert.ok(names.includes(expected), `Expected ${expected} in ${relPath}, got [${names.join(", ")}]`);
            }
        }
    });
});
