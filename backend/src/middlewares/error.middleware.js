import { InvalidRequestError, NotFoundError, ServerError } from "../utils/errors.js";

const BODY_PROBLEMS = {
    "entity.parse.failed": "The body must be valid JSON",
    "entity.too.large": "The body must be at most 100 KB",
};

export const notFound = (req, res, next) => {
    next(new NotFoundError(`No route for ${req.method} ${req.path}`));
};

export const refuseBrokenRequests = (err, req, res, next) => {
    const isBroken = !err?.isTomatoError && err?.status >= 400 && err.status < 500;

    next(isBroken ? new InvalidRequestError(err.status, BODY_PROBLEMS[err.type] ?? err.message) : err);
};

export const errorHandler = (err, req, res, next) => {
    if (res.headersSent) return next(err);

    const error = err?.isTomatoError ? err : new ServerError(err);
    const line = `${req.method} ${req.path} ${error.statusCode} ${error.code}: ${error.message}`;

    if (error.isTomatoError) console.warn(line, error.details ?? "");
    else console.error(line, error.cause);

    res.status(error.statusCode).json({
        error: { code: error.code, message: error.message, details: error.details },
    });
};
