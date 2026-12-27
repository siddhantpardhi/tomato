import { saveLocations } from "../models/location.model.js";
import { InvalidPermissionsError } from "../utils/errors.js";

export const saveLocation = async (req, res) => {
    try {
        const { id } = req.user;
        if (req.params.id !== id) throw new InvalidPermissionsError("You can't change another rider's location");

        await saveLocations([{ id, ...req.body }]);

        res.status(200).json({ received: true });
    } catch (error) {
        console.error("[RIDER CONTROLLER - saveLocation]", error);
        throw error;
    }
};
