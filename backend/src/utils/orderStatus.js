export const ORDER_STATUSES = ["PLACED", "ACCEPTED", "READY", "PICKED_UP", "DELIVERED", "CANCELLED"];

export const ALLOWED_CHANGES = {
    customer: { CANCELLED: ["PLACED"] },
    restaurant: { ACCEPTED: [], READY: ["ACCEPTED"], CANCELLED: ["PLACED", "ACCEPTED", "READY"] },
    rider: { PICKED_UP: ["READY"], DELIVERED: ["PICKED_UP"] },
    admin: { CANCELLED: ["PLACED", "ACCEPTED", "READY"] },
};
