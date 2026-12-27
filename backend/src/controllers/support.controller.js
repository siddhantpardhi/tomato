import { answerQuestion, findLateOrders } from "../services/support.service.js";

export const askSupport = async (req, res) => {
    try {
        const { question, order_id: orderId } = req.body;
        const answer = await answerQuestion({ question, orderId, customerId: req.user.id });

        res.status(200).json(answer);
    } catch (error) {
        console.error("[SUPPORT CONTROLLER - askSupport]", error);
        throw error;
    }
};

export const getDelays = async (req, res) => {
    try {
        const delays = await findLateOrders();

        res.status(200).json(delays);
    } catch (error) {
        console.error("[SUPPORT CONTROLLER - getDelays]", error);
        throw error;
    }
};
