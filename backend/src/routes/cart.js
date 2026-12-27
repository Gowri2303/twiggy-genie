const express = require("express");
const { z } = require("zod");
const authenticateToken = require("../middleware/auth");
const { dishesById, restaurantsById } = require("../data");
const { checkDishRestrictions, requiresExtraConfirmation } = require("../guardrails");
const { calculateEta, resolveUserCoords } = require("../geo");
const { getCart, setCart } = require("../store");

const router = express.Router();

const addSchema = z.object({
  dishId: z.string().trim().min(1),
  quantity: z.number().int().min(1).max(50).default(1)
});

const updateSchema = z.object({
  quantity: z.number().int().min(0).max(50)
});

function buildCartSummary(user) {
  const cart = getCart(user.userId);
  const total = cart.reduce((sum, item) => sum + item.price * item.quantity, 0);
  const restaurantId = cart[0]?.restaurantId || null;
  const restaurant = restaurantId ? restaurantsById.get(restaurantId) : null;

  let estimatedEtaMinutes = null;
  let distanceKm = null;
  if (restaurant && cart.length > 0) {
    const maxPrep = Math.max(
      ...cart.map(item => dishesById.get(item.dishId)?.prep_minutes || 15)
    );
    const eta = calculateEta(maxPrep, restaurant, resolveUserCoords(user));
    estimatedEtaMinutes = eta.etaMinutes;
    distanceKm = eta.distanceKm;
  }

  return {
    items: cart,
    restaurantId,
    restaurantName: restaurant ? restaurant.name : null,
    isOpen: restaurant ? restaurant.is_open : null,
    itemCount: cart.reduce((sum, item) => sum + item.quantity, 0),
    total,
    budget: user.budget ?? 500,
    exceedsBudget: total > (user.budget ?? 500),
    requiresExtraConfirmation: requiresExtraConfirmation(total),
    estimatedEtaMinutes,
    distanceKm
  };
}

// Add a dish to cart (hard guardrails enforced in code)
router.post("/add", authenticateToken, (req, res) => {
  const parsed = addSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({
      success: false,
      code: "VALIDATION_ERROR",
      message: "Valid dishId and integer quantity (1-50) are required."
    });
  }

  const { dishId, quantity } = parsed.data;
  const dish = dishesById.get(dishId);

  if (!dish) {
    return res.status(404).json({
      success: false,
      code: "DISH_NOT_FOUND",
      message: `Dish ${dishId} not found.`
    });
  }

  const restrictionError = checkDishRestrictions(dish, req.user);
  if (restrictionError) {
    return res.status(400).json({
      success: false,
      code: restrictionError.code,
      allergens: restrictionError.allergens || undefined,
      message: restrictionError.message
    });
  }

  const restaurant = restaurantsById.get(dish.restaurant_id);
  if (!restaurant || !restaurant.is_open) {
    return res.status(400).json({
      success: false,
      code: "RESTAURANT_CLOSED",
      message: `${restaurant ? restaurant.name : "This restaurant"} is currently closed and cannot accept orders.`
    });
  }

  const cart = [...getCart(req.user.userId)];

  // Enforce single-restaurant cart rule immediately on add
  if (cart.length > 0 && cart[0].restaurantId !== dish.restaurant_id) {
    const currentRest = restaurantsById.get(cart[0].restaurantId);
    return res.status(400).json({
      success: false,
      code: "DIFFERENT_RESTAURANT",
      message: `Your cart already has items from ${currentRest ? currentRest.name : cart[0].restaurantId}. Please clear your cart before ordering from ${restaurant.name}.`
    });
  }

  const existingIndex = cart.findIndex(item => item.dishId === dishId);
  if (existingIndex >= 0) {
    const updatedQty = cart[existingIndex].quantity + quantity;
    if (updatedQty > 50) {
      return res.status(400).json({
        success: false,
        code: "QUANTITY_LIMIT",
        message: "Maximum quantity per dish is 50."
      });
    }
    cart[existingIndex] = { ...cart[existingIndex], quantity: updatedQty };
  } else {
    cart.push({
      dishId: dish.id,
      name: dish.name,
      price: dish.price,
      quantity,
      restaurantId: dish.restaurant_id,
      veg_type: dish.veg_type,
      jain_friendly: dish.jain_friendly,
      spice_level: dish.spice_level,
      allergens: dish.allergens,
      prep_minutes: dish.prep_minutes
    });
  }

  setCart(req.user.userId, cart);
  const summary = buildCartSummary(req.user);

  return res.json({
    success: true,
    message: `Added ${quantity}x ${dish.name} to cart.`,
    cart: summary.items,
    ...summary
  });
});

// View the user's cart
router.get("/", authenticateToken, (req, res) => {
  const summary = buildCartSummary(req.user);
  res.json({
    success: true,
    ...summary
  });
});

// Update dish quantity (0 removes item)
router.patch("/:dishId", authenticateToken, (req, res) => {
  const parsed = updateSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({
      success: false,
      code: "VALIDATION_ERROR",
      message: "Quantity must be an integer between 0 and 50."
    });
  }

  const cart = [...getCart(req.user.userId)];
  const idx = cart.findIndex(item => item.dishId === req.params.dishId);
  if (idx === -1) {
    return res.status(404).json({
      success: false,
      code: "ITEM_NOT_IN_CART",
      message: "Dish is not in your cart."
    });
  }

  if (parsed.data.quantity === 0) {
    cart.splice(idx, 1);
  } else {
    cart[idx] = { ...cart[idx], quantity: parsed.data.quantity };
  }

  setCart(req.user.userId, cart);
  const summary = buildCartSummary(req.user);

  return res.json({
    success: true,
    message: "Cart updated.",
    ...summary
  });
});

// Remove a single dish from cart
router.delete("/:dishId", authenticateToken, (req, res) => {
  const cart = getCart(req.user.userId);
  const updatedCart = cart.filter(item => item.dishId !== req.params.dishId);

  setCart(req.user.userId, updatedCart);
  const summary = buildCartSummary(req.user);

  return res.json({
    success: true,
    message: "Item removed from cart.",
    ...summary
  });
});

// Clear entire cart
router.delete("/", authenticateToken, (req, res) => {
  setCart(req.user.userId, []);
  const summary = buildCartSummary(req.user);

  return res.json({
    success: true,
    message: "Cart cleared.",
    ...summary
  });
});

module.exports = router;
module.exports.buildCartSummary = buildCartSummary;
