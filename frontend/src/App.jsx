import React, { useEffect, useRef, useState } from "react";
import { api, streamChat, streamOrderStatus } from "./api.js";
import ToolTrace from "./components/ToolTrace.jsx";
import OrderTracker from "./components/OrderTracker.jsx";
import AuthModal from "./components/AuthModal.jsx";

const QUICK_PROMPTS = [
  "order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian",
  "get me a light jain lunch",
  "I want prawn curry",
  "something nice",
  "order 10 paneer biryanis for the office",
  "order from Spice House 7, whatever they recommend"
];

function renderSimpleMarkdown(text) {
  return String(text || "")
    .split("\n")
    .map((line, i) => {
      const html = line
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
        .replace(/`([^`]+)`/g, "<code>$1</code>");
      return <p key={i} className={line.startsWith("- ") ? "md-li" : "md-p"} dangerouslySetInnerHTML={{ __html: html || "&nbsp;" }} />;
    });
}

export default function App() {
  const [token, setToken] = useState(() => localStorage.getItem("tg_token") || "");
  const [profile, setProfile] = useState(null);
  const [agentMode, setAgentMode] = useState("...");
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [sessionId, setSessionId] = useState(() => `sess-${Date.now()}`);
  const [messages, setMessages] = useState([
    {
      role: "assistant",
      content:
        "Hi! I'm **Twiggy Genie** — your MCP-powered food ordering assistant.\nTell me what you're craving, your budget, spice level, or ETA. I enforce your diet & allergen guardrails in code and always preview your cart before ordering.",
      toolCalls: []
    }
  ]);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [cart, setCart] = useState({ items: [], total: 0, itemCount: 0, budget: 500 });
  const [preferences, setPreferences] = useState(null);
  const [ordersById, setOrdersById] = useState({});
  const [previewModal, setPreviewModal] = useState(null);
  const [over2000Checked, setOver2000Checked] = useState(false);
  const [toast, setToast] = useState("");

  const chatEndRef = useRef(null);
  const orderStreamsRef = useRef({});

  useEffect(() => {
    api.agentStatus().then(r => setAgentMode(r.mode)).catch(() => setAgentMode("offline"));
  }, []);

  useEffect(() => {
    if (!token) {
      setShowAuthModal(true);
      return;
    }
    Promise.all([api.getProfile(token), api.getCart(token), api.getPreferences(token)])
      .then(([p, c, pref]) => {
        setProfile(p.profile);
        setCart(c);
        setPreferences(pref);
      })
      .catch(() => {
        localStorage.removeItem("tg_token");
        setToken("");
        setProfile(null);
        setShowAuthModal(true);
      });
  }, [token]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, streaming]);

  useEffect(() => {
    return () => {
      Object.values(orderStreamsRef.current).forEach(ctrl => ctrl.abort());
    };
  }, []);

  function showNotice(msg) {
    setToast(msg);
    setTimeout(() => setToast(""), 3500);
  }

  function watchOrderStream(orderId) {
    if (!token || !orderId || orderStreamsRef.current[orderId]) return;
    const ctrl = new AbortController();
    orderStreamsRef.current[orderId] = ctrl;
    streamOrderStatus({
      token,
      orderId,
      signal: ctrl.signal,
      onUpdate: payload => {
        if (payload?.order) {
          setOrdersById(prev => ({ ...prev, [payload.order.orderId]: payload.order }));
          if (["DELIVERED", "CANCELLED"].includes(payload.order.status)) {
            ctrl.abort();
            delete orderStreamsRef.current[orderId];
          }
        }
      }
    }).catch(() => {});
  }

  async function refreshSideState() {
    if (!token) return;
    try {
      const [c, pref] = await Promise.all([api.getCart(token), api.getPreferences(token)]);
      setCart(c);
      setPreferences(pref);
    } catch {
      // ignore transient error
    }
  }

  function handleAuthenticated(newToken, newProfile) {
    localStorage.setItem("tg_token", newToken);
    setToken(newToken);
    setProfile(newProfile);
    setShowAuthModal(false);
    refreshSideState();
    showNotice(`Signed in as ${newProfile.name} (${newProfile.diet}, ${newProfile.city})`);
  }

  function handleLogout() {
    localStorage.removeItem("tg_token");
    setToken("");
    setProfile(null);
    setCart({ items: [], total: 0, itemCount: 0, budget: 500 });
    setOrdersById({});
    setShowAuthModal(true);
  }

  async function handleSend(rawText) {
    const text = String(rawText ?? input).trim();
    if (!text || streaming || !token) return;
    setInput("");
    setStreaming(true);

    const assistantIdx = messages.length + 1;
    setMessages(prev => [
      ...prev,
      { role: "user", content: text },
      { role: "assistant", content: "", toolCalls: [] }
    ]);

    try {
      await streamChat({
        token,
        sessionId,
        message: text,
        onEvent: (event, data) => {
          if (event === "tool") {
            setMessages(prev =>
              prev.map((m, i) =>
                i === assistantIdx ? { ...m, toolCalls: [...(m.toolCalls || []), data] } : m
              )
            );
          } else if (event === "token") {
            setMessages(prev =>
              prev.map((m, i) =>
                i === assistantIdx ? { ...m, content: (m.content || "") + (data.text || "") } : m
              )
            );
          } else if (event === "cart") {
            setCart(data);
          } else if (event === "order" && data?.orderId) {
            setOrdersById(prev => ({ ...prev, [data.orderId]: data }));
            setMessages(prev =>
              prev.map((m, i) =>
                i === assistantIdx ? { ...m, orderId: data.orderId } : m
              )
            );
            watchOrderStream(data.orderId);
          } else if (event === "done") {
            setMessages(prev =>
              prev.map((m, i) =>
                i === assistantIdx ? { ...m, meta: data } : m
              )
            );
          } else if (event === "error") {
            setMessages(prev =>
              prev.map((m, i) =>
                i === assistantIdx ? { ...m, content: `⚠️ ${data.message || "Error"}` } : m
              )
            );
          }
        }
      });
    } catch (err) {
      setMessages(prev =>
        prev.map((m, i) =>
          i === assistantIdx ? { ...m, content: `⚠️ ${err.message}` } : m
        )
      );
    } finally {
      setStreaming(false);
      refreshSideState();
    }
  }

  async function handleNewChat() {
    if (token) await api.resetChat(token, sessionId).catch(() => {});
    setSessionId(`sess-${Date.now()}`);
    setMessages([
      {
        role: "assistant",
        content: "Started a fresh conversation! What would you like to order?",
        toolCalls: []
      }
    ]);
  }

  async function handleCartQty(dishId, nextQty) {
    try {
      const updated = await api.updateCartItem(token, dishId, nextQty);
      setCart(updated);
    } catch (err) {
      showNotice(err.message);
    }
  }

  async function handleClearCart() {
    try {
      const updated = await api.clearCart(token);
      setCart(updated);
    } catch (err) {
      showNotice(err.message);
    }
  }

  async function handleOpenPreview() {
    try {
      const preview = await api.previewOrder(token);
      setOver2000Checked(false);
      setPreviewModal(preview);
    } catch (err) {
      showNotice(err.message);
    }
  }

  async function handleConfirmOrder() {
    if (!previewModal) return;
    if (previewModal.requiresExtraConfirmation && !over2000Checked) return;
    try {
      const res = await api.placeOrder(
        token,
        previewModal.confirmationId,
        previewModal.requiresExtraConfirmation && over2000Checked
      );
      setPreviewModal(null);
      setOrdersById(prev => ({ ...prev, [res.order.orderId]: res.order }));
      setMessages(prev => [
        ...prev,
        {
          role: "assistant",
          content: `✅ Order placed from **${res.order.restaurantName}** for **₹${res.order.total}**! Live status updates are streaming below.`,
          orderId: res.order.orderId,
          toolCalls: []
        }
      ]);
      watchOrderStream(res.order.orderId);
      refreshSideState();
    } catch (err) {
      showNotice(err.message);
    }
  }

  async function handleCancelOrder(orderId) {
    try {
      const res = await api.cancelOrder(token, orderId);
      setOrdersById(prev => ({ ...prev, [orderId]: res.order }));
      showNotice("Order cancelled.");
    } catch (err) {
      showNotice(err.message);
    }
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-icon">G</div>
          <div>
            <h1>Twiggy Genie</h1>
            <span className="brand-sub">MCP-Native Food Ordering</span>
          </div>
        </div>

        <div className="topbar-right">
          <span className={`mode-badge mode-${agentMode}`}>
            {agentMode === "llm" ? "LLM + MCP" : "MCP Planner"}
          </span>
          {profile && (
            <button type="button" className="profile-pill" onClick={() => setShowAuthModal(true)}>
              <span>{profile.city}</span>
              <span className="sep">·</span>
              <span>{profile.diet}</span>
              {profile.allergens?.length > 0 && (
                <>
                  <span className="sep">·</span>
                  <span className="allergen-warn">no {profile.allergens.join("/")}</span>
                </>
              )}
              <span className="sep">·</span>
              <span>₹{profile.budget}</span>
            </button>
          )}
          <button type="button" className="btn-ghost" onClick={handleNewChat}>New chat</button>
          {profile && (
            <button type="button" className="btn-ghost" onClick={handleLogout}>Switch user</button>
          )}
        </div>
      </header>

      <main className="workspace">
        <section className="chat-pane">
          <div className="chat-scroll">
            {preferences?.suggestion && (
              <button
                type="button"
                className="usual-banner"
                onClick={() => handleSend("order my usual")}
              >
                <span>★</span>
                <span>{preferences.suggestion}</span>
                <span className="usual-cta">Reorder →</span>
              </button>
            )}

            {messages.map((msg, i) => (
              <div key={i} className={`msg-row ${msg.role}`}>
                <div className="msg-bubble">
                  {msg.role === "assistant" && (
                    <ToolTrace toolCalls={msg.toolCalls} />
                  )}
                  <div className="msg-text">{renderSimpleMarkdown(msg.content)}</div>
                  {msg.orderId && ordersById[msg.orderId] && (
                    <OrderTracker
                      order={ordersById[msg.orderId]}
                      onCancel={handleCancelOrder}
                    />
                  )}
                  {msg.meta && (
                    <div className="msg-meta">
                      {msg.meta.toolCallCount} tools · {msg.meta.latencyMs}ms · {msg.meta.mode}
                    </div>
                  )}
                </div>
              </div>
            ))}

            {streaming && (
              <div className="typing-indicator">Genie is calling MCP tools…</div>
            )}
            <div ref={chatEndRef} />
          </div>

          <div className="quick-prompts">
            {QUICK_PROMPTS.map(p => (
              <button key={p} type="button" className="quick-chip" onClick={() => handleSend(p)} disabled={streaming}>
                {p}
              </button>
            ))}
          </div>

          <form
            className="composer"
            onSubmit={e => {
              e.preventDefault();
              handleSend();
            }}
          >
            <input
              value={input}
              onChange={e => setInput(e.target.value)}
              placeholder='Try: "spicy veg under 300 in 30 min, no peanuts" or "make it two" or "yes"'
              disabled={streaming}
            />
            <button type="submit" className="btn-primary send-btn" disabled={streaming || !input.trim()}>
              Send
            </button>
          </form>
        </section>

        <aside className="cart-pane">
          <div className="cart-head">
            <h2>Live Cart</h2>
            {cart.items?.length > 0 && (
              <button type="button" className="btn-link" onClick={handleClearCart}>Clear</button>
            )}
          </div>

          {cart.restaurantName && (
            <div className="cart-restaurant">
              <strong>{cart.restaurantName}</strong>
              <span>ETA ~{cart.estimatedEtaMinutes ?? "?"} min · {cart.distanceKm ?? "?"} km</span>
            </div>
          )}

          {!cart.items?.length ? (
            <div className="cart-empty">
              <div className="cart-empty-icon">🛒</div>
              <p>Your cart is empty.</p>
              <span className="muted">Ask Genie to find dishes and it will update live here.</span>
            </div>
          ) : (
            <>
              <div className="cart-items">
                {cart.items.map(item => (
                  <div key={item.dishId} className="cart-item">
                    <div>
                      <div className="cart-item-name">{item.name}</div>
                      <div className="cart-item-sub">₹{item.price} each</div>
                    </div>
                    <div className="qty-control">
                      <button type="button" onClick={() => handleCartQty(item.dishId, item.quantity - 1)}>−</button>
                      <span>{item.quantity}</span>
                      <button type="button" onClick={() => handleCartQty(item.dishId, item.quantity + 1)}>+</button>
                    </div>
                  </div>
                ))}
              </div>

              <div className="cart-footer">
                {cart.exceedsBudget && (
                  <div className="warn-box">
                    Over your default budget of ₹{cart.budget}
                  </div>
                )}
                {cart.requiresExtraConfirmation && (
                  <div className="warn-box danger">
                    Over ₹2,000 — requires extra explicit confirmation
                  </div>
                )}

                <div className="cart-total-row">
                  <span>Total</span>
                  <strong>₹{cart.total}</strong>
                </div>

                <button type="button" className="btn-primary full" onClick={handleOpenPreview}>
                  Preview & Confirm Order
                </button>
              </div>
            </>
          )}
        </aside>
      </main>

      {previewModal && (
        <div className="modal-backdrop">
          <div className="modal-card">
            <div className="modal-header">
              <h2>Confirm Order</h2>
              <button type="button" className="icon-btn" onClick={() => setPreviewModal(null)}>✕</button>
            </div>
            <p className="muted">
              <strong>{previewModal.restaurantName}</strong> · ETA ~{previewModal.estimatedEtaMinutes} min · Deliver to {previewModal.deliveryAddress}
            </p>
            <div className="preview-items">
              {previewModal.items.map(i => (
                <div key={i.dishId} className="preview-row">
                  <span>{i.quantity}x {i.name}</span>
                  <span>₹{i.price * i.quantity}</span>
                </div>
              ))}
              <div className="preview-row total">
                <strong>Total</strong>
                <strong>₹{previewModal.total}</strong>
              </div>
            </div>
            <p className="muted tiny">
              Confirmation ID: <code>{previewModal.confirmationId.slice(0, 13)}…</code> (single-use, expires in {previewModal.expiresInMinutes} min)
            </p>
            {previewModal.requiresExtraConfirmation && (
              <label className="checkbox-confirm">
                <input
                  type="checkbox"
                  checked={over2000Checked}
                  onChange={e => setOver2000Checked(e.target.checked)}
                />
                <span>
                  I explicitly confirm placing this high-value order of <strong>₹{previewModal.total}</strong> (above ₹2,000).
                </span>
              </label>
            )}
            <div className="modal-actions">
              <button type="button" className="btn-ghost" onClick={() => setPreviewModal(null)}>Cancel</button>
              <button
                type="button"
                className="btn-primary"
                disabled={previewModal.requiresExtraConfirmation && !over2000Checked}
                onClick={handleConfirmOrder}
              >
                Place Order (₹{previewModal.total})
              </button>
            </div>
          </div>
        </div>
      )}

      {showAuthModal && (
        <AuthModal
          profile={profile}
          token={token}
          onAuthenticated={handleAuthenticated}
          onClose={profile ? () => setShowAuthModal(false) : null}
        />
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
