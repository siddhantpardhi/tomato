import { OpenAPIRegistry, OpenApiGeneratorV31 } from "@asteasolutions/zod-to-openapi";
import { z } from "zod";
import config from "../config.js";
import { loginBody, registerBody } from "../schemas/auth.schema.js";
import { actorsBody } from "../schemas/eval.schema.js";

const registry = new OpenAPIRegistry();

const bearerAuth = registry.registerComponent("securitySchemes", "bearerAuth", {
    type: "http",
    scheme: "bearer",
    bearerFormat: "JWT",
});

const user = z
    .object({
        id: z.uuid(),
        role: z.enum(["customer", "restaurant", "rider", "admin"]),
        name: z.string(),
        email: z.email(),
    })
    .meta({ id: "User" });

const error = z
    .object({
        error: z.object({
            code: z.string(),
            message: z.string(),
            details: z.record(z.string(), z.string()).nullable(),
        }),
    })
    .meta({ id: "Error" });

const json = (schema) => ({ content: { "application/json": { schema } } });
const requestBody = (schema) => ({ body: { required: true, ...json(schema) } });
const response = (description, schema) => ({ description, ...json(schema) });

registry.registerPath({
    method: "get",
    path: "/health",
    summary: "Check that the app is running",
    responses: { 200: response("The app is running", z.object({ status: z.literal("ok") })) },
});

registry.registerPath({
    method: "post",
    path: "/api/auth/register",
    summary: "Create a customer, rider or restaurant account",
    request: requestBody(registerBody),
    responses: {
        201: response("The new user and their token", z.object({ user, token: z.string() })),
        400: response("A field is missing or invalid", error),
        409: response("The email is already registered", error),
    },
});

registry.registerPath({
    method: "post",
    path: "/api/auth/login",
    summary: "Log in with email and password",
    request: requestBody(loginBody),
    responses: {
        200: response("The user and a new token", z.object({ user, token: z.string() })),
        400: response("A field is missing or invalid", error),
        401: response("Wrong email or password", error),
    },
});

registry.registerPath({
    method: "get",
    path: "/api/auth/me",
    summary: "Get the logged-in user",
    security: [{ [bearerAuth.name]: [] }],
    responses: {
        200: response("The logged-in user", z.object({ user })),
        401: response("The token is missing, invalid or expired", error),
    },
});

if (config.evalHooksEnabled) {
    const actor = z.object({ id: z.uuid(), token: z.string() });

    registry.registerPath({
        method: "post",
        path: "/api/eval/actors",
        summary: "Create test riders, restaurants and customers",
        request: requestBody(actorsBody),
        responses: {
            201: response(
                "The new users and their tokens",
                z.object({
                    riders: z.array(actor.extend({ capacity: z.number().int() })),
                    restaurants: z.array(actor),
                    customers: z.array(actor),
                })
            ),
            400: response("A field is missing or invalid", error),
        },
    });
}

const generator = new OpenApiGeneratorV31(registry.definitions);

export const openApiDocument = generator.generateDocument({
    openapi: "3.1.0",
    info: { title: "Tomato Live", version: "1.0.0" },
});
