const path = require("path");

const CITY_CENTERS = {
  bengaluru: { lat: 12.96801, lng: 77.5871, defaultAddress: "MG Road, Bengaluru" },
  mumbai: { lat: 19.05897, lng: 72.87822, defaultAddress: "Bandra West, Mumbai" },
  delhi: { lat: 28.62248, lng: 77.21457, defaultAddress: "Connaught Place, New Delhi" },
  hyderabad: { lat: 17.38923, lng: 78.48036, defaultAddress: "Jubilee Hills, Hyderabad" },
  pune: { lat: 18.51159, lng: 73.87447, defaultAddress: "Koregaon Park, Pune" },
  chennai: { lat: 13.06893, lng: 80.27467, defaultAddress: "T. Nagar, Chennai" }
};

function getCityCenter(city) {
  const key = String(city || "bengaluru").trim().toLowerCase();
  return CITY_CENTERS[key] || CITY_CENTERS.bengaluru;
}

const config = {
  port: Number(process.env.PORT) || 5000,
  jwtSecret: process.env.JWT_SECRET,
  mcpUrl: process.env.MCP_URL || "http://localhost:5001/mcp",
  dataStorePath:
    process.env.DATA_STORE_PATH ||
    path.join(__dirname, "../data/store.json"),
  confirmationExpiryMs:
    (Number(process.env.CONFIRMATION_EXPIRY_MINUTES) || 5) * 60 * 1000,
  orderTickSeconds: Number(process.env.ORDER_TICK_SECONDS) || 10,
  highValueThreshold: 2000,
  agentMode: (process.env.AGENT_MODE || "auto").toLowerCase(),
  llm: {
    apiKey:
      process.env.LLM_API_KEY ||
      process.env.GROQ_API_KEY ||
      process.env.OPENROUTER_API_KEY ||
      process.env.GEMINI_API_KEY ||
      process.env.OPENAI_API_KEY ||
      "",
    baseUrl:
      process.env.LLM_BASE_URL ||
      (process.env.GROQ_API_KEY
        ? "https://api.groq.com/openai/v1"
        : process.env.OPENROUTER_API_KEY
          ? "https://openrouter.ai/api/v1"
          : process.env.GEMINI_API_KEY
            ? "https://generativelanguage.googleapis.com/v1beta/openai"
            : "https://api.openai.com/v1"),
    model:
      process.env.LLM_MODEL ||
      (process.env.GROQ_API_KEY
        ? "llama-3.3-70b-versatile"
        : process.env.OPENROUTER_API_KEY
          ? "google/gemini-2.0-flash-001"
          : process.env.GEMINI_API_KEY
            ? "gemini-2.0-flash"
            : "gpt-4o-mini")
  }
};

module.exports = {
  config,
  CITY_CENTERS,
  getCityCenter
};
