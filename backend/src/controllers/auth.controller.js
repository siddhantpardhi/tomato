import bcrypt from "bcryptjs";
import { createUser, findUserByEmail, findUserById } from "../models/user.model.js";
import { EmailAlreadyRegisteredError, UnauthorizedError } from "../utils/errors.js";
import { createToken } from "../utils/token.js";

export const register = async (req, res) => {
    const { password, ...details } = req.body;
    const passwordHash = await bcrypt.hash(password, 10);

    const user = await createUser({ ...details, passwordHash });
    if (!user) throw new EmailAlreadyRegisteredError();

    res.status(201).json({ user, token: createToken(user) });
};

export const login = async (req, res) => {
    const { email, password } = req.body;

    const found = await findUserByEmail(email);
    const passwordMatches = found?.password_hash && (await bcrypt.compare(password, found.password_hash));
    if (!passwordMatches) throw new UnauthorizedError("Invalid Credentials");

    const { password_hash, ...user } = found;
    res.status(200).json({ user, token: createToken(user) });
};

export const getMe = async (req, res) => {
    const user = await findUserById(req.user.id);
    if (!user) throw new UnauthorizedError("This account no longer exists");

    res.status(200).json({ user });
};
