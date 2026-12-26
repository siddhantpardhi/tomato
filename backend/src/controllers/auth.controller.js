import bcrypt from "bcrypt";
import { createUser, findUserByEmail, findUserById } from "../models/user.model.js";
import { EmailAlreadyRegisteredError, UnauthorizedError } from "../utils/errors.js";
import { createToken } from "../utils/token.js";

export const register = async (req, res) => {
    try {
        const { password, ...details } = req.body;
        const passwordHash = await bcrypt.hash(password, 10);

        const user = await createUser({ ...details, passwordHash });
        if (!user) throw new EmailAlreadyRegisteredError();

        res.status(201).json({ user, token: createToken(user) });
    } catch (error) {
        console.error("[AUTH CONTROLLER - register]", error);
        throw error;
    }
};

export const login = async (req, res) => {
    try {
        const { email, password } = req.body;

        const found = await findUserByEmail(email);
        const passwordMatches = found?.password_hash && (await bcrypt.compare(password, found.password_hash));
        if (!passwordMatches) throw new UnauthorizedError("Invalid credentials");

        const { password_hash, ...user } = found;
        res.status(200).json({ user, token: createToken(user) });
    } catch (error) {
        console.error("[AUTH CONTROLLER - login]", error);
        throw error;
    }
};

export const getMe = async (req, res) => {
    try {
        const user = await findUserById(req.user.id);
        if (!user) throw new UnauthorizedError("This account no longer exists");

        res.status(200).json({ user });
    } catch (error) {
        console.error("[AUTH CONTROLLER - getMe]", error);
        throw error;
    }
};
