import { NotFoundError, ServerError } from "../utils/errors.js";

export const notFound = (req, res, next) => {
    next(new NotFoundError(`No route for ${req.method} ${req.path}`));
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
