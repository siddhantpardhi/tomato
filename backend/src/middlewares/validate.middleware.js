import { InvalidFieldsError, MissingFieldsError } from "../utils/errors.js";

const valueAt = (input, path) => path.reduce((value, key) => value?.[key], input);

export const validate = (schema, part = "body") => (req, res, next) => {
    const input = req[part] ?? {};
    const result = schema.safeParse(input);

    if (!result.success) {
        const missing = {};
        const invalid = {};

        for (const issue of result.error.issues) {
            const field = issue.path.join(".") || part;
            if (valueAt(input, issue.path) === undefined) missing[field] = "is required";
            else invalid[field] ??= issue.message;
        }

        if (Object.keys(missing).length) throw new MissingFieldsError(missing);
        throw new InvalidFieldsError(invalid);
    }

    req[part] = result.data;
    next();
};
