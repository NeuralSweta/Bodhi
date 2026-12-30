const path = require("path");

const resolveScriptTarget = (baseDir, commandStr, fileByPath) => {
    const tokens = String(commandStr || "").split(/\s+/);
    for (const token of tokens) {
        const cleaned = token.replace(/^['"]|['"]$/g, "");
        if (/\.(js|mjs|cjs|ts|tsx|py|go|rs|sh)$/i.test(cleaned)) {
            const candidate = path.posix.normalize(path.posix.join(baseDir === "." ? "" : baseDir, cleaned));
            if (fileByPath.has(candidate)) {
                return candidate;
            }
        }
    }
    return null;
};

/**
 * Dynamically detects repository entry points from package manifests, language conventions,
 * container configs, CI/CD workflows, and inspected source contents — always attaching evidence.
 */
const detectEntryPoints = ({ files = [], fileContentsByPath = new Map(), symbolsByFilePath = new Map() }) => {
    const fileByPath = new Map(files.map((f) => [f.path, f]));
    const detected = [];
    const seen = new Set();

    const inferRole = (filePath, kind) => {
        const lower = filePath.toLowerCase();
        if (kind === "test_entry" || /(^|\/)(test|tests|__tests__|spec)\//.test(lower)) return "test";
        if (kind === "build_entry" || kind === "ci_workflow" || kind === "container_entry") return "build";
        if (/(^|\/)(examples?|samples?|fixtures?)\//.test(lower)) return "example";
        if (/(^|\/)(routes|controllers|services)\//.test(lower) && !lower.includes("src/")) return "legacy";
        if (kind === "web_server" || kind === "runtime_startup" || kind === "package_entry") return "main_runtime";
        return "auxiliary";
    };

    const addEntry = ({ filePath, kind, language = null, evidence, detectionReason = "", confidence = 0.9, line = null }) => {
        if (!filePath || !fileByPath.has(filePath)) return;
        const key = `${kind}:${filePath}`;
        if (seen.has(key)) return;
        seen.add(key);

        const file = fileByPath.get(filePath);
        detected.push({
            path: filePath,
            name: file.name,
            kind,
            role: inferRole(filePath, kind),
            language: language || file.language || null,
            evidence,
            detectionReason: detectionReason || evidence,
            confidence,
            line
        });
    };

    // 1. Inspect package.json manifests (distinguish main vs scripts.start vs bin vs build vs test)
    for (const file of files) {
        if (file.name.toLowerCase() === "package.json" && fileContentsByPath.has(file.path)) {
            const dir = path.posix.dirname(file.path);
            try {
                const pkg = JSON.parse(fileContentsByPath.get(file.path));

                if (typeof pkg.main === "string" && pkg.main.trim()) {
                    const resolved = resolveScriptTarget(dir, pkg.main.trim(), fileByPath) ||
                        path.posix.normalize(path.posix.join(dir === "." ? "" : dir, pkg.main.trim()));
                    addEntry({
                        filePath: resolved,
                        kind: "package_entry",
                        evidence: `${file.path} "main": "${pkg.main}"`,
                        confidence: 0.95
                    });
                }

                if (typeof pkg.bin === "string") {
                    const resolved = path.posix.normalize(path.posix.join(dir === "." ? "" : dir, pkg.bin));
                    addEntry({
                        filePath: resolved,
                        kind: "cli_entry",
                        evidence: `${file.path} "bin": "${pkg.bin}"`,
                        confidence: 0.95
                    });
                } else if (pkg.bin && typeof pkg.bin === "object") {
                    for (const [cmd, binPath] of Object.entries(pkg.bin)) {
                        const resolved = path.posix.normalize(path.posix.join(dir === "." ? "" : dir, String(binPath)));
                        addEntry({
                            filePath: resolved,
                            kind: "cli_entry",
                            evidence: `${file.path} "bin.${cmd}": "${binPath}"`,
                            confidence: 0.95
                        });
                    }
                }

                const scripts = pkg.scripts || {};
                for (const [scriptName, cmd] of Object.entries(scripts)) {
                    const target = resolveScriptTarget(dir, cmd, fileByPath);
                    if (!target) continue;

                    let kind = "runtime_startup";
                    if (/test|spec|jest|vitest/i.test(scriptName)) kind = "test_entry";
                    else if (/build|compile|bundle/i.test(scriptName)) kind = "build_entry";
                    else if (/cli/i.test(scriptName)) kind = "cli_entry";

                    addEntry({
                        filePath: target,
                        kind,
                        evidence: `${file.path} script "${scriptName}": "${cmd}"`,
                        confidence: 0.95
                    });
                }
            } catch {
                // Ignore invalid JSON
            }
        }
    }

    // 2. Language-specific AST / content evidence
    for (const file of files) {
        if (file.category === "test" || file.category === "generated") continue;
        const content = fileContentsByPath.get(file.path) || "";
        const symbols = symbolsByFilePath.get(file.path) || [];
        const lowerName = file.name.toLowerCase();

        // JS/TS server or frontend mount entry
        if (file.language === "JavaScript" || file.language === "TypeScript") {
            if (/app\.listen\s*\(|createServer\s*\(/.test(content)) {
                addEntry({
                    filePath: file.path,
                    kind: "web_server",
                    evidence: "Calls app.listen() or createServer()",
                    confidence: 0.92
                });
            } else if (/createRoot\s*\(|ReactDOM\.render\s*\(/.test(content)) {
                addEntry({
                    filePath: file.path,
                    kind: "runtime_startup",
                    evidence: "Mounts React root with createRoot()/render()",
                    confidence: 0.92
                });
            }
        }

        // Python entry points
        if (file.language === "Python") {
            if (lowerName === "__main__.py" || lowerName === "manage.py" || lowerName === "wsgi.py" || lowerName === "asgi.py") {
                addEntry({
                    filePath: file.path,
                    kind: lowerName === "wsgi.py" || lowerName === "asgi.py" ? "web_server" : "runtime_startup",
                    evidence: `Python entry-point convention (${file.name})`,
                    confidence: 0.9
                });
            } else if (/if\s+__name__\s*==\s*["']__main__["']\s*:/.test(content)) {
                addEntry({
                    filePath: file.path,
                    kind: "runtime_startup",
                    evidence: 'Contains `if __name__ == "__main__":` guard',
                    confidence: 0.95
                });
            }
        }

        // Go main package + func main
        if (file.language === "Go") {
            const hasMainFn = symbols.some((s) => s.name === "main" && s.type === "function");
            if (hasMainFn && /\bpackage\s+main\b/.test(content)) {
                addEntry({
                    filePath: file.path,
                    kind: lowerName === "main.go" || file.path.includes("/cmd/") ? "cli_entry" : "runtime_startup",
                    evidence: "Declares `package main` with `func main()`",
                    confidence: 0.96
                });
            }
        }

        // Rust fn main
        if (file.language === "Rust") {
            const mainSym = symbols.find((s) => s.name === "main" && s.type === "function");
            if (mainSym) {
                addEntry({
                    filePath: file.path,
                    kind: "runtime_startup",
                    evidence: `Defines \`fn main()\` at line ${mainSym.startLine}`,
                    confidence: 0.95,
                    line: mainSym.startLine
                });
            }
        }

        // Java main method or SpringBootApplication
        if (file.language === "Java") {
            const mainSym = symbols.find((s) => s.name === "main" || s.name.endsWith(".main"));
            if (mainSym || /public\s+static\s+void\s+main\s*\(/.test(content)) {
                addEntry({
                    filePath: file.path,
                    kind: /@SpringBootApplication/.test(content) ? "web_server" : "runtime_startup",
                    evidence: /@SpringBootApplication/.test(content)
                        ? "Annotated with @SpringBootApplication and main()"
                        : "Defines `public static void main(...)`",
                    confidence: 0.95,
                    line: mainSym?.startLine || null
                });
            }
        }

        // C / C++ main function
        if (file.language === "C" || file.language === "C++") {
            const mainSym = symbols.find((s) => s.name === "main");
            if (mainSym) {
                addEntry({
                    filePath: file.path,
                    kind: "runtime_startup",
                    evidence: `Defines \`main()\` at line ${mainSym.startLine}`,
                    confidence: 0.95,
                    line: mainSym.startLine
                });
            }
        }

        // Dockerfiles & CI/CD
        if (lowerName === "dockerfile" || lowerName.startsWith("dockerfile.")) {
            addEntry({
                filePath: file.path,
                kind: "container_entry",
                evidence: "Container image build/startup specification",
                confidence: 0.88
            });
        }
        if (file.path.startsWith(".github/workflows/") && (lowerName.endsWith(".yml") || lowerName.endsWith(".yaml"))) {
            addEntry({
                filePath: file.path,
                kind: "ci_workflow",
                evidence: "GitHub Actions CI/CD workflow definition",
                confidence: 0.9
            });
        }
    }

    // 3. Fallback filename conventions only if no stronger runtime evidence matched that file
    const FALLBACK_ENTRY_NAMES = new Set([
        "server.js", "app.js", "index.js", "main.js", "main.jsx",
        "main.ts", "main.tsx", "App.jsx", "App.tsx", "index.ts", "index.tsx",
        "main.py", "app.py", "main.go", "main.rs"
    ]);
    for (const file of files) {
        if (file.category === "test" || file.category === "generated") continue;
        if (FALLBACK_ENTRY_NAMES.has(file.name)) {
            addEntry({
                filePath: file.path,
                kind: "runtime_startup",
                evidence: `Conventional entry-point filename (${file.name})`,
                confidence: 0.65
            });
        }
    }

    detected.sort((a, b) => b.confidence - a.confidence || a.path.split("/").length - b.path.split("/").length);
    return detected.slice(0, 30);
};

module.exports = {
    detectEntryPoints
};
