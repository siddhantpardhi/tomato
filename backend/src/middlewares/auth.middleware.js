import { UnauthorizedError } from "../utils/errors.js";
import { readToken } from "../utils/token.js";

export const authenticate = (req, res, next) => {
    const token = req.headers.authorization?.split(" ")[1];
    if (!token) throw new UnauthorizedError("Log in first");

    try {
        req.user = readToken(token);
    } catch {
        throw new UnauthorizedError("Your token is invalid or has expired");
    }

    next();
};
