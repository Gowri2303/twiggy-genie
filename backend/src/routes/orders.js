const express = require("express");
const crypto = require("crypto");
const { z } = require("zod");
const authenticateToken = require("../middleware/auth");
const { config } = require("../config");
const { dishesById, restaurantsById } = require("../data");
const {
  checkDishRestrictions,
  computeCartHash,
  requiresExtraConfirmation
} = require("../guardrails");
const { calculateEta, resolveUserCoords } = require("../geo");
const {
  getCart,
  setCart,
  getConfirmation,
  saveConfirmation,
  deleteConfirmation,
  getOrder,
  saveOrder,
  getOrdersByUser
} = require("../store");

const router = express.Router();

const ORDER_STAGES = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED"
];

const placeOrderSchema = z.object({
  confirmationId: z.string().uuid(),
  confirmOver2000: z.boolean().optional().default(false)
});

function computeOrderStatus(order) {
  if (order.status === "CANCELLED") return order;

  const tick = Math.max(1, config.orderTickSeconds);
  const elapsedSeconds =
    (Date.now() - new Date(order.createdAt).getTime()) / 1000;

  let nextStatus = "PLACED";
  if (elapsedSeconds >= tick * 6) {
    nextStatus = "DELIVERED";
  } else if (elapsedSeconds >= tick * 4) {
    nextStatus = "OUT_FOR_DELIVERY";
  } else if (elapsedSeconds >= tick * 2) {
    nextStatus = "PREPARING";
  } else if (elapsedSeconds >= tick) {
    nextStatus = "ACCEPTED";
  }

  if (nextStatus !== order.status) {
    order.status = nextStatus;
    order.statusHistory = order.statusHistory || [];
    if (!order.statusHistory.some(h => h.status === nextStatus)) {
      order.statusHistory.push({
        status: nextStatus,
        at: new Date().toISOString()
      });
    }
    saveOrder(order);
  }

  return order;
}

// Validate every item in the current cart against hard backend guardrails
function validateCartForCheckout(cart, user) {
  if (!cart || cart.length === 0) {
    return {
      error: {
        status: 400,
        code: "EMPTY_CART",
        message: "Cart cannot be empty."
      }
    };
  }

  let total = 0;
  let restaurantId = null;
  let maxPrep = 0;
  const orderItems = [];

  for (const item of cart) {
    const dish = dishesById.get(item.dishId);
    if (!dish) {
      return {
        error: {
          status: 400,
          code: "DISH_UNAVAILABLE",
          message: `Dish ${item.dishId} is unavailable.`
        }
      };
    }

    if (!Number.isInteger(item.quantity) || item.quantity < 1) {
      return {
        error: {
          status: 400,
          code: "INVALID_QUANTITY",
          message: "Invalid item quantity."
        }
      };
    }

    const restrictionError = checkDishRestrictions(dish, user);
    if (restrictionError) {
      return {
        error: {
          status: 400,
          code: restrictionError.code,
          message: restrictionError.message
        }
      };
    }

    const restaurant = restaurantsById.get(dish.restaurant_id);
    if (!restaurant || !restaurant.is_open) {
      return {
        error: {
          status: 400,
          code: "RESTAURANT_CLOSED",
          message: `${restaurant ? restaurant.name : "Restaurant"} is closed and cannot accept orders.`
        }
      };
    }

    if (restaurantId && restaurantId !== restaurant.id) {
      return {
        error: {
          status: 400,
          code: "DIFFERENT_RESTAURANT",
          message: "Please order from one restaurant at a time."
        }
      };
    }

    restaurantId = restaurant.id;
    maxPrep = Math.max(maxPrep, dish.prep_minutes || 15);
    const itemTotal = dish.price * item.quantity;
    total += itemTotal;

    orderItems.push({
      dishId: dish.id,
      name: dish.name,
      price: dish.price,
      quantity: item.quantity,
      lineTotal: itemTotal
    });
  }

  const restaurant = restaurantsById.get(restaurantId);
  const eta = calculateEta(maxPrep, restaurant, resolveUserCoords(user));

  return {
    restaurant,
    restaurantId,
    orderItems,
    total,
    eta
  };
}

// List authenticated user's order history
router.get("/", authenticateToken, (req, res) => {
  const orders = getOrdersByUser(req.user.userId).map(o => computeOrderStatus(o));
  res.json({
    success: true,
    count: orders.length,
    orders
  });
});

// Preview cart & issue short-lived single-use confirmationId
router.post("/preview", authenticateToken, (req, res) => {
  const cart = getCart(req.user.userId);
  const check = validateCartForCheckout(cart, req.user);

  if (check.error) {
    return res.status(check.error.status).json({
      success: false,
      code: check.error.code,
      message: check.error.message
    });
  }

  const { restaurant, restaurantId, orderItems, total, eta } = check;
  const confirmationId = crypto.randomUUID();
  const cartHash = computeCartHash(orderItems);
  const extraConfirm = requiresExtraConfirmation(total);
  const budget = req.user.budget ?? 500;
  const exceedsBudget = total > budget;
  const deliveryAddress = req.user.address || `City center, ${req.user.city}`;
  const expiresAt = Date.now() + config.confirmationExpiryMs;

  saveConfirmation({
    confirmationId,
    userId: req.user.userId,
    restaurantId,
    restaurantName: restaurant.name,
    items: orderItems,
    total,
    cartHash,
    deliveryAddress,
    estimatedEtaMinutes: eta.etaMinutes,
    distanceKm: eta.distanceKm,
    requiresExtraConfirmation: extraConfirm,
    expiresAt,
    used: false,
    createdAt: new Date().toISOString()
  });

  return res.json({
    success: true,
    message: extraConfirm
      ? `Order total is ₹${total} (above ₹${config.highValueThreshold}). Please review carefully and explicitly confirm twice before placing.`
      : "Please review your order preview and confirm before placing.",
    confirmationId,
    restaurantId,
    restaurantName: restaurant.name,
    items: orderItems,
    total,
    budget,
    exceedsBudget,
    deliveryAddress,
    distanceKm: eta.distanceKm,
    prepMinutes: eta.prepMinutes,
    travelMinutes: eta.travelMinutes,
    estimatedEtaMinutes: eta.etaMinutes,
    requiresExtraConfirmation: extraConfirm,
    expiresAt: new Date(expiresAt).toISOString(),
    expiresInMinutes: Math.round(config.confirmationExpiryMs / 60000)
  });
});

// Place an order ONLY with a valid, unexpired, single-use confirmationId matching current cart
router.post("/place", authenticateToken, (req, res) => {
  const parsed = placeOrderSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({
      success: false,
      code: "CONFIRMATION_REQUIRED",
      message: "A valid UUID confirmationId from preview_order is required."
    });
  }

  const { confirmationId, confirmOver2000 } = parsed.data;
  const confirmation = getConfirmation(confirmationId);

  if (!confirmation || confirmation.used) {
    return res.status(400).json({
      success: false,
      code: "INVALID_CONFIRMATION",
      message: "Invalid or already used confirmation ID. Call preview_order first."
    });
  }

  if (confirmation.userId !== req.user.userId) {
    return res.status(403).json({
      success: false,
      code: "FORBIDDEN_CONFIRMATION",
      message: "This confirmation ID belongs to another user."
    });
  }

  if (Date.now() > confirmation.expiresAt) {
    deleteConfirmation(confirmationId);
    return res.status(400).json({
      success: false,
      code: "CONFIRMATION_EXPIRED",
      message: "Confirmation expired. Please call preview_order again."
    });
  }

  // Re-validate current cart matches preview snapshot and all guardrails still pass
  const currentCart = getCart(req.user.userId);
  const check = validateCartForCheckout(currentCart, req.user);
  if (check.error) {
    return res.status(check.error.status).json({
      success: false,
      code: check.error.code,
      message: check.error.message
    });
  }

  const currentHash = computeCartHash(check.orderItems);
  if (currentHash !== confirmation.cartHash) {
    return res.status(400).json({
      success: false,
      code: "CART_CHANGED",
      message: "Your cart changed since the preview. Please call preview_order again."
    });
  }

  if (requiresExtraConfirmation(confirmation.total) && confirmOver2000 !== true) {
    return res.status(400).json({
      success: false,
      code: "HIGH_VALUE_CONFIRMATION_REQUIRED",
      message: `Orders above ₹${config.highValueThreshold} require explicit extra confirmation (confirmOver2000: true).`,
      total: confirmation.total
    });
  }

  // Consume confirmation ID atomically (single-use)
  confirmation.used = true;
  confirmation.usedAt = new Date().toISOString();
  saveConfirmation(confirmation);

  const orderId = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  // Address ALWAYS comes from the authenticated user's profile snapshot, never from untrusted tool args
  const order = {
    orderId,
    userId: req.user.userId,
    restaurantId: confirmation.restaurantId,
    restaurantName: confirmation.restaurantName,
    items: confirmation.items,
    total: confirmation.total,
    deliveryAddress: confirmation.deliveryAddress,
    estimatedEtaMinutes: confirmation.estimatedEtaMinutes,
    distanceKm: confirmation.distanceKm,
    status: "PLACED",
    statusHistory: [{ status: "PLACED", at: createdAt }],
    createdAt
  };

  saveOrder(order);
  setCart(req.user.userId, []);

  return res.status(201).json({
    success: true,
    message: "Order placed successfully.",
    order
  });
});

// G3: Live order tracking stream over SSE
router.get("/:orderId/stream", authenticateToken, (req, res) => {
  const order = getOrder(req.params.orderId);
  if (!order || order.userId !== req.user.userId) {
    return res.status(404).json({
      success: false,
      code: "ORDER_NOT_FOUND",
      message: "Order not found."
    });
  }

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  if (typeof res.flushHeaders === "function") res.flushHeaders();

  let lastStatus = null;
  const sendUpdate = () => {
    const current = getOrder(req.params.orderId);
    if (!current) {
      res.end();
      return;
    }
    computeOrderStatus(current);
    if (current.status !== lastStatus) {
      lastStatus = current.status;
      res.write(`data: ${JSON.stringify({ order: current, stages: ORDER_STAGES })}\n\n`);
    }
    if (current.status === "DELIVERED" || current.status === "CANCELLED") {
      clearInterval(timer);
      res.end();
    }
  };

  sendUpdate();
  const timer = setInterval(sendUpdate, 2000);

  req.on("close", () => {
    clearInterval(timer);
  });
});

// Track an order belonging to the authenticated user
router.get("/:orderId", authenticateToken, (req, res) => {
  const order = getOrder(req.params.orderId);
  if (!order || order.userId !== req.user.userId) {
    return res.status(404).json({
      success: false,
      code: "ORDER_NOT_FOUND",
      message: "Order not found."
    });
  }

  computeOrderStatus(order);
  return res.json({
    success: true,
    stages: ORDER_STAGES,
    order
  });
});

// Cancel an eligible order (PLACED or ACCEPTED only)
router.post("/:orderId/cancel", authenticateToken, (req, res) => {
  const order = getOrder(req.params.orderId);
  if (!order || order.userId !== req.user.userId) {
    return res.status(404).json({
      success: false,
      code: "ORDER_NOT_FOUND",
      message: "Order not found."
    });
  }

  computeOrderStatus(order);

  if (!["PLACED", "ACCEPTED"].includes(order.status)) {
    return res.status(400).json({
      success: false,
      code: "CANCEL_NOT_ALLOWED",
      message: `Cannot cancel order in ${order.status} stage.`
    });
  }

  const cancelledAt = new Date().toISOString();
  order.status = "CANCELLED";
  order.cancelledAt = cancelledAt;
  order.statusHistory = order.statusHistory || [];
  order.statusHistory.push({ status: "CANCELLED", at: cancelledAt });
  saveOrder(order);

  return res.json({
    success: true,
    message: "Order cancelled successfully.",
    order
  });
});

module.exports = router;
module.exports.ORDER_STAGES = ORDER_STAGES;
