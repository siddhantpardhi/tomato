import { OpenAPIRegistry, OpenApiGeneratorV31 } from "@asteasolutions/zod-to-openapi";
import { z } from "zod";

const registry = new OpenAPIRegistry();

registry.registerPath({
    method: "get",
    path: "/health",
    summary: "Check that the app is running",
    responses: {
        200: {
            description: "The app is running",
            content: { "application/json": { schema: z.object({ status: z.literal("ok") }) } },
        },
    },
});

const generator = new OpenApiGeneratorV31(registry.definitions);

export const openApiDocument = generator.generateDocument({
    openapi: "3.1.0",
    info: { title: "Tomato Live", version: "1.0.0" },
});
