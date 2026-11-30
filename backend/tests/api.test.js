process.env.NODE_ENV = "test";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");

const app = require("../src/app");
const { parseGitHubRepoUrl } = require("../src/utils/githubUrl");
const { sanitizeMessage } = require("../src/utils/logger");

describe("URL validation and secret redaction", () => {
    it("parses valid GitHub URLs and strips .git suffix", () => {
        assert.deepEqual(parseGitHubRepoUrl("https://github.com/facebook/react.git"), {
            owner: "facebook",
            repo: "react",
            normalizedUrl: "https://github.com/facebook/react"
        });
    });

    it("rejects non-GitHub or malformed repository URLs", () => {
        assert.throws(() => parseGitHubRepoUrl(""), /required/);
        assert.throws(() => parseGitHubRepoUrl("http://github.com/facebook/react"), /valid GitHub URL/);
        assert.throws(() => parseGitHubRepoUrl("https://gitlab.com/org/repo"), /valid GitHub URL/);
        assert.throws(() => parseGitHubRepoUrl("https://github.com/facebook"), /Invalid GitHub repository URL/);
    });

    it("redacts MongoDB passwords and GitHub tokens from logs", () => {
        const sanitized = sanitizeMessage(
            "Failed connecting mongodb+srv://admin:supersecret@cluster.mongodb.net/bodhi with token ghp_secret123456"
        );
        assert.equal(sanitized.includes("supersecret"), false);
        assert.equal(sanitized.includes("ghp_secret123456"), false);
        assert.ok(sanitized.includes("mongodb+srv://***:***@"));
    });
});

describe("Express API routes (without live MongoDB Atlas connection)", () => {
    it("GET /api/v1/health responds with API status and database state", async () => {
        const res = await request(app).get("/api/v1/health");
        assert.equal(res.status, 200);
        assert.equal(res.body.success, true);
        assert.equal(res.body.data.status, "ok");
        assert.equal(res.body.data.apiVersion, "v1");
        assert.ok(["not_configured", "disconnected", "connected", "connecting"].includes(res.body.data.database));
    });

    it("POST /api/repository/analyze preserves legacy validation behavior", async () => {
        const missingRes = await request(app).post("/api/repository/analyze").send({});
        assert.equal(missingRes.status, 400);
        assert.equal(missingRes.body.success, false);
        assert.equal(missingRes.body.message, "GitHub repository URL is required");

        const badHostRes = await request(app)
            .post("/api/repository/analyze")
            .send({ repoUrl: "https://gitlab.com/foo/bar" });
        assert.equal(badHostRes.status, 400);
        assert.equal(badHostRes.body.success, false);
        assert.equal(badHostRes.body.message, "Please provide a valid GitHub URL");
    });

    it("returns 503 DATABASE_UNAVAILABLE for DB-backed v1 endpoints when MongoDB is not connected", async () => {
        const res = await request(app)
            .post("/api/v1/repositories")
            .send({ repoUrl: "https://github.com/facebook/react" });
        assert.equal(res.status, 503);
        assert.equal(res.body.success, false);
        assert.equal(res.body.error.code, "DATABASE_UNAVAILABLE");
    });

    it("returns 503 DATABASE_UNAVAILABLE for symbols and mentor endpoints when MongoDB is disconnected", async () => {
        const res = await request(app).get("/api/v1/repositories/64f1a2b3c4d5e6f7a8b9c0d1/symbols");
        assert.equal(res.status, 503);
        assert.equal(res.body.success, false);
        assert.equal(res.body.error.code, "DATABASE_UNAVAILABLE");

        const convRes = await request(app).get("/api/v1/repositories/64f1a2b3c4d5e6f7a8b9c0d1/mentor/conversations");
        assert.equal(convRes.status, 503);
        assert.equal(convRes.body.success, false);
        assert.equal(convRes.body.error.code, "DATABASE_UNAVAILABLE");
    });

    it("returns 404 ROUTE_NOT_FOUND for unknown routes without stack trace", async () => {
        const res = await request(app).get("/api/v1/unknown-endpoint");
        assert.equal(res.status, 404);
        assert.equal(res.body.success, false);
        assert.equal(res.body.error.code, "ROUTE_NOT_FOUND");
        assert.equal(res.body.stack, undefined);
    });
});
