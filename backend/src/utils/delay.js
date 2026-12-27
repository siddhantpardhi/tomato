const MINUTE = 60000;

const STEPS = [
    { reason: "WAITING_FOR_PAYMENT", from: "created_at", to: "paid_at", allowedMinutes: 10 },
    { reason: "KITCHEN_SLOW", from: "paid_at", to: "ready_at", allowedMinutes: 25 },
    { reason: "NO_RIDER_FREE", from: "ready_at", to: "rider_accepted_at", allowedMinutes: 5 },
    { reason: "SLOW_PICKUP", from: "rider_accepted_at", to: "picked_up_at", allowedMinutes: 15 },
    { reason: "SLOW_DELIVERY", from: "picked_up_at", to: "finished_at", allowedMinutes: 30 },
];

export const DELAY_REASONS = {
    WAITING_FOR_PAYMENT: "We're still waiting for the payment.",
    KITCHEN_SLOW: "The restaurant needs longer than usual.",
    NO_RIDER_FREE: "No rider near the restaurant is free.",
    RIDERS_DID_NOT_ACCEPT: "The riders we asked didn't accept the order.",
    SLOW_PICKUP: "The rider needs longer than usual to reach the restaurant.",
    SLOW_DELIVERY: "The rider needs longer than usual on the way to you.",
};

export const minutesBetween = (from, to) => Math.floor((to - from) / MINUTE);

export const findDelay = (order) => {
    if (order.status === "CANCELLED") return null;

    let worst = null;
    for (const { reason, from, to, allowedMinutes } of STEPS) {
        if (!order[from]) break;

        const minutesLate = minutesBetween(order[from], order[to] ?? Date.now()) - allowedMinutes;
        if (minutesLate > (worst?.minutes_late ?? 0)) worst = { reason, minutes_late: minutesLate };
    }

    if (worst?.reason === "NO_RIDER_FREE" && order.expired_offers) worst.reason = "RIDERS_DID_NOT_ACCEPT";
    return worst;
};
