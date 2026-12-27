import { InvalidPermissionsError, UnauthorizedError } from "../utils/errors.js";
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

export const requireRole = (role) => (req, res, next) => {
    if (req.user.role !== role) throw new InvalidPermissionsError(`Only a ${role} can do this`);
    next();
};

export const requireOwnId = (req, res, next) => {
    if (req.params.id !== req.user.id) throw new InvalidPermissionsError("You can only do this for yourself");
    next();
};
