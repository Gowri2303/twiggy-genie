const express = require("express");
const jwt = require("jsonwebtoken");
const {
  restaurants,
  dishes,
  intents,
  restaurantsById,
  dishesByRestaurantId,
  serializeRestaurant
} = require("../data");
const { calculateEta, resolveUserCoords } = require("../geo");
const { normalizeAllergenList, checkDishRestrictions } = require("../guardrails");
const { getUserById, publicUser } = require("../store");

const router = express.Router();

// Softly resolve profile from Bearer token when present so ETA/filters personalize automatically
function getOptionalProfile(req) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) return null;
  try {
    const decoded = jwt.verify(authHeader.slice("Bearer ".length).trim(), process.env.JWT_SECRET);
    const stored = getUserById(decoded.userId);
    return stored ? publicUser(stored) : decoded;
  } catch {
    return null;
  }
}

function parseBool(val) {
  if (val === true || val === "true" || val === "1") return true;
  if (val === false || val === "false" || val === "0") return false;
  return null;
}

function parseAllergensParam(val) {
  if (!val) return [];
  if (Array.isArray(val)) return normalizeAllergenList(val);
  return normalizeAllergenList(String(val).split(","));
}

router.get("/stats", (req, res) => {
  res.json({
    success: true,
    restaurants: restaurants.length,
    dishes: dishes.length,
    intents: intents.length,
    openRestaurants: restaurants.filter(r => r.is_open).length,
    closedRestaurants: restaurants.filter(r => !r.is_open).length,
    cities: [...new Set(restaurants.map(r => r.city))],
    cuisines: [...new Set(restaurants.map(r => r.cuisine))]
  });
});

// Search restaurants with full M2 filters + ETA calculation
router.get("/restaurants", (req, res) => {
  const profile = getOptionalProfile(req);
  const {
    city,
    cuisine,
    query,
    minRating,
    maxPrice,
    priceBand,
    maxEta,
    veg,
    jain,
    openOnly,
    excludeAllergens,
    lat,
    lng
  } = req.query;

  const userCoords = resolveUserCoords(
    { city: city || profile?.city || "Bengaluru", lat: profile?.lat, lng: profile?.lng },
    { lat, lng }
  );

  const vegBool = parseBool(veg);
  const jainBool = parseBool(jain);
  const openOnlyBool = parseBool(openOnly);
  const minRatingNum = minRating !== undefined && minRating !== "" ? Number(minRating) : null;
  const maxPriceNum = maxPrice !== undefined && maxPrice !== "" ? Number(maxPrice) : null;
  const priceBandNum = priceBand !== undefined && priceBand !== "" ? Number(priceBand) : null;
  const maxEtaNum = maxEta !== undefined && maxEta !== "" ? Number(maxEta) : null;
  const excluded = parseAllergensParam(excludeAllergens);
  const q = query ? String(query).trim().toLowerCase() : "";

  const results = [];

  for (const r of restaurants) {
    if (city && r.city.toLowerCase() !== String(city).trim().toLowerCase()) continue;
    if (cuisine && !r.cuisine.toLowerCase().includes(String(cuisine).trim().toLowerCase())) continue;
    if (minRatingNum !== null && Number.isFinite(minRatingNum) && r.rating < minRatingNum) continue;
    if (priceBandNum !== null && Number.isFinite(priceBandNum) && r.price_band > priceBandNum) continue;
    if (openOnlyBool === true && !r.is_open) continue;

    const menu = dishesByRestaurantId.get(r.id) || [];

    // Filter eligible dishes to compute realistic ETA & price summary
    const matchingDishes = menu.filter(d => {
      if (vegBool === true && d.veg_type !== "veg") return false;
      if (jainBool === true && (d.veg_type !== "veg" || !d.jain_friendly)) return false;
      if (maxPriceNum !== null && Number.isFinite(maxPriceNum) && d.price > maxPriceNum) return false;
      if (excluded.length > 0) {
        const dAll = normalizeAllergenList(d.allergens || []);
        if (dAll.some(a => excluded.includes(a))) return false;
        if (excluded.includes("egg") && d.veg_type === "egg") return false;
      }
      return true;
    });

    if ((vegBool === true || jainBool === true || maxPriceNum !== null || excluded.length > 0) && matchingDishes.length === 0) {
      continue;
    }

    if (q) {
      const restHit =
        r.name.toLowerCase().includes(q) ||
        r.cuisine.toLowerCase().includes(q) ||
        r.city.toLowerCase().includes(q) ||
        r.id.toLowerCase() === q;
      const dishHit = menu.some(d => d.name.toLowerCase().includes(q));
      if (!restHit && !dishHit) continue;
    }

    const sampleDishes = matchingDishes.length > 0 ? matchingDishes : menu;
    const minPrep = sampleDishes.length > 0
      ? Math.min(...sampleDishes.map(d => d.prep_minutes))
      : 15;
    const avgPrep = sampleDishes.length > 0
      ? Math.round(sampleDishes.reduce((s, d) => s + d.prep_minutes, 0) / sampleDishes.length)
      : 20;
    const minDishPrice = sampleDishes.length > 0
      ? Math.min(...sampleDishes.map(d => d.price))
      : null;

    const minEtaInfo = calculateEta(minPrep, r, userCoords);
    const avgEtaInfo = calculateEta(avgPrep, r, userCoords);

    if (maxEtaNum !== null && Number.isFinite(maxEtaNum) && minEtaInfo.etaMinutes > maxEtaNum) {
      continue;
    }

    results.push({
      ...serializeRestaurant(r),
      distanceKm: minEtaInfo.distanceKm,
      travelMinutes: minEtaInfo.travelMinutes,
      estimatedEtaMinutes: avgEtaInfo.etaMinutes,
      fastestEtaMinutes: minEtaInfo.etaMinutes,
      minDishPrice,
      matchingDishCount: matchingDishes.length
    });
  }

  // Sort open restaurants first, then by rating descending, then fastest ETA
  results.sort((a, b) => {
    if (a.is_open !== b.is_open) return a.is_open ? -1 : 1;
    if (b.rating !== a.rating) return b.rating - a.rating;
    return a.fastestEtaMinutes - b.fastestEtaMinutes;
  });

  res.json({
    success: true,
    count: results.length,
    restaurants: results
  });
});

// Get restaurant menu with dish-level ETA + optional filters
router.get("/restaurants/:id/menu", (req, res) => {
  const profile = getOptionalProfile(req);
  const restaurant = restaurantsById.get(req.params.id);

  if (!restaurant) {
    return res.status(404).json({
      success: false,
      code: "RESTAURANT_NOT_FOUND",
      message: "Restaurant not found."
    });
  }

  const {
    veg,
    jain,
    maxPrice,
    minSpice,
    maxSpice,
    maxEta,
    excludeAllergens,
    query,
    safeOnly,
    lat,
    lng
  } = req.query;

  const userCoords = resolveUserCoords(
    { city: profile?.city || restaurant.city, lat: profile?.lat, lng: profile?.lng },
    { lat, lng }
  );

  const vegBool = parseBool(veg);
  const jainBool = parseBool(jain);
  const safeOnlyBool = parseBool(safeOnly);
  const maxPriceNum = maxPrice !== undefined && maxPrice !== "" ? Number(maxPrice) : null;
  const minSpiceNum = minSpice !== undefined && minSpice !== "" ? Number(minSpice) : null;
  const maxSpiceNum = maxSpice !== undefined && maxSpice !== "" ? Number(maxSpice) : null;
  const maxEtaNum = maxEta !== undefined && maxEta !== "" ? Number(maxEta) : null;
  const excluded = parseAllergensParam(excludeAllergens);
  const q = query ? String(query).trim().toLowerCase() : "";

  const allDishes = dishesByRestaurantId.get(restaurant.id) || [];

  const menu = allDishes
    .map(d => {
      const eta = calculateEta(d.prep_minutes, restaurant, userCoords);
      const restriction = profile ? checkDishRestrictions(d, profile) : null;
      return {
        ...d,
        distanceKm: eta.distanceKm,
        travelMinutes: eta.travelMinutes,
        etaMinutes: eta.etaMinutes,
        allowedForProfile: restriction === null,
        restrictionReason: restriction ? restriction.message : null
      };
    })
    .filter(d => {
      if (vegBool === true && d.veg_type !== "veg") return false;
      if (jainBool === true && (d.veg_type !== "veg" || !d.jain_friendly)) return false;
      if (safeOnlyBool === true && !d.allowedForProfile) return false;
      if (maxPriceNum !== null && Number.isFinite(maxPriceNum) && d.price > maxPriceNum) return false;
      if (minSpiceNum !== null && Number.isFinite(minSpiceNum) && d.spice_level < minSpiceNum) return false;
      if (maxSpiceNum !== null && Number.isFinite(maxSpiceNum) && d.spice_level > maxSpiceNum) return false;
      if (maxEtaNum !== null && Number.isFinite(maxEtaNum) && d.etaMinutes > maxEtaNum) return false;
      if (excluded.length > 0) {
        const dAll = normalizeAllergenList(d.allergens || []);
        if (dAll.some(a => excluded.includes(a))) return false;
        if (excluded.includes("egg") && d.veg_type === "egg") return false;
      }
      if (q && !d.name.toLowerCase().includes(q)) return false;
      return true;
    });

  res.json({
    success: true,
    restaurant: serializeRestaurant(restaurant),
    count: menu.length,
    menu
  });
});

// Cross-restaurant dish search helper for Genie / frontend
router.get("/dishes/search", (req, res) => {
  const profile = getOptionalProfile(req);
  const {
    city,
    cuisine,
    query,
    veg,
    jain,
    maxPrice,
    minSpice,
    maxSpice,
    maxEta,
    openOnly = "true",
    safeOnly,
    excludeAllergens,
    limit = "25",
    lat,
    lng
  } = req.query;

  const userCoords = resolveUserCoords(
    { city: city || profile?.city || "Bengaluru", lat: profile?.lat, lng: profile?.lng },
    { lat, lng }
  );

  const vegBool = parseBool(veg);
  const jainBool = parseBool(jain);
  const openOnlyBool = parseBool(openOnly);
  const safeOnlyBool = parseBool(safeOnly);
  const maxPriceNum = maxPrice !== undefined && maxPrice !== "" ? Number(maxPrice) : null;
  const minSpiceNum = minSpice !== undefined && minSpice !== "" ? Number(minSpice) : null;
  const maxSpiceNum = maxSpice !== undefined && maxSpice !== "" ? Number(maxSpice) : null;
  const maxEtaNum = maxEta !== undefined && maxEta !== "" ? Number(maxEta) : null;
  const limitNum = Math.min(100, Math.max(1, Number(limit) || 25));
  const excluded = parseAllergensParam(excludeAllergens);
  const q = query ? String(query).trim().toLowerCase() : "";

  const hits = [];

  for (const d of dishes) {
    const r = restaurantsById.get(d.restaurant_id);
    if (!r) continue;
    if (openOnlyBool === true && !r.is_open) continue;
    if (city && r.city.toLowerCase() !== String(city).trim().toLowerCase()) continue;
    if (cuisine && !r.cuisine.toLowerCase().includes(String(cuisine).trim().toLowerCase())) continue;
    if (vegBool === true && d.veg_type !== "veg") continue;
    if (jainBool === true && (d.veg_type !== "veg" || !d.jain_friendly)) continue;
    if (maxPriceNum !== null && Number.isFinite(maxPriceNum) && d.price > maxPriceNum) continue;
    if (minSpiceNum !== null && Number.isFinite(minSpiceNum) && d.spice_level < minSpiceNum) continue;
    if (maxSpiceNum !== null && Number.isFinite(maxSpiceNum) && d.spice_level > maxSpiceNum) continue;
    if (q && !d.name.toLowerCase().includes(q) && !r.cuisine.toLowerCase().includes(q) && !r.name.toLowerCase().includes(q)) {
      continue;
    }
    if (excluded.length > 0) {
      const dAll = normalizeAllergenList(d.allergens || []);
      if (dAll.some(a => excluded.includes(a))) continue;
      if (excluded.includes("egg") && d.veg_type === "egg") continue;
    }

    const restriction = profile ? checkDishRestrictions(d, profile) : null;
    if (safeOnlyBool === true && restriction) continue;

    const eta = calculateEta(d.prep_minutes, r, userCoords);
    if (maxEtaNum !== null && Number.isFinite(maxEtaNum) && eta.etaMinutes > maxEtaNum) continue;

    hits.push({
      ...d,
      restaurantName: r.name,
      restaurantCuisine: r.cuisine,
      restaurantRating: r.rating,
      city: r.city,
      isOpen: r.is_open,
      etaMinutes: eta.etaMinutes,
      distanceKm: eta.distanceKm,
      allowedForProfile: restriction === null,
      restrictionReason: restriction ? restriction.message : null
    });
  }

  hits.sort((a, b) => {
    if (b.rating !== a.rating) return b.rating - a.rating;
    return a.etaMinutes - b.etaMinutes;
  });

  res.json({
    success: true,
    count: Math.min(hits.length, limitNum),
    totalMatches: hits.length,
    dishes: hits.slice(0, limitNum)
  });
});

module.exports = router;
