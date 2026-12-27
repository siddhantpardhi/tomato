import { z } from "zod";
import { location } from "./common.schema.js";

export const locationBody = z.object(location).meta({ example: { lat: 12.97, lng: 77.59 } });
