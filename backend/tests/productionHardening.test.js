const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const request = require("supertest");

const app = require("../src/app");
const env = require("../src/config/env");
const {
    createRequireApiAuth,
    timingSafeMatch
} = require("../src/middleware/requireApiAuth");

describe("Production Hardening: Security Headers, Auth & Rate Limit Config", () => {
    it("sets standard security headers and hides x-powered-by", async () => {
        const res = await request(app).get("/api/v1/health");
        assert.equal(res.status, 200);
        assert.equal(res.headers["x-powered-by"], undefined);
        assert.equal(res.headers["x-content-type-options"], "nosniff");
        assert.equal(res.headers["x-frame-options"], "DENY");
        assert.equal(res.headers["referrer-policy"], "strict-origin-when-cross-origin");
        assert.ok(res.headers["permissions-policy"]);
        assert.ok(res.headers["x-request-id"]);
    });

    it("enforces constant-time API key authentication when configured and allows when unset", async () => {
        assert.equal(timingSafeMatch("secret-key", "secret-key"), true);
        assert.equal(timingSafeMatch("secret-key", "wrong-key"), false);
        assert.equal(timingSafeMatch("", "secret-key"), false);

        const openApp = express();
        openApp.use("/protected", createRequireApiAuth({ getExpectedKey: () => "" }), (_req, res) => res.json({ ok: true }));
        const openRes = await request(openApp).get("/protected");
        assert.equal(openRes.status, 200);

        const lockedApp = express();
        lockedApp.use("/protected", createRequireApiAuth({ getExpectedKey: () => "unit-test-api-key" }), (_req, res) => res.json({ ok: true }));

        const missing = await request(lockedApp).get("/protected");
        assert.equal(missing.status, 401);
        assert.equal(missing.body.error.code, "UNAUTHORIZED");

        const wrong = await request(lockedApp).get("/protected").set("Authorization", "Bearer wrong");
        assert.equal(wrong.status, 401);

        const bearerOk = await request(lockedApp).get("/protected").set("Authorization", "Bearer unit-test-api-key");
        assert.equal(bearerOk.status, 200);

        const headerOk = await request(lockedApp).get("/protected").set("X-Api-Key", "unit-test-api-key");
        assert.equal(headerOk.status, 200);
    });

    it("exposes bounded AI_RATE_LIMIT_PER_MIN configuration", () => {
        assert.ok(Number.isInteger(env.AI_RATE_LIMIT_PER_MIN));
        assert.ok(env.AI_RATE_LIMIT_PER_MIN >= 1 && env.AI_RATE_LIMIT_PER_MIN <= 300);
    });
});
