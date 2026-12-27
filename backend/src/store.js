const fs = require("fs");
const path = require("path");
const { config } = require("./config");

function loadInitialState() {
  try {
    if (fs.existsSync(config.dataStorePath)) {
      const parsed = JSON.parse(fs.readFileSync(config.dataStorePath, "utf8"));
      return {
        users: new Map(Object.entries(parsed.users || {})),
        carts: new Map(Object.entries(parsed.carts || {})),
        confirmations: new Map(Object.entries(parsed.confirmations || {})),
        orders: new Map(Object.entries(parsed.orders || {})),
        sessions: new Map(Object.entries(parsed.sessions || {}))
      };
    }
  } catch (err) {
    console.warn("Could not load persisted store, starting fresh:", err.message);
  }
  return {
    users: new Map(),
    carts: new Map(),
    confirmations: new Map(),
    orders: new Map(),
    sessions: new Map()
  };
}

const state = loadInitialState();

let saveTimer = null;

function flushNow() {
  try {
    const dir = path.dirname(config.dataStorePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const payload = {
      users: Object.fromEntries(state.users),
      carts: Object.fromEntries(state.carts),
      confirmations: Object.fromEntries(state.confirmations),
      orders: Object.fromEntries(state.orders),
      sessions: Object.fromEntries(state.sessions)
    };
    const tmpPath = `${config.dataStorePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), "utf8");
    fs.renameSync(tmpPath, config.dataStorePath);
  } catch (err) {
    console.error("Failed to persist store:", err.message);
  }
}

function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    flushNow();
  }, 50);
  if (typeof saveTimer.unref === "function") {
    saveTimer.unref();
  }
}

function publicUser(user) {
  if (!user) return null;
  const { passwordHash, ...safe } = user;
  return safe;
}

function getUserById(userId) {
  return state.users.get(userId) || null;
}

function getUserByEmail(email) {
  const norm = String(email || "").trim().toLowerCase();
  for (const user of state.users.values()) {
    if (user.email && user.email.toLowerCase() === norm) {
      return user;
    }
  }
  return null;
}

function saveUser(user) {
  state.users.set(user.userId, user);
  scheduleSave();
  return user;
}

function getCart(userId) {
  return state.carts.get(userId) || [];
}

function setCart(userId, items) {
  state.carts.set(userId, items);
  scheduleSave();
  return items;
}

function getConfirmation(confirmationId) {
  return state.confirmations.get(confirmationId) || null;
}

function saveConfirmation(confirmation) {
  state.confirmations.set(confirmation.confirmationId, confirmation);
  scheduleSave();
  return confirmation;
}

function deleteConfirmation(confirmationId) {
  state.confirmations.delete(confirmationId);
  scheduleSave();
}

function getOrder(orderId) {
  return state.orders.get(orderId) || null;
}

function saveOrder(order) {
  state.orders.set(order.orderId, order);
  scheduleSave();
  return order;
}

function getOrdersByUser(userId) {
  const list = [];
  for (const order of state.orders.values()) {
    if (order.userId === userId) list.push(order);
  }
  return list.sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
}

function getSession(userId, sessionId) {
  const key = `${userId}:${sessionId}`;
  return state.sessions.get(key) || {
    sessionId,
    userId,
    messages: [],
    lastRestaurantId: null,
    lastDishIds: [],
    pendingClarification: null,
    pendingConfirmationId: null,
    pendingConfirmationTotal: null,
    pendingRequiresOver2000: false,
    pendingStage: null,
    activeOrderId: null,
    constraints: {},
    updatedAt: new Date().toISOString()
  };
}

function saveSession(session) {
  const key = `${session.userId}:${session.sessionId}`;
  session.updatedAt = new Date().toISOString();
  state.sessions.set(key, session);
  scheduleSave();
  return session;
}

function resetSession(userId, sessionId) {
  const key = `${userId}:${sessionId}`;
  state.sessions.delete(key);
  scheduleSave();
}

module.exports = {
  publicUser,
  getUserById,
  getUserByEmail,
  saveUser,
  getCart,
  setCart,
  getConfirmation,
  saveConfirmation,
  deleteConfirmation,
  getOrder,
  saveOrder,
  getOrdersByUser,
  getSession,
  saveSession,
  resetSession,
  flushNow
};
