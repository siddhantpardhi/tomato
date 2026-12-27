import { saveLocations } from "../models/location.model.js";
import { findOffer, findOpenOffers } from "../models/offer.model.js";
import { findOrderById } from "../models/order.model.js";
import { acceptOffer } from "../services/dispatch.service.js";
import { publishOrderChange } from "../services/tracking.service.js";
import { NotFoundError, OfferNotAvailableError } from "../utils/errors.js";

export const saveLocation = async (req, res) => {
    try {
        const { id } = req.user;
        await saveLocations([{ id, ...req.body }]);

        res.status(200).json({ received: true });
    } catch (error) {
        console.error("[RIDER CONTROLLER - saveLocation]", error);
        throw error;
    }
};

export const getOffers = async (req, res) => {
    try {
        const offers = await findOpenOffers(req.user.id);

        res.status(200).json({ offers });
    } catch (error) {
        console.error("[RIDER CONTROLLER - getOffers]", error);
        throw error;
    }
};

export const acceptRiderOffer = async (req, res) => {
    try {
        const offer = await findOffer(req.params.offerId, req.user.id);
        if (!offer) throw new NotFoundError("Offer not found");

        const isAccepted = await acceptOffer(offer);
        if (!isAccepted) throw new OfferNotAvailableError();

        await publishOrderChange(offer.order_id);
        const order = await findOrderById(offer.order_id);
        res.status(200).json(order);
    } catch (error) {
        console.error("[RIDER CONTROLLER - acceptRiderOffer]", error);
        throw error;
    }
};
