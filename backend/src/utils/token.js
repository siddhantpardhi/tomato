import jwt from "jsonwebtoken";
import config from "../config.js";

export const createToken = ({ id, role }) => jwt.sign({ id, role }, config.jwtSecret, { expiresIn: "1d" });

export const readToken = (token) => jwt.verify(token, config.jwtSecret);
