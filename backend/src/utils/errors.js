class TomatoError extends Error {
    constructor(statusCode, code, message, details = null) {
        super(message);
        this.name = this.constructor.name;
        this.isTomatoError = true;
        this.statusCode = statusCode;
        this.code = code;
        this.details = details;
    }
}

class NotFoundError extends TomatoError {
    constructor(message) {
        super(404, "NOT_FOUND", message);
    }
}

class ServerError extends Error {
    constructor(cause) {
        super("Something went wrong on our side", { cause });
        this.name = "ServerError";
        this.statusCode = 500;
        this.code = "INTERNAL_ERROR";
        this.details = null;
    }
}

export { NotFoundError, ServerError };
