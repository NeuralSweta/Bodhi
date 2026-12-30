const REDACT_PATTERNS = [
    /(mongodb(?:\+srv)?:\/\/)([^:@\s]+):([^@\s]+)@/gi,
    /(gh[pousr]_[A-Za-z0-9_]+)/g,
    /(gsk_[A-Za-z0-9_]+)/g,
    /(sk-[A-Za-z0-9_-]{12,})/g,
    /(AIza[A-Za-z0-9_-]{10,})/g,
    /(Bearer\s+)[A-Za-z0-9._-]+/gi
];

const sanitizeMessage = (input) => {
    if (typeof input !== "string") {
        return input;
    }
    let output = input;
    output = output.replace(REDACT_PATTERNS[0], "$1***:***@");
    output = output.replace(REDACT_PATTERNS[1], "***");
    output = output.replace(REDACT_PATTERNS[2], "***");
    output = output.replace(REDACT_PATTERNS[3], "***");
    output = output.replace(REDACT_PATTERNS[4], "***");
    output = output.replace(REDACT_PATTERNS[5], "$1***");
    return output;
};

const formatMeta = (meta) => {
    if (!meta || typeof meta !== "object") {
        return "";
    }
    try {
        return ` ${sanitizeMessage(JSON.stringify(meta))}`;
    } catch {
        return "";
    }
};

const logger = {
    info: (message, meta) => {
        console.log(`[INFO] ${sanitizeMessage(message)}${formatMeta(meta)}`);
    },
    warn: (message, meta) => {
        console.warn(`[WARN] ${sanitizeMessage(message)}${formatMeta(meta)}`);
    },
    error: (message, meta) => {
        console.error(`[ERROR] ${sanitizeMessage(message)}${formatMeta(meta)}`);
    }
};

module.exports = { logger, sanitizeMessage };
