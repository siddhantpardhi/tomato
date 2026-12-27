import { OpenAPIRegistry, OpenApiGeneratorV31 } from "@asteasolutions/zod-to-openapi";
import { z } from "zod";
import config from "../config.js";
import { loginBody, registerBody } from "../schemas/auth.schema.js";
import { actorsBody } from "../schemas/eval.schema.js";
import { orderBody, orderHeaders, orderParams, statusBody } from "../schemas/order.schema.js";
import { paymentEventBody } from "../schemas/payment.schema.js";
import { locationBody, offerParams } from "../schemas/rider.schema.js";
import { questionBody } from "../schemas/support.schema.js";
import { DELAY_REASONS } from "../utils/delay.js";
import { ORDER_STATUSES } from "../utils/orderStatus.js";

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

const order = z
    .object({
        id: z.uuid(),
        status: z.enum(ORDER_STATUSES),
        total: z.number().int(),
        items: orderBody.shape.items,
        customer_id: z.uuid(),
        restaurant_id: z.uuid(),
        rider_id: z.uuid().nullable(),
        drop_lat: z.number(),
        drop_lng: z.number(),
        created_at: z.iso.datetime(),
    })
    .meta({ id: "Order" });

const orderUpdate = z
    .object({
        order_id: z.uuid(),
        status: z.enum(ORDER_STATUSES),
        rider: z.object({ lat: z.number(), lng: z.number() }).nullable(),
        eta_minutes: z.number().nullable(),
    })
    .meta({ id: "OrderUpdate" });

const error = z
    .object({
        error: z.object({
            code: z.string(),
            message: z.string(),
            details: z.record(z.string(), z.string()).nullable(),
        }),
    })
    .meta({ id: "Error" });

const received = z.object({ received: z.literal(true) });

const json = (schema) => ({ content: { "application/json": { schema } } });
const requestBody = (schema) => ({ body: { required: true, ...json(schema) } });
const response = (description, schema) => ({ description, ...json(schema) });
const loginRequired = [{ [bearerAuth.name]: [] }];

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
    security: loginRequired,
    responses: {
        200: response("The logged-in user", z.object({ user })),
        401: response("The token is missing, invalid or expired", error),
    },
});

registry.registerPath({
    method: "post",
    path: "/api/orders",
    summary: "Place an order, as a customer",
    description:
        "The total is the restaurant's dish_price times the number of dishes. " +
        "Use a new Idempotency-Key for every order, and the same key when you retry one.",
    security: loginRequired,
    request: {
        headers: z.object({ "Idempotency-Key": orderHeaders.shape["idempotency-key"] }),
        ...requestBody(orderBody),
    },
    responses: {
        200: response("The key was already used for this same order, which is returned", order),
        201: response("The new order", order),
        400: response("The key or a field is missing or invalid", error),
        401: response("The token is missing, invalid or expired", error),
        403: response("Only a customer can place an order", error),
        404: response("The restaurant doesn't exist", error),
        422: response("The key was already used for a different order", error),
    },
});

registry.registerPath({
    method: "get",
    path: "/api/orders/{id}",
    summary: "Get an order, as its customer, restaurant or rider, or as an admin",
    security: loginRequired,
    request: { params: orderParams },
    responses: {
        200: response("The order", order),
        400: response("The id is invalid", error),
        401: response("The token is missing, invalid or expired", error),
        403: response("The order belongs to someone else", error),
        404: response("The order doesn't exist", error),
    },
});

registry.registerPath({
    method: "get",
    path: "/api/orders/{id}/track",
    summary: "Follow an order live, as its customer, restaurant or rider, or as an admin",
    description:
        "The connection stays open and sends messages (Server-Sent Events). The first one is the current state, " +
        "then there is one for every change of the order and every new location of its rider. " +
        "rider and eta_minutes are null when we don't know where a rider is. " +
        "After DELIVERED or CANCELLED the connection closes. " +
        "This page can't show live messages. Use curl -N to see each one as it arrives.",
    security: loginRequired,
    request: { params: orderParams },
    responses: {
        200: {
            description: "A line for every message: data: {...}",
            content: { "text/event-stream": { schema: orderUpdate } },
        },
        400: response("The id is invalid", error),
        401: response("The token is missing, invalid or expired", error),
        403: response("The order belongs to someone else", error),
        404: response("The order doesn't exist", error),
    },
});

registry.registerPath({
    method: "post",
    path: "/api/orders/{id}/status",
    summary: "Change the status of an order",
    description:
        "The restaurant sets READY. The rider sets PICKED_UP, then DELIVERED. A payment sets ACCEPTED. " +
        "A customer can cancel before paying. The restaurant or an admin can cancel until the rider picks it up.",
    security: loginRequired,
    request: { params: orderParams, ...requestBody(statusBody) },
    responses: {
        200: response("The order with its new status", order),
        400: response("The id or the status is invalid", error),
        401: response("The token is missing, invalid or expired", error),
        403: response("The order belongs to someone else, or this role can't set this status", error),
        404: response("The order doesn't exist", error),
        409: response("The order can't go from its current status to this one", error),
    },
});

registry.registerPath({
    method: "post",
    path: "/api/riders/{id}/location",
    summary: "Send your location every 5 seconds, as a rider",
    security: loginRequired,
    request: { params: z.object({ id: z.uuid() }), ...requestBody(locationBody) },
    responses: {
        200: response("The location was saved", received),
        400: response("A field is missing or invalid", error),
        401: response("The token is missing, invalid or expired", error),
        403: response("Only a rider can send a location, and only their own", error),
    },
});

registry.registerPath({
    method: "get",
    path: "/api/riders/{id}/offers",
    summary: "Get your open offers, as a rider",
    description:
        "When an order is READY, the nearest online rider within 5 km who can carry it gets an offer. " +
        "It's open for 30 seconds, and then the order goes to the next rider.",
    security: loginRequired,
    request: { params: z.object({ id: z.uuid() }) },
    responses: {
        200: response(
            "The open offers",
            z.object({ offers: z.array(z.object({ offer_id: z.uuid(), order_id: z.uuid() })) })
        ),
        401: response("The token is missing, invalid or expired", error),
        403: response("Only a rider can see offers, and only their own", error),
    },
});

registry.registerPath({
    method: "post",
    path: "/api/riders/{id}/offers/{offerId}/accept",
    summary: "Accept an offer, as a rider",
    security: loginRequired,
    request: { params: offerParams },
    responses: {
        200: response("The order, which is now yours", order),
        400: response("The offer id is invalid", error),
        401: response("The token is missing, invalid or expired", error),
        403: response("Only a rider can accept offers, and only their own", error),
        404: response("You don't have this offer", error),
        409: response("The offer is no longer open: it expired, was accepted, or the order was cancelled", error),
    },
});

registry.registerPath({
    method: "post",
    path: "/api/payments/webhook",
    summary: "Receive an event from the payment provider",
    description:
        "A payment.succeeded event moves the order from PLACED to ACCEPTED. Other types are received and ignored. " +
        "The signature is an HMAC-SHA256 of the time, a dot and the body exactly as it is sent, " +
        "made with the webhook secret and written in hex.",
    request: {
        headers: z.object({ "X-Signature": z.string().meta({ description: "t=<unix seconds>,v1=<signature>" }) }),
        ...requestBody(paymentEventBody),
    },
    responses: {
        200: response("The event was received", received),
        400: response("A field is missing or invalid, or the amount isn't the order's total", error),
        401: response("The signature is missing, wrong or more than 5 minutes old", error),
        404: response("The order doesn't exist", error),
        409: response("The event was already processed, or the order isn't waiting for a payment", error),
    },
});

const delayReason = z.enum(Object.keys(DELAY_REASONS));

registry.registerPath({
    method: "post",
    path: "/api/support/ask",
    summary: "Ask about your order, as a customer",
    description:
        "Answers questions such as \"Where is my order?\" and \"Why is it late?\" from the real order data. " +
        "Without order_id, it's about your latest order. " +
        "answered_by is ai, or template when the AI isn't available or its answer didn't match the data.",
    security: loginRequired,
    request: requestBody(questionBody),
    responses: {
        200: response(
            "The answer, with the data it's based on",
            z.object({
                answer: z.string(),
                order_id: z.uuid(),
                status: z.enum(ORDER_STATUSES),
                eta_minutes: z.number().int().nullable(),
                delay_reason: delayReason.nullable(),
                answered_by: z.enum(["ai", "template"]),
            })
        ),
        400: response("A field is missing or invalid", error),
        401: response("The token is missing, invalid or expired", error),
        403: response("Only a customer can ask about an order", error),
        404: response("You don't have this order, or no order yet", error),
    },
});

registry.registerPath({
    method: "get",
    path: "/api/support/delays",
    summary: "See the late orders of the last 24 hours and why they are late, as an admin",
    security: loginRequired,
    responses: {
        200: response(
            "How many orders are late for each reason, and the 100 with the longest delay",
            z.object({
                counts: z.partialRecord(delayReason, z.number().int()),
                orders: z.array(
                    z.object({
                        order_id: z.uuid(),
                        status: z.enum(ORDER_STATUSES),
                        reason: delayReason,
                        minutes_late: z.number().int(),
                    })
                ),
            })
        ),
        401: response("The token is missing, invalid or expired", error),
        403: response("Only an admin can see the delays", error),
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
    info: {
        title: "Tomato Live",
        version: "1.0.0",
        description:
            "Too many requests get a 429 with a Retry-After header: 1,000 in 10 seconds per user, " +
            "60 per minute per IP address for registering and logging in, and 30 per minute for support questions.",
    },
});
