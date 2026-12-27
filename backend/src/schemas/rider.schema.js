import { z } from "zod";
import { location } from "./common.schema.js";

export const locationBody = z.object(location).meta({ example: { lat: 12.97, lng: 77.59 } });

export const offerParams = z.object({ id: z.uuid(), offerId: z.uuid("must be a valid id") });
