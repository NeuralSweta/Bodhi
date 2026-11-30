const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { withParsedTree, isSupportedExtension } = require("../src/intelligence/parsers/treeSitterParser");
const { extractFromTree } = require("../src/intelligence/extractors/jsExtractor");
const { resolveImportSpecifier, buildArchitectureSummary } = require("../src/intelligence/graph/architectureBuilder");
const { classifyFile } = require("../src/intelligence/analyzers/fileClassifier");

describe("Tree-sitter intelligence layer", () => {
    it("recognizes supported JS/TS extensions", () => {
        assert.equal(isSupportedExtension("js"), true);
        assert.equal(isSupportedExtension(".jsx"), true);
        assert.equal(isSupportedExtension("ts"), true);
        assert.equal(isSupportedExtension("tsx"), true);
        assert.equal(isSupportedExtension("md"), false);
    });

    it("extracts ESM imports, CJS requires, functions, classes, methods, and exports", async () => {
        const sampleCode = `
import express from "express";
import { helper } from "./utils/helper";
const fs = require("node:fs");

export class BaseService {
    run(input) {
        return input;
    }
}

export class RepoService extends BaseService {
    async analyze(repoUrl) {
        return helper(repoUrl);
    }
}

export function createApp(port) {
    return express();
}

const arrowHandler = async (req, res) => {
    return res.json({ ok: true });
};

export { arrowHandler };
`;

        const extracted = await withParsedTree(sampleCode, "js", (tree, info) =>
            extractFromTree(tree, info.languageName)
        );

        assert.ok(extracted);

        const importSpecifiers = extracted.imports.map((i) => i.specifier);
        assert.deepEqual(importSpecifiers, ["express", "./utils/helper", "node:fs"]);

        const symbolNames = extracted.symbols.map((s) => `${s.type}:${s.name}:${s.exported}`);
        assert.ok(symbolNames.includes("class:BaseService:true"));
        assert.ok(symbolNames.includes("method:BaseService.run:true"));
        assert.ok(symbolNames.includes("class:RepoService:true"));
        assert.ok(symbolNames.includes("method:RepoService.analyze:true"));
        assert.ok(symbolNames.includes("function:createApp:true"));
        assert.ok(symbolNames.includes("function:arrowHandler:true"));

        assert.deepEqual(extracted.heritage.map((h) => `${h.className}->${h.baseName}`), [
            "RepoService->BaseService"
        ]);
    });

    it("extracts TypeScript interfaces, type aliases, and JSX components", async () => {
        const tsxCode = `
import React from "react";
export interface RepoCardProps {
    name: string;
}
export type Status = "pending" | "completed";
export function RepoCard({ name }: RepoCardProps) {
    return <div>{name}</div>;
}
`;
        const extracted = await withParsedTree(tsxCode, "tsx", (tree, info) =>
            extractFromTree(tree, info.languageName)
        );

        const names = extracted.symbols.map((s) => `${s.type}:${s.name}`);
        assert.ok(names.includes("interface:RepoCardProps"));
        assert.ok(names.includes("type_alias:Status"));
        assert.ok(names.includes("function:RepoCard"));
        assert.equal(extracted.imports[0].specifier, "react");
    });

    it("resolves relative imports against actual repo files without inventing edges", () => {
        const fileA = { _id: "1", path: "src/app.js", name: "app.js", language: "JavaScript", category: "source", importance: "high", parseStatus: "parsed" };
        const fileB = { _id: "2", path: "src/utils/helper.js", name: "helper.js", language: "JavaScript", category: "source", importance: "none", parseStatus: "parsed" };
        const fileMap = new Map([
            [fileA.path, fileA],
            [fileB.path, fileB]
        ]);

        const resolvedInternal = resolveImportSpecifier("src/app.js", "./utils/helper", fileMap);
        assert.equal(resolvedInternal.isExternal, false);
        assert.equal(resolvedInternal.targetFile.path, "src/utils/helper.js");

        const resolvedMissing = resolveImportSpecifier("src/app.js", "./does-not-exist", fileMap);
        assert.equal(resolvedMissing.isExternal, false);
        assert.equal(resolvedMissing.targetFile, null);

        const resolvedExternal = resolveImportSpecifier("src/app.js", "express", fileMap);
        assert.equal(resolvedExternal.isExternal, true);
        assert.equal(resolvedExternal.targetFile, null);

        const summary = buildArchitectureSummary({
            files: [fileA, fileB],
            symbols: [{ name: "start" }],
            relationships: [
                {
                    sourceFilePath: "src/app.js",
                    targetFilePath: "src/utils/helper.js",
                    targetFileId: "2",
                    isExternal: false
                }
            ]
        });

        assert.equal(summary.entryPoints.length, 1);
        assert.equal(summary.entryPoints[0].path, "src/app.js");
        assert.equal(summary.folderRelationships.length, 1);
        assert.deepEqual(summary.folderRelationships[0], {
            sourceFolder: "src",
            targetFolder: "src/utils",
            count: 1
        });
    });

    it("classifies files into accurate categories", () => {
        assert.deepEqual(classifyFile("backend/server.js"), {
            name: "server.js",
            extension: "js",
            language: "JavaScript",
            category: "source"
        });
        assert.equal(classifyFile("backend/package.json").category, "config");
        assert.equal(classifyFile("README.md").category, "documentation");
        assert.equal(classifyFile("backend/tests/app.test.js").category, "test");
        assert.equal(classifyFile("assets/logo.png").category, "asset");
    });
});
