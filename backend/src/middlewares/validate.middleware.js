import { InvalidFieldsError, MissingFieldsError } from "../utils/errors.js";

const valueAt = (body, path) => path.reduce((value, key) => value?.[key], body);

export const validate = (schema) => (req, res, next) => {
    const body = req.body ?? {};
    const result = schema.safeParse(body);

    if (!result.success) {
        const missing = {};
        const invalid = {};

        for (const issue of result.error.issues) {
            const field = issue.path.join(".") || "body";
            if (valueAt(body, issue.path) === undefined) missing[field] = "is required";
            else invalid[field] ??= issue.message;
        }

        if (Object.keys(missing).length) throw new MissingFieldsError(missing);
        throw new InvalidFieldsError(invalid);
    }

    req.body = result.data;
    next();
};
