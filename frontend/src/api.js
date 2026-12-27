const API_BASE = import.meta.env.VITE_API_URL || "";

async function request(path, { token, method = "GET", body } = {}) {
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.message || `HTTP ${res.status}`);
    err.status = res.status;
    err.code = data.code;
    throw err;
  }
  return data;
}

export const api = {
  agentStatus: () => request("/api/chat/status"),
  signup: body => request("/api/auth/signup", { method: "POST", body }),
  login: body => request("/api/auth/login", { method: "POST", body }),
  evalToken: body => request("/api/eval/token", { method: "POST", body }),
  getProfile: token => request("/api/profile", { token }),
  updateProfile: (token, body) => request("/api/profile", { token, method: "PUT", body }),
  getPreferences: token => request("/api/profile/preferences", { token }),
  getCart: token => request("/api/cart", { token }),
  updateCartItem: (token, dishId, quantity) =>
    request(`/api/cart/${encodeURIComponent(dishId)}`, { token, method: "PATCH", body: { quantity } }),
  removeCartItem: (token, dishId) =>
    request(`/api/cart/${encodeURIComponent(dishId)}`, { token, method: "DELETE" }),
  clearCart: token => request("/api/cart", { token, method: "DELETE" }),
  previewOrder: token => request("/api/orders/preview", { token, method: "POST", body: {} }),
  placeOrder: (token, confirmationId, confirmOver2000 = false) =>
    request("/api/orders/place", {
      token,
      method: "POST",
      body: { confirmationId, confirmOver2000 }
    }),
  listOrders: token => request("/api/orders", { token }),
  cancelOrder: (token, orderId) =>
    request(`/api/orders/${encodeURIComponent(orderId)}/cancel`, { token, method: "POST", body: {} }),
  resetChat: (token, sessionId) =>
    request("/api/chat/reset", { token, method: "POST", body: { sessionId } })
};

export async function streamChat({ token, sessionId, message, onEvent }) {
  const res = await fetch(`${API_BASE}/api/chat/stream`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ sessionId, message })
  });

  if (!res.ok || !res.body) {
    const errData = await res.json().catch(() => ({}));
    throw new Error(errData.message || `Stream failed (HTTP ${res.status})`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const parts = buffer.split("\n\n");
    buffer = parts.pop() || "";

    for (const part of parts) {
      let event = "message";
      let dataLine = "";
      for (const line of part.split("\n")) {
        if (line.startsWith("event:")) event = line.slice(6).trim();
        if (line.startsWith("data:")) dataLine += line.slice(5).trim();
      }
      if (dataLine) {
        try {
          onEvent(event, JSON.parse(dataLine));
        } catch {
          onEvent(event, { text: dataLine });
        }
      }
    }
  }
}

export async function streamOrderStatus({ token, orderId, onUpdate, signal }) {
  const res = await fetch(`${API_BASE}/api/orders/${encodeURIComponent(orderId)}/stream`, {
    headers: { Authorization: `Bearer ${token}` },
    signal
  });
  if (!res.ok || !res.body) return;

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split("\n\n");
    buffer = parts.pop() || "";
    for (const part of parts) {
      const dataLine = part
        .split("\n")
        .find(l => l.startsWith("data:"))
        ?.slice(5)
        .trim();
      if (dataLine) {
        try {
          onUpdate(JSON.parse(dataLine));
        } catch {
          // ignore malformed SSE chunk
        }
      }
    }
  }
}
