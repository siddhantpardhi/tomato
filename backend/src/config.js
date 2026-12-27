import dotenv from "dotenv";
import { z } from "zod";

const envFile = process.env.NODE_ENV === "test" ? "../.env.test" : "../.env";

dotenv.config({ path: new URL(envFile, import.meta.url), quiet: true });

const env = Object.fromEntries(
    Object.entries(process.env).filter(([, value]) => value !== "")
);

const settingsSchema = z.object({
    PORT: z.coerce
        .number({ error: "must be a number" })
        .int("must be a whole number")
        .min(1, "must be between 1 and 65535")
        .max(65535, "must be between 1 and 65535")
        .default(3000),
    DATABASE_URL: z.string({ error: "is missing" }),
    REDIS_URL: z.string({ error: "is missing" }),
    JWT_SECRET: z.string({ error: "is missing" }).min(32, "must be at least 32 characters"),
    ADMIN_EMAIL: z
        .email({
            error: (issue) => (issue.input === undefined ? "is missing" : "must be a valid email address"),
        })
        .toLowerCase(),
    ADMIN_PASSWORD: z.string({ error: "is missing" }).min(8, "must be at least 8 characters"),
    PAYMENT_WEBHOOK_SECRET: z.string({ error: "is missing" }),
    GEMINI_API_KEY: z.string().optional(),
    EVAL_HOOKS_ENABLED: z
        .enum(["true", "false"], { error: 'must be "true" or "false"' })
        .default("false")
        .transform((value) => value === "true"),
});

const result = settingsSchema.safeParse(env);

if (!result.success) {
    console.error("The app can't start. Fix these settings:");
    for (const issue of result.error.issues) {
        console.error(`  ${issue.path[0]} ${issue.message}`);
    }
    process.exit(1);
}

const settings = result.data;

const config = {
    port: settings.PORT,
    databaseUrl: settings.DATABASE_URL,
    redisUrl: settings.REDIS_URL,
    jwtSecret: settings.JWT_SECRET,
    adminEmail: settings.ADMIN_EMAIL,
    adminPassword: settings.ADMIN_PASSWORD,
    paymentWebhookSecret: settings.PAYMENT_WEBHOOK_SECRET,
    geminiApiKey: settings.GEMINI_API_KEY,
    evalHooksEnabled: settings.EVAL_HOOKS_ENABLED,
};

export default config;
