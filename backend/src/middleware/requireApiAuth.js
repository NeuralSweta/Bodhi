const crypto = require("crypto");
const env = require("../config/env");

const sha256 = (value) => crypto.createHash("sha256").update(String(value)).digest();

const extractPresentedToken = (req) => {
    const authHeader = req.headers.authorization;
    if (typeof authHeader === "string" && authHeader.toLowerCase().startsWith("bearer ")) {
        return authHeader.slice(7).trim();
    }
    const apiKeyHeader = req.headers["x-api-key"];
    if (typeof apiKeyHeader === "string" && apiKeyHeader.trim()) {
        return apiKeyHeader.trim();
    }
    return "";
};

const timingSafeMatch = (a, b) => {
    if (!a || !b) return false;
    return crypto.timingSafeEqual(sha256(a), sha256(b));
};

/**
 * Optional single-user / service API key guard.
 * - When BODHI_API_KEY is unset (local dev/tests), allows requests through.
 * - When BODHI_API_KEY is configured, enforces constant-time bearer or X-Api-Key match.
 * Note: For multi-user SaaS deployments, replace with per-user auth + repository ACLs.
 */
const createRequireApiAuth = ({ getExpectedKey = () => env.BODHI_API_KEY } = {}) => {
    return (req, res, next) => {
        const expected = String(getExpectedKey() || "").trim();
        if (!expected) {
            return next();
        }
        const presented = extractPresentedToken(req);
        if (!presented || !timingSafeMatch(presented, expected)) {
            return res.status(401).json({
                success: false,
                error: {
                    code: "UNAUTHORIZED",
                    message: "Valid API credentials are required to access this resource.",
                    requestId: req.requestId || null
                }
            });
        }
        return next();
    };
};

const requireApiAuth = createRequireApiAuth();

module.exports = {
    extractPresentedToken,
    timingSafeMatch,
    createRequireApiAuth,
    requireApiAuth
};
