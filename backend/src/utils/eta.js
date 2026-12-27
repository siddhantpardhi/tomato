const EARTH_RADIUS_KM = 6371;
const ROAD_FACTOR = 1.3;
const SPEED_KM_PER_HOUR = 22;

const toRadians = (degrees) => (degrees * Math.PI) / 180;

const distanceInKm = (from, to) => {
    const latChange = toRadians(to.lat - from.lat);
    const lngChange = toRadians(to.lng - from.lng);
    const a =
        Math.sin(latChange / 2) ** 2 +
        Math.cos(toRadians(from.lat)) * Math.cos(toRadians(to.lat)) * Math.sin(lngChange / 2) ** 2;

    return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(a));
};

export const etaInMinutes = (stops) => {
    let distance = 0;
    for (let i = 1; i < stops.length; i++) distance += distanceInKm(stops[i - 1], stops[i]);

    const minutes = ((distance * ROAD_FACTOR) / SPEED_KM_PER_HOUR) * 60;
    return Math.round(minutes * 10) / 10;
};
