const ALLOWED_LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);
const FORBIDDEN_DB_NAMES = new Set(["admin", "local", "config", "bodhi", "prod", "production"]);

const validateDisposableTestUri = (rawUri) => {
    if (!rawUri || typeof rawUri !== "string" || !rawUri.trim()) {
        throw new Error("BODHI_TEST_MONGODB_URI is required");
    }

    let parsed;
    try {
        parsed = new URL(rawUri.trim());
    } catch {
        throw new Error("BODHI_TEST_MONGODB_URI must be a valid MongoDB URI");
    }

    if (parsed.protocol !== "mongodb:") {
        throw new Error("BODHI_TEST_MONGODB_URI must use mongodb:// protocol (not mongodb+srv://)");
    }

    const host = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
    if (!ALLOWED_LOCAL_HOSTS.has(host)) {
        throw new Error(`Refusing non-local MongoDB host "${host}" for disposable tests`);
    }

    const dbName = parsed.pathname.replace(/^\/+/, "").split("/")[0];
    if (!dbName) {
        throw new Error("BODHI_TEST_MONGODB_URI must specify an explicit disposable database name");
    }
    if (FORBIDDEN_DB_NAMES.has(dbName.toLowerCase()) || !/(test|disposable)/i.test(dbName)) {
        throw new Error(`Refusing non-disposable database name "${dbName}"`);
    }

    return {
        uri: rawUri.trim(),
        dbName
    };
};

/**
 * Derives an isolated disposable database URI for a specific test suite while
 * preserving all local/disposable MongoDB safety guards.
 */
const resolveIsolatedDisposableUri = (rawUri, suiteSlug) => {
    const base = validateDisposableTestUri(rawUri);
    const safeSlug = String(suiteSlug || "suite")
        .toLowerCase()
        .replace(/[^a-z0-9_]+/g, "_")
        .replace(/^_+|_+$/g, "")
        .slice(0, 24);

    const maxBaseLen = 63 - (safeSlug.length + 1);
    const isolatedDbName = `${base.dbName.slice(0, Math.max(1, maxBaseLen))}_${safeSlug}`;

    const parsed = new URL(base.uri);
    parsed.pathname = `/${isolatedDbName}`;
    return validateDisposableTestUri(parsed.toString());
};

module.exports = {
    validateDisposableTestUri,
    resolveIsolatedDisposableUri
};
