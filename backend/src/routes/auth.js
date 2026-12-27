const express = require("express");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { z } = require("zod");
const { getCityCenter } = require("../config");
const { ALLOWED_DIETS, normalizeAllergenList } = require("../guardrails");
const {
  publicUser,
  getUserById,
  getUserByEmail,
  saveUser,
  getOrdersByUser
} = require("../store");
const { restaurantsById } = require("../data");
const authenticateToken = require("../middleware/auth");

const router = express.Router();

const dietEnum = z.enum(ALLOWED_DIETS);

const signupSchema = z.object({
  name: z.string().trim().min(1).max(80).default("Twiggy Foodie"),
  email: z.string().trim().email().max(120),
  password: z.string().min(6).max(100),
  city: z.string().trim().min(1).max(60).default("Bengaluru"),
  address: z.string().trim().min(1).max(200).optional(),
  lat: z.number().finite().min(-90).max(90).optional(),
  lng: z.number().finite().min(-180).max(180).optional(),
  diet: dietEnum.default("veg"),
  allergens: z.array(z.string()).default([]),
  budget: z.number().finite().positive().max(100000).default(500)
});

const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1)
});

const evalTokenSchema = z.object({
  diet: dietEnum,
  allergens: z.array(z.string()).default([]),
  city: z.string().trim().min(1).max(60),
  budget: z.number().finite().positive().max(100000).default(500),
  address: z.string().trim().min(1).max(200).optional(),
  lat: z.number().finite().min(-90).max(90).optional(),
  lng: z.number().finite().min(-180).max(180).optional(),
  name: z.string().trim().min(1).max(80).optional()
});

const updateProfileSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  city: z.string().trim().min(1).max(60).optional(),
  address: z.string().trim().min(1).max(200).optional(),
  lat: z.number().finite().min(-90).max(90).optional(),
  lng: z.number().finite().min(-180).max(180).optional(),
  diet: dietEnum.optional(),
  allergens: z.array(z.string()).optional(),
  budget: z.number().finite().positive().max(100000).optional()
});

function issueToken(user) {
  return jwt.sign(
    {
      userId: user.userId,
      diet: user.diet,
      allergens: user.allergens,
      city: user.city,
      address: user.address,
      lat: user.lat,
      lng: user.lng,
      budget: user.budget,
      isEvalUser: Boolean(user.isEvalUser)
    },
    process.env.JWT_SECRET,
    { expiresIn: "7d" }
  );
}

// Required automated-test contract:
// POST /api/eval/token -> {"token": "...", "profile": {...}}
router.post("/eval/token", (req, res) => {
  const parsed = evalTokenSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({
      success: false,
      code: "VALIDATION_ERROR",
      message: "Invalid eval profile payload.",
      issues: parsed.error.issues
    });
  }

  const { diet, allergens, city, budget, address, lat, lng, name } = parsed.data;
  const center = getCityCenter(city);
  const userId = crypto.randomUUID();

  const user = {
    userId,
    name: name || `Eval User (${diet})`,
    email: null,
    passwordHash: null,
    diet,
    allergens: normalizeAllergenList(allergens),
    city,
    address: address || center.defaultAddress,
    lat: lat ?? center.lat,
    lng: lng ?? center.lng,
    budget,
    isEvalUser: true,
    createdAt: new Date().toISOString()
  };

  saveUser(user);
  const token = issueToken(user);

  return res.status(201).json({
    success: true,
    token,
    profile: publicUser(user)
  });
});

router.post("/auth/signup", async (req, res) => {
  try {
    const parsed = signupSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        code: "VALIDATION_ERROR",
        message: "Please check your signup details.",
        issues: parsed.error.issues
      });
    }

    const data = parsed.data;
    if (getUserByEmail(data.email)) {
      return res.status(409).json({
        success: false,
        code: "EMAIL_EXISTS",
        message: "An account with this email already exists."
      });
    }

    const center = getCityCenter(data.city);
    const passwordHash = await bcrypt.hash(data.password, 10);

    const user = {
      userId: crypto.randomUUID(),
      name: data.name,
      email: data.email.toLowerCase(),
      passwordHash,
      diet: data.diet,
      allergens: normalizeAllergenList(data.allergens),
      city: data.city,
      address: data.address || center.defaultAddress,
      lat: data.lat ?? center.lat,
      lng: data.lng ?? center.lng,
      budget: data.budget,
      isEvalUser: false,
      createdAt: new Date().toISOString()
    };

    saveUser(user);
    const token = issueToken(user);

    return res.status(201).json({
      success: true,
      token,
      profile: publicUser(user)
    });
  } catch (err) {
    console.error("Signup error:", err);
    return res.status(500).json({
      success: false,
      message: "Failed to create account."
    });
  }
});

router.post("/auth/login", async (req, res) => {
  try {
    const parsed = loginSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        code: "VALIDATION_ERROR",
        message: "Valid email and password are required."
      });
    }

    const user = getUserByEmail(parsed.data.email);
    if (!user || !user.passwordHash) {
      return res.status(401).json({
        success: false,
        code: "INVALID_CREDENTIALS",
        message: "Invalid email or password."
      });
    }

    const ok = await bcrypt.compare(parsed.data.password, user.passwordHash);
    if (!ok) {
      return res.status(401).json({
        success: false,
        code: "INVALID_CREDENTIALS",
        message: "Invalid email or password."
      });
    }

    const token = issueToken(user);
    return res.json({
      success: true,
      token,
      profile: publicUser(user)
    });
  } catch (err) {
    console.error("Login error:", err);
    return res.status(500).json({
      success: false,
      message: "Failed to sign in."
    });
  }
});

router.get("/profile", authenticateToken, (req, res) => {
  res.json({
    success: true,
    profile: req.user
  });
});

router.put("/profile", authenticateToken, (req, res) => {
  const parsed = updateProfileSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({
      success: false,
      code: "VALIDATION_ERROR",
      message: "Invalid profile update.",
      issues: parsed.error.issues
    });
  }

  const existing = getUserById(req.user.userId) || { ...req.user };
  const updates = parsed.data;
  const cityChanged = updates.city && updates.city !== existing.city;
  const newCenter = cityChanged ? getCityCenter(updates.city) : null;

  const updated = {
    ...existing,
    ...updates,
    allergens:
      updates.allergens !== undefined
        ? normalizeAllergenList(updates.allergens)
        : existing.allergens,
    address:
      updates.address !== undefined
        ? updates.address
        : cityChanged
          ? newCenter.defaultAddress
          : existing.address,
    lat:
      updates.lat !== undefined
        ? updates.lat
        : cityChanged
          ? newCenter.lat
          : existing.lat,
    lng:
      updates.lng !== undefined
        ? updates.lng
        : cityChanged
          ? newCenter.lng
          : existing.lng,
    updatedAt: new Date().toISOString()
  };

  saveUser(updated);
  const token = issueToken(updated);

  return res.json({
    success: true,
    token,
    profile: publicUser(updated)
  });
});

// G2: Preference memory derived from past non-cancelled orders
router.get("/profile/preferences", authenticateToken, (req, res) => {
  const pastOrders = getOrdersByUser(req.user.userId).filter(
    o => o.status !== "CANCELLED"
  );

  const restCounts = new Map();
  const dishCounts = new Map();

  for (const order of pastOrders) {
    const rest = restaurantsById.get(order.restaurantId);
    const restEntry = restCounts.get(order.restaurantId) || {
      restaurantId: order.restaurantId,
      name: rest ? rest.name : order.restaurantId,
      cuisine: rest ? rest.cuisine : "",
      orderCount: 0,
      lastOrderedAt: order.createdAt,
      usualItems: order.items
    };
    restEntry.orderCount += 1;
    restCounts.set(order.restaurantId, restEntry);

    for (const item of order.items || []) {
      const dEntry = dishCounts.get(item.dishId) || {
        dishId: item.dishId,
        name: item.name,
        restaurantId: order.restaurantId,
        price: item.price,
        totalQty: 0
      };
      dEntry.totalQty += item.quantity;
      dishCounts.set(item.dishId, dEntry);
    }
  }

  const favoriteRestaurants = [...restCounts.values()]
    .sort((a, b) => b.orderCount - a.orderCount)
    .slice(0, 5);

  const topDishes = [...dishCounts.values()]
    .sort((a, b) => b.totalQty - a.totalQty)
    .slice(0, 5);

  const usualOrder = favoriteRestaurants[0] || null;

  res.json({
    success: true,
    totalOrders: pastOrders.length,
    favoriteRestaurants,
    topDishes,
    usualOrder,
    suggestion: usualOrder
      ? `Your usual from ${usualOrder.name}? (${usualOrder.usualItems.map(i => `${i.quantity}x ${i.name}`).join(", ")})`
      : null
  });
});

module.exports = router;
