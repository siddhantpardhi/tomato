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

class MissingFieldsError extends TomatoError {
    constructor(fields) {
        super(400, "MISSING_FIELDS", `Missing fields: ${Object.keys(fields).join(", ")}`, fields);
    }
}

class InvalidFieldsError extends TomatoError {
    constructor(fields) {
        super(400, "INVALID_FIELDS", `Invalid fields: ${Object.keys(fields).join(", ")}`, fields);
    }
}

class UnauthorizedError extends TomatoError {
    constructor(message) {
        super(401, "UNAUTHORIZED", message);
    }
}

class InvalidPermissionsError extends TomatoError {
    constructor(message) {
        super(403, "INVALID_PERMISSIONS", message);
    }
}

class EmailAlreadyRegisteredError extends TomatoError {
    constructor() {
        super(409, "EMAIL_ALREADY_REGISTERED", "This email is already registered");
    }
}

class IdempotencyKeyReusedError extends TomatoError {
    constructor() {
        super(422, "IDEMPOTENCY_KEY_REUSED", "This Idempotency-Key was already used for a different order");
    }
}

class InvalidStatusChangeError extends TomatoError {
    constructor(from, to) {
        super(409, "INVALID_STATUS_CHANGE", `An order can't go from ${from} to ${to}`);
    }
}

class OfferNotAvailableError extends TomatoError {
    constructor() {
        super(409, "OFFER_NOT_AVAILABLE", "This offer is no longer open");
    }
}

class InvalidRequestError extends TomatoError {
    constructor(statusCode, message) {
        super(statusCode, "INVALID_REQUEST", message);
    }
}

class TooManyRequestsError extends TomatoError {
    constructor(secondsLeft) {
        super(429, "TOO_MANY_REQUESTS", `Too many requests, try again in ${secondsLeft} seconds`);
    }
}

class PaymentAlreadyProcessedError extends TomatoError {
    constructor() {
        super(
            409,
            "PAYMENT_ALREADY_PROCESSED",
            "This event was already processed, or the order isn't waiting for a payment"
        );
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

export {
    NotFoundError,
    MissingFieldsError,
    InvalidFieldsError,
    UnauthorizedError,
    InvalidPermissionsError,
    EmailAlreadyRegisteredError,
    IdempotencyKeyReusedError,
    InvalidStatusChangeError,
    InvalidRequestError,
    TooManyRequestsError,
    OfferNotAvailableError,
    PaymentAlreadyProcessedError,
    ServerError,
};
