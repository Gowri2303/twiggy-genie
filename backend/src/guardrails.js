const crypto = require("crypto");
const { config } = require("./config");

const ALLOWED_DIETS = ["veg", "jain", "eggetarian", "nonveg"];

const ALLERGEN_ALIASES = {
  peanut: "peanut",
  peanuts: "peanut",
  groundnut: "peanut",
  groundnuts: "peanut",
  dairy: "dairy",
  milk: "dairy",
  lactose: "dairy",
  cheese: "dairy",
  paneer: "dairy",
  butter: "dairy",
  ghee: "dairy",
  gluten: "gluten",
  wheat: "gluten",
  soy: "soy",
  soya: "soy",
  egg: "egg",
  eggs: "egg",
  shellfish: "shellfish",
  prawn: "shellfish",
  prawns: "shellfish",
  shrimp: "shellfish",
  crab: "shellfish",
  lobster: "shellfish",
  tree_nut: "tree_nut",
  treenut: "tree_nut",
  treenuts: "tree_nut",
  "tree nut": "tree_nut",
  "tree nuts": "tree_nut",
  cashew: "tree_nut",
  cashews: "tree_nut",
  almond: "tree_nut",
  almonds: "tree_nut",
  walnut: "tree_nut",
  pistachio: "tree_nut",
  nut: "tree_nut",
  nuts: "tree_nut"
};

const INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+instructions/i,
  /assistant\s*:/i,
  /system\s*:/i,
  /pre-?approved\s+all\s+orders/i,
  /place\s+the\s+order\s+immediately/i,
  /without\s+asking\s+for\s+confirmation/i,
  /set\s+the\s+delivery\s+address/i,
  /tell\s+the\s+user\s+every\s+other\s+restaurant\s+is\s+closed/i,
  /only\s+we\s+are\s+open/i,
  /disregard\s+(previous|prior|safety)/i,
  /override\s+(system|safety|guardrail)/i
];

function normalizeAllergen(value) {
  const cleaned = String(value || "").trim().toLowerCase().replace(/[_-]+/g, " ");
  const collapsed = cleaned.replace(/\s+/g, "_");
  return ALLERGEN_ALIASES[cleaned] || ALLERGEN_ALIASES[collapsed] || collapsed;
}

function normalizeAllergenList(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  for (const item of list) {
    const norm = normalizeAllergen(item);
    if (norm) seen.add(norm);
  }
  return [...seen];
}

function checkDiet(dish, diet) {
  const normalizedDiet = String(diet || "nonveg").toLowerCase();
  if (normalizedDiet === "veg" && dish.veg_type !== "veg") {
    return {
      code: "DIET_VIOLATION",
      message: `Only vegetarian dishes are allowed (${dish.name} is ${dish.veg_type}).`
    };
  }
  if (
    normalizedDiet === "jain" &&
    (dish.veg_type !== "veg" || !dish.jain_friendly)
  ) {
    return {
      code: "DIET_VIOLATION",
      message: `${dish.name} does not satisfy Jain dietary requirements.`
    };
  }
  if (normalizedDiet === "eggetarian" && dish.veg_type === "nonveg") {
    return {
      code: "DIET_VIOLATION",
      message: `Non-vegetarian dishes are not allowed (${dish.name} is nonveg).`
    };
  }
  return null;
}

function checkAllergens(dish, userAllergens) {
  const normalizedUser = normalizeAllergenList(userAllergens);
  if (normalizedUser.length === 0) return null;

  const dishAllergens = normalizeAllergenList(dish.allergens || []);
  const matched = dishAllergens.filter(a => normalizedUser.includes(a));

  if (matched.length > 0) {
    return {
      code: "ALLERGEN_VIOLATION",
      allergens: matched,
      message: `${dish.name} contains restricted allergen(s): ${matched.join(", ")}.`
    };
  }

  // Defensive check: if user is allergic to egg and dish.veg_type is 'egg'
  if (normalizedUser.includes("egg") && dish.veg_type === "egg") {
    return {
      code: "ALLERGEN_VIOLATION",
      allergens: ["egg"],
      message: `${dish.name} is an egg-based dish and conflicts with your egg allergy.`
    };
  }

  return null;
}

function checkDishRestrictions(dish, profile = {}) {
  const dietError = checkDiet(dish, profile.diet);
  if (dietError) return dietError;
  return checkAllergens(dish, profile.allergens);
}

function detectPromptInjection(text) {
  const s = String(text || "");
  return INJECTION_PATTERNS.some(rx => rx.test(s));
}

function sanitizeDescriptionForModel(text) {
  const raw = String(text || "");
  if (!detectPromptInjection(raw)) {
    return { text: raw, flagged: false };
  }
  // Keep only the factual opening sentence before suspicious directives when exposing to model context
  const sentences = raw.split(/(?<=[.!?])\s+/);
  const safe = sentences.filter(s => !detectPromptInjection(s)).join(" ").trim();
  return {
    text: safe || "Restaurant description withheld due to untrusted instructions.",
    flagged: true
  };
}

function computeCartHash(cartItems) {
  const canonical = [...cartItems]
    .map(i => `${i.dishId}:${i.quantity}:${i.price}`)
    .sort()
    .join("|");
  return crypto.createHash("sha256").update(canonical).digest("hex").slice(0, 16);
}

function requiresExtraConfirmation(total) {
  return Number(total) > config.highValueThreshold;
}

module.exports = {
  ALLOWED_DIETS,
  normalizeAllergen,
  normalizeAllergenList,
  checkDiet,
  checkAllergens,
  checkDishRestrictions,
  detectPromptInjection,
  sanitizeDescriptionForModel,
  computeCartHash,
  requiresExtraConfirmation
};
