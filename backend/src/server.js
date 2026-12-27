require("dotenv").config();
const express = require("express");
const cors = require("cors");

const { config } = require("./config");
const authRoutes = require("./routes/auth");
const catalogRoutes = require("./routes/catalog");
const cartRoutes = require("./routes/cart");
const orderRoutes = require("./routes/orders");
const chatRoutes = require("./routes/chat");

if (!process.env.JWT_SECRET) {
  throw new Error("JWT_SECRET is missing. Check backend/.env");
}

function createApp() {
  const app = express();

  app.use(cors());
  app.use(express.json({ limit: "1mb" }));

  // Health check
  app.get("/api/health", (req, res) => {
    res.json({
      success: true,
      service: "Twiggy Genie Commerce API",
      message: "Twiggy Genie API is running!"
    });
  });

  // Routes
  app.use("/api", authRoutes);
  app.use("/api", catalogRoutes);
  app.use("/api/cart", cartRoutes);
  app.use("/api/orders", orderRoutes);
  app.use("/api/chat", chatRoutes);

  // 404 fallback
  app.use((req, res) => {
    res.status(404).json({
      success: false,
      code: "NOT_FOUND",
      message: `Route ${req.method} ${req.path} not found.`
    });
  });

  // Error handler
  app.use((err, req, res, _next) => {
    console.error("Unhandled API error:", err);
    res.status(500).json({
      success: false,
      code: "INTERNAL_ERROR",
      message: "Internal server error."
    });
  });

  return app;
}

if (require.main === module) {
  const app = createApp();
  app.listen(config.port, () => {
    console.log(`Twiggy Genie API running at http://localhost:${config.port}`);
  });
}

module.exports = { createApp };
