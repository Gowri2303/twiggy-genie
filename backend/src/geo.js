const { getCityCenter } = require("./config");

const EARTH_RADIUS_KM = 6371;
const AVG_SPEED_KM_PER_MIN = 0.35; // ~21 km/h urban courier average
const PICKUP_BUFFER_MIN = 3;

function toRadians(deg) {
  return (deg * Math.PI) / 180;
}

function haversineKm(lat1, lng1, lat2, lng2) {
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_KM * c;
}

function resolveUserCoords(profile = {}, overrideCoords = {}) {
  const lat = Number(overrideCoords.lat ?? profile.lat);
  const lng = Number(overrideCoords.lng ?? profile.lng);
  if (Number.isFinite(lat) && Number.isFinite(lng)) {
    return { lat, lng };
  }
  const center = getCityCenter(profile.city);
  return { lat: center.lat, lng: center.lng };
}

function estimateTravelMinutes(restaurant, userCoords) {
  if (
    !restaurant ||
    !Number.isFinite(restaurant.lat) ||
    !Number.isFinite(restaurant.lng) ||
    !userCoords ||
    !Number.isFinite(userCoords.lat) ||
    !Number.isFinite(userCoords.lng)
  ) {
    return { distanceKm: 5, travelMinutes: 15 };
  }
  const distanceKm = Math.round(
    haversineKm(restaurant.lat, restaurant.lng, userCoords.lat, userCoords.lng) * 100
  ) / 100;
  // Cap absurd cross-city travel estimates gracefully when browsing other cities
  const travelMinutes = Math.max(
    5,
    Math.ceil(distanceKm / AVG_SPEED_KM_PER_MIN) + PICKUP_BUFFER_MIN
  );
  return { distanceKm, travelMinutes };
}

function calculateEta(prepMinutes, restaurant, userCoords) {
  const { distanceKm, travelMinutes } = estimateTravelMinutes(restaurant, userCoords);
  const prep = Number.isFinite(prepMinutes) ? prepMinutes : 15;
  return {
    distanceKm,
    prepMinutes: prep,
    travelMinutes,
    etaMinutes: prep + travelMinutes
  };
}

module.exports = {
  haversineKm,
  resolveUserCoords,
  estimateTravelMinutes,
  calculateEta
};
