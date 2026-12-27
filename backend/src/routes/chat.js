const express = require("express");
const { z } = require("zod");
const authenticateToken = require("../middleware/auth");
const { runGenieTurn, resetSession, getSession, selectAgentMode } = require("../agent/genieAgent");

const router = express.Router();

const chatSchema = z.object({
  message: z.string().trim().min(1).max(1000),
  sessionId: z.string().trim().min(1).max(80).default("default")
});

// Status endpoint so frontend/evals know whether LLM or deterministic planner is active
router.get("/status", (req, res) => {
  res.json({
    success: true,
    mode: selectAgentMode()
  });
});

// Standard JSON chat endpoint (used by evals / REST clients)
router.post("/", authenticateToken, async (req, res) => {
  const parsed = chatSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({
      success: false,
      code: "VALIDATION_ERROR",
      message: "Message is required (1-1000 chars)."
    });
  }

  try {
    const result = await runGenieTurn({
      authHeader: req.token,
      profile: req.user,
      sessionId: parsed.data.sessionId,
      message: parsed.data.message
    });
    return res.json({ success: true, ...result });
  } catch (err) {
    console.error("Chat error:", err);
    return res.status(500).json({
      success: false,
      code: "AGENT_ERROR",
      message: err.message || "Failed to process chat turn."
    });
  }
});

// G1: Streaming SSE chat endpoint with live tool-call trace + streamed reply
router.post("/stream", authenticateToken, async (req, res) => {
  const parsed = chatSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({
      success: false,
      code: "VALIDATION_ERROR",
      message: "Message is required (1-1000 chars)."
    });
  }

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  if (typeof res.flushHeaders === "function") res.flushHeaders();

  const emit = (event, data) => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  try {
    const result = await runGenieTurn({
      authHeader: req.token,
      profile: req.user,
      sessionId: parsed.data.sessionId,
      message: parsed.data.message,
      emit
    });

    if (result.cart) emit("cart", result.cart);
    if (result.placedOrder) emit("order", result.placedOrder);
    else if (result.activeOrder) emit("order", result.activeOrder);

    emit("done", {
      sessionId: result.sessionId,
      mode: result.mode,
      model: result.model,
      usage: result.usage,
      toolCallCount: result.toolCallCount,
      latencyMs: result.latencyMs,
      pendingStage: result.pendingStage,
      pendingRequiresOver2000: result.pendingRequiresOver2000
    });
  } catch (err) {
    console.error("Stream chat error:", err);
    emit("error", { message: err.message || "Streaming error" });
  } finally {
    res.end();
  }
});

router.get("/history", authenticateToken, (req, res) => {
  const sessionId = String(req.query.sessionId || "default");
  const session = getSession(req.user.userId, sessionId);
  res.json({
    success: true,
    sessionId,
    messages: session.messages || [],
    pendingStage: session.pendingStage,
    pendingRequiresOver2000: session.pendingRequiresOver2000,
    activeOrderId: session.activeOrderId
  });
});

router.post("/reset", authenticateToken, (req, res) => {
  const sessionId = String(req.body?.sessionId || "default");
  resetSession(req.user.userId, sessionId);
  res.json({ success: true, message: "Chat session reset." });
});

module.exports = router;
