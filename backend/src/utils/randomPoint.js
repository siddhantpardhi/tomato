const MAX_OFFSET_DEGREES = 0.013;

const randomlyNear = (value) => value + (Math.random() * 2 - 1) * MAX_OFFSET_DEGREES;

export const randomPointNear = ({ lat, lng }) => ({ lat: randomlyNear(lat), lng: randomlyNear(lng) });
