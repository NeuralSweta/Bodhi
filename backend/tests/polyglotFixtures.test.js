const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const { parseAndExtract, getLanguageCapabilityMatrix } = require("../src/intelligence/parsers/parserRegistry");
const { classifyFile } = require("../src/intelligence/analyzers/fileClassifier");

const FIXTURES = [
    {
        language: "JavaScript",
        filePath: "src/server.js",
        ext: "js",
        code: `import express from "express";\nexport class AppServer { start() { return express(); } }\nexport function boot() { return new AppServer().start(); }`,
        expectedSymbols: ["AppServer", "AppServer.start", "boot"],
        expectedImports: ["express"],
        expectedMethod: "ast"
    },
    {
        language: "TypeScript",
        filePath: "src/types.ts",
        ext: "ts",
        code: `import { Request } from "express";\nexport interface AuthUser { id: string; }\nexport class AuthSvc { verify(req: Request) { return true; } }`,
        expectedSymbols: ["AuthUser", "AuthSvc", "AuthSvc.verify"],
        expectedImports: ["express"],
        expectedMethod: "ast"
    },
    {
        language: "Python",
        filePath: "app/service.py",
        ext: "py",
        code: `from core.base import BaseSvc\nclass UserSvc(BaseSvc):\n    def get_user(self, uid):\n        return uid\ndef run():\n    return UserSvc()`,
        expectedSymbols: ["UserSvc", "UserSvc.get_user", "run"],
        expectedImports: ["core.base"],
        expectedHeritage: "UserSvc->BaseSvc",
        expectedMethod: "ast"
    },
    {
        language: "Java",
        filePath: "src/main/java/UserSvc.java",
        ext: "java",
        code: `import java.util.List;\npublic class UserSvc extends BaseSvc implements Runnable {\n    public void run() {}\n}`,
        expectedSymbols: ["UserSvc", "UserSvc.run"],
        expectedImports: ["java.util.List"],
        expectedHeritage: "UserSvc->BaseSvc",
        expectedMethod: "ast"
    },
    {
        language: "C",
        filePath: "src/math.c",
        ext: "c",
        code: `#include <stdio.h>\nstruct Point { int x; int y; };\nint add(int a, int b) { return a + b; }`,
        expectedSymbols: ["Point", "add"],
        expectedImports: ["stdio.h"],
        expectedMethod: "ast"
    },
    {
        language: "C++",
        filePath: "src/engine.cpp",
        ext: "cpp",
        code: `#include <vector>\nnamespace core {\nclass Engine : public BaseEngine {\npublic:\n    void tick() {}\n};\n}`,
        expectedSymbols: ["core", "Engine", "Engine.tick"],
        expectedImports: ["vector"],
        expectedHeritage: "Engine->BaseEngine",
        expectedMethod: "ast"
    },
    {
        language: "Go",
        filePath: "cmd/main.go",
        ext: "go",
        code: `package main\nimport "fmt"\ntype Server struct { Port int }\nfunc (s *Server) Start() { fmt.Println(s.Port) }\nfunc main() {}`,
        expectedSymbols: ["Server", "Server.Start", "main"],
        expectedImports: ["fmt"],
        expectedMethod: "ast"
    },
    {
        language: "Rust",
        filePath: "src/lib.rs",
        ext: "rs",
        code: `use std::io;\npub struct Worker { id: u32 }\npub trait Job { fn exec(&self); }\nimpl Job for Worker { fn exec(&self) {} }\nfn main() {}`,
        expectedSymbols: ["Worker", "Job", "main"],
        expectedImports: ["std::io"],
        expectedHeritage: "Worker->Job",
        expectedMethod: "ast"
    },
    {
        language: "C#",
        filePath: "src/Runner.cs",
        ext: "cs",
        code: `using System;\nnamespace App {\npublic interface IRunner {}\npublic class Runner : IRunner { public void Go() {} }\n}`,
        expectedSymbols: ["App", "IRunner", "Runner", "Runner.Go"],
        expectedImports: ["System"],
        expectedHeritage: "Runner->IRunner",
        expectedMethod: "ast"
    },
    {
        language: "PHP",
        filePath: "src/Service.php",
        ext: "php",
        code: `<?php\nuse App\\BaseService;\nclass UserService extends BaseService {\n    public function handle() {}\n}`,
        expectedSymbols: ["UserService", "UserService.handle"],
        expectedImports: ["App\\BaseService"],
        expectedHeritage: "UserService->BaseService",
        expectedMethod: "ast"
    },
    {
        language: "Kotlin",
        filePath: "src/Main.kt",
        ext: "kt",
        code: `import kotlin.io.println\ninterface IRun {}\nclass AppRunner : IRun {\n    fun start() {}\n}`,
        expectedSymbols: ["IRun", "AppRunner", "AppRunner.start"],
        expectedImports: ["kotlin.io.println"],
        expectedHeritage: "AppRunner->IRun",
        expectedMethod: "ast"
    },
    {
        language: "Swift",
        filePath: "Sources/App.swift",
        ext: "swift",
        code: `import Foundation\nprotocol Startable {}\nclass AppService: Startable {\n    func launch() {}\n}`,
        expectedSymbols: ["Startable", "AppService", "AppService.launch"],
        expectedImports: ["Foundation"],
        expectedHeritage: "AppService->Startable",
        expectedMethod: "ast"
    },
    {
        language: "Shell",
        filePath: "scripts/deploy.sh",
        ext: "sh",
        code: `#!/usr/bin/env bash\nbuild_app() {\n    echo "building"\n}\nfunction deploy_prod() {\n    build_app\n}`,
        expectedSymbols: ["build_app", "deploy_prod"],
        expectedImports: [],
        expectedMethod: "ast"
    },
    {
        language: "Ruby",
        filePath: "app/user.rb",
        ext: "rb",
        code: `require 'json'\nclass User < BaseRecord\n  def greet\n    "hi"\n  end\nend`,
        expectedSymbols: ["User", "User.greet"],
        expectedImports: ["json"],
        expectedHeritage: "User->BaseRecord",
        expectedMethod: "fallback"
    }
];

describe("Polyglot fixture test suite across all 14 languages", () => {
    it("exposes explicit capability matrix matching fixture-tested support", () => {
        const matrix = getLanguageCapabilityMatrix();
        assert.equal(matrix.length, 14);
        const ruby = matrix.find((m) => m.language === "Ruby");
        assert.equal(ruby.astParsing, false);
        assert.ok(ruby.notes);
    });

    for (const fx of FIXTURES) {
        it(`parses ${fx.language} (${fx.filePath}) via ${fx.expectedMethod}`, async () => {
            const res = await parseAndExtract(fx.code, fx.filePath, fx.ext);
            assert.ok(res, `Expected extraction result for ${fx.language}`);
            assert.equal(res.parseMethod, fx.expectedMethod);

            const names = res.symbols.map((s) => s.name);
            for (const sym of fx.expectedSymbols) {
                assert.ok(names.includes(sym), `${fx.language} missing symbol ${sym}; got [${names.join(", ")}]`);
            }
            for (const s of res.symbols) {
                assert.ok(s.startLine >= 1 && s.endLine >= s.startLine);
            }

            const impSpecs = res.imports.map((i) => i.specifier);
            for (const imp of fx.expectedImports) {
                assert.ok(impSpecs.some((x) => x.includes(imp)), `${fx.language} missing import ${imp}; got [${impSpecs.join(", ")}]`);
            }

            if (fx.expectedHeritage) {
                const edges = res.heritage.map((h) => `${h.className}->${h.baseName}`);
                assert.ok(edges.includes(fx.expectedHeritage), `${fx.language} missing heritage ${fx.expectedHeritage}; got [${edges.join(", ")}]`);
            }
        });
    }

    it("disambiguates .h headers between C and C++ and flags ambiguity transparently", async () => {
        const cppHeader = `#pragma once\n#include <vector>\nnamespace app {\nclass Cache { public: void clear(); };\n}`;
        const classifiedCpp = classifyFile("include/cache.h", { content: cppHeader });
        assert.equal(classifiedCpp.language, "C++");
        assert.equal(classifiedCpp.languageAmbiguous, false);

        const extractedCpp = await parseAndExtract(cppHeader, "include/cache.h", "h");
        assert.equal(extractedCpp.languageName, "C++");
        assert.ok(extractedCpp.symbols.some((s) => s.name === "Cache"));

        const plainHeader = `int compute(int x);`;
        const classifiedPlain = classifyFile("include/math.h", { content: plainHeader, repoHasCpp: false });
        assert.equal(classifiedPlain.language, "C");
        assert.equal(classifiedPlain.languageAmbiguous, true);
    });
});
