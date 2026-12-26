import bcrypt from "bcryptjs";
import config from "../config.js";
import { createUser } from "../models/user.model.js";

export const createAdmin = async () => {
    const passwordHash = await bcrypt.hash(config.adminPassword, 10);
    const admin = await createUser({ role: "admin", name: "Admin", email: config.adminEmail, passwordHash });
    if (admin) console.log(`Created the admin account ${admin.email}`);
};
