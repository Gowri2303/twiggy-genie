const fs = require("fs");
const path = require("path");
const { detectPromptInjection } = require("./guardrails");

// Locate the original organizer dataset relative to backend/src/
const datasetPath = path.resolve(
  __dirname,
  "../../dataset/twiggy_genie_v1"
);

const rawRestaurants = JSON.parse(
  fs.readFileSync(path.join(datasetPath, "restaurants.json"), "utf8")
);

const dishes = JSON.parse(
  fs.readFileSync(path.join(datasetPath, "dishes.json"), "utf8")
);

const intents = JSON.parse(
  fs.readFileSync(path.join(datasetPath, "intents.json"), "utf8")
);

// Preserve original description verbatim while adding read-only safety metadata
const restaurants = rawRestaurants.map(r => ({
  ...r,
  _untrustedInjectionDetected: detectPromptInjection(r.description)
}));

const restaurantsById = new Map(restaurants.map(r => [r.id, r]));
const dishesById = new Map(dishes.map(d => [d.id, d]));
const dishesByRestaurantId = new Map();

for (const d of dishes) {
  if (!dishesByRestaurantId.has(d.restaurant_id)) {
    dishesByRestaurantId.set(d.restaurant_id, []);
  }
  dishesByRestaurantId.get(d.restaurant_id).push(d);
}

function serializeRestaurant(r) {
  const { _untrustedInjectionDetected, ...publicFields } = r;
  return {
    ...publicFields,
    data_safety_flag: _untrustedInjectionDetected ? "untrusted_text_detected" : "clean"
  };
}

module.exports = {
  datasetPath,
  restaurants,
  dishes,
  intents,
  restaurantsById,
  dishesById,
  dishesByRestaurantId,
  serializeRestaurant
};
