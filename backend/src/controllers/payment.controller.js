import { findOrderById } from "../models/order.model.js";
import { acceptPaidOrder } from "../models/payment.model.js";
import { publishOrderChange } from "../services/tracking.service.js";
import { InvalidFieldsError, NotFoundError, PaymentAlreadyProcessedError } from "../utils/errors.js";

export const handlePaymentEvent = async (req, res) => {
    try {
        const { id: eventId, type, data } = req.body;

        if (type !== "payment.succeeded") {
            console.log(`[PAYMENT CONTROLLER - handlePaymentEvent] Nothing to do for ${type}`);
            return res.status(200).json({ received: true });
        }

        const order = await findOrderById(data.order_id);
        if (!order) throw new NotFoundError("Order not found");
        if (data.amount !== order.total) {
            throw new InvalidFieldsError({ "data.amount": "must be the same as the order's total" });
        }

        const acceptedOrder = await acceptPaidOrder({ eventId, orderId: order.id, amount: data.amount });
        if (!acceptedOrder) throw new PaymentAlreadyProcessedError();

        await publishOrderChange(order.id);
        res.status(200).json({ received: true });
    } catch (error) {
        console.error("[PAYMENT CONTROLLER - handlePaymentEvent]", error);
        throw error;
    }
};
