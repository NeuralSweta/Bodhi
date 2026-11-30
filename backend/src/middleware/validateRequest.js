const ApiError = require("../utils/ApiError");

/**
 * Validates req.body, req.params, and/or req.query against Zod schemas.
 * Stores normalized values on req.validated to avoid mutating Express 5 getters.
 */
const validateRequest = (schemas) => (req, _res, next) => {
    const details = [];
    req.validated = req.validated || {};

    for (const target of ["params", "query", "body"]) {
        const schema = schemas[target];
        if (!schema) {
            continue;
        }

        const result = schema.safeParse(req[target]);
        if (!result.success) {
            for (const issue of result.error.issues) {
                details.push({
                    location: target,
                    path: issue.path.join("."),
                    message: issue.message
                });
            }
        } else {
            req.validated[target] = result.data;
        }
    }

    if (details.length > 0) {
        return next(new ApiError(400, details[0].message || "Validation failed", "VALIDATION_ERROR", details));
    }

    return next();
};

module.exports = { validateRequest };
