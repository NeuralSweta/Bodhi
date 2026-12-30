const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const { parseAndExtract, getParserCapability, getSupportedGrammars } = require("../src/intelligence/parsers/parserRegistry");
const { chunkSourceFile } = require("../src/intelligence/chunking/astChunker");
const { detectEntryPoints } = require("../src/intelligence/analyzers/entryPointDetector");
const { buildArchitectureSummary } = require("../src/intelligence/graph/architectureBuilder");

describe("Polyglot parser registry", () => {
    it("reports AST capability for target languages and fallback for Ruby & structured configs", () => {
        const grammars = getSupportedGrammars();
        const languages = new Set(grammars.map((g) => g.language));
        for (const expected of ["JavaScript", "TypeScript", "Python", "Java", "C", "C++", "Go", "Rust", "C#", "PHP", "Kotlin", "Swift", "Shell"]) {
            assert.ok(languages.has(expected), `Expected grammar for ${expected}`);
        }
        assert.equal(getParserCapability("app.py", "py").method, "ast");
        assert.equal(getParserCapability("app/user.rb", "rb").method, "fallback");
        assert.equal(getParserCapability("package.json", "json").method, "fallback");
        assert.equal(getParserCapability("image.png", "png").method, "none");
    });

    it("extracts Python classes, inheritance, methods, functions, and imports via Tree-sitter AST", async () => {
        const pyCode = `
import os
from services.auth import verify_token

class BaseHandler:
    def handle(self):
        pass

class AuthHandler(BaseHandler):
    """Handles authentication requests."""
    def login(self, username):
        return verify_token(username)

def create_app():
    return AuthHandler()
`;
        const res = await parseAndExtract(pyCode, "app/handlers.py", "py");
        assert.ok(res);
        assert.equal(res.parseMethod, "ast");
        assert.deepEqual(res.imports.map((i) => i.specifier), ["os", "services.auth"]);
        const names = res.symbols.map((s) => `${s.type}:${s.name}`);
        assert.ok(names.includes("class:BaseHandler"));
        assert.ok(names.includes("class:AuthHandler"));
        assert.ok(names.includes("method:AuthHandler.login"));
        assert.ok(names.includes("function:create_app"));
        assert.ok(res.heritage.some((h) => h.className === "AuthHandler" && h.baseName === "BaseHandler"));
    });

    it("extracts Go structs, interfaces, functions, methods, and imports via Tree-sitter AST", async () => {
        const goCode = `
package main

import (
    "fmt"
    "net/http"
)

type Server struct {
    Port int
}

func (s *Server) Start() error {
    fmt.Println("starting")
    return nil
}

func main() {
    s := &Server{Port: 8080}
    s.Start()
}
`;
        const res = await parseAndExtract(goCode, "cmd/server/main.go", "go");
        assert.ok(res);
        assert.equal(res.parseMethod, "ast");
        assert.deepEqual(res.imports.map((i) => i.specifier), ["fmt", "net/http"]);
        const names = res.symbols.map((s) => `${s.type}:${s.name}`);
        assert.ok(names.includes("struct:Server"));
        assert.ok(names.includes("method:Server.Start"));
        assert.ok(names.includes("function:main"));
    });

    it("extracts Rust structs, traits, impls, and functions via Tree-sitter AST", async () => {
        const rustCode = `
use std::io;

pub struct Engine {
    pub id: u32,
}

pub trait Runnable {
    fn run(&self);
}

impl Runnable for Engine {
    fn run(&self) {
        println!("running");
    }
}

fn main() {
    let e = Engine { id: 1 };
    e.run();
}
`;
        const res = await parseAndExtract(rustCode, "src/main.rs", "rs");
        assert.ok(res);
        assert.equal(res.parseMethod, "ast");
        assert.ok(res.imports.some((i) => i.specifier.includes("std::io")));
        assert.ok(res.symbols.some((s) => s.type === "struct" && s.name === "Engine"));
        assert.ok(res.symbols.some((s) => s.type === "interface" && s.name === "Runnable"));
        assert.ok(res.symbols.some((s) => s.type === "function" && s.name === "main"));
        assert.ok(res.heritage.some((h) => h.className === "Engine" && h.baseName === "Runnable" && h.kind === "implements"));
    });
});

describe("AST-aware chunker", () => {
    it("preserves AST boundaries, imports header, line ranges, and 128-dim embeddings", async () => {
        const lines = [
            'import express from "express";',
            'import { db } from "./db";',
            "",
            "export function firstHandler(req, res) {",
            ...Array.from({ length: 25 }, (_, i) => `  const step${i} = ${i};`),
            "  return res.json({ ok: true });",
            "}",
            "",
            "export function secondHandler(req, res) {",
            ...Array.from({ length: 25 }, (_, i) => `  const val${i} = ${i};`),
            "  return res.json({ ok: false });",
            "}"
        ];
        const code = lines.join("\n");
        const extracted = await parseAndExtract(code, "src/routes.js", "js");
        const chunks = chunkSourceFile({
            filePath: "src/routes.js",
            language: "JavaScript",
            content: code,
            symbols: extracted.symbols,
            targetChars: 900
        });

        assert.ok(chunks.length >= 2);
        for (const chunk of chunks) {
            assert.ok(chunk.startLine >= 1);
            assert.ok(chunk.endLine >= chunk.startLine);
            assert.ok(chunk.importsHeader.includes("express"));
            assert.equal(chunk.embedding.length, 128);
            assert.ok(chunk.chunkHash.length === 64);
        }
        assert.ok(chunks.some((c) => c.symbolName === "firstHandler"));
        assert.ok(chunks.some((c) => c.symbolName === "secondHandler"));
    });
});

describe("Dynamic entry-point detector & architecture analyzer", () => {
    it("distinguishes package.json main vs scripts.start vs bin and detects polyglot entry points", () => {
        const files = [
            { _id: "1", path: "package.json", name: "package.json", category: "config", language: null, importance: "high" },
            { _id: "2", path: "src/index.js", name: "index.js", category: "source", language: "JavaScript", importance: "medium" },
            { _id: "3", path: "server.js", name: "server.js", category: "source", language: "JavaScript", importance: "high" },
            { _id: "4", path: "bin/cli.js", name: "cli.js", category: "source", language: "JavaScript", importance: "medium" },
            { _id: "5", path: "cmd/main.go", name: "main.go", category: "source", language: "Go", importance: "medium" },
            { _id: "6", path: "src/modules/auth/auth.service.js", name: "auth.service.js", category: "source", language: "JavaScript", importance: "medium" },
            { _id: "7", path: "routes/legacyRoutes.js", name: "legacyRoutes.js", category: "source", language: "JavaScript", importance: "low" }
        ];

        const contents = new Map([
            ["package.json", JSON.stringify({
                main: "src/index.js",
                bin: { bodhi: "bin/cli.js" },
                scripts: { start: "node server.js" }
            })],
            ["server.js", "const app = express(); app.listen(5000);"],
            ["cmd/main.go", "package main\nfunc main() {}"]
        ]);

        const symbols = new Map([
            ["cmd/main.go", [{ name: "main", type: "function", startLine: 2 }]]
        ]);

        const entryPoints = detectEntryPoints({
            files,
            fileContentsByPath: contents,
            symbolsByFilePath: symbols
        });

        assert.ok(entryPoints.some((e) => e.path === "src/index.js" && e.kind === "package_entry"));
        assert.ok(entryPoints.some((e) => e.path === "server.js" && e.kind === "runtime_startup"));
        assert.ok(entryPoints.some((e) => e.path === "bin/cli.js" && e.kind === "cli_entry"));
        assert.ok(entryPoints.some((e) => e.path === "cmd/main.go" && e.kind === "cli_entry"));

        const arch = buildArchitectureSummary({
            files,
            symbols: [],
            relationships: [],
            detectedEntryPoints: entryPoints
        });

        assert.equal(arch.architectureSummary.hasModularStructure, true);
        assert.ok(arch.architectureSummary.layers.some((l) => l.layer === "services" || l.layer === "auth"));
        assert.ok(arch.architectureSummary.legacyCandidateFiles.some((f) => f.path === "routes/legacyRoutes.js"));
    });
});
