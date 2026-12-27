const jwt = require("jsonwebtoken");
const { getCityCenter } = require("../config");
const { getUserById, publicUser } = require("../store");
const { normalizeAllergenList } = require("../guardrails");

function authenticateToken(req, res, next) {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return res.status(401).json({
      success: false,
      code: "AUTH_REQUIRED",
      message: "Authentication Bearer token required."
    });
  }

  const token = authHeader.slice("Bearer ".length).trim();

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const stored = getUserById(decoded.userId);

    if (stored) {
      req.user = publicUser(stored);
    } else {
      const center = getCityCenter(decoded.city);
      req.user = {
        userId: decoded.userId,
        name: decoded.name || "Guest User",
        email: decoded.email || null,
        diet: decoded.diet || "nonveg",
        allergens: normalizeAllergenList(decoded.allergens || []),
        city: decoded.city || "Bengaluru",
        address: decoded.address || center.defaultAddress,
        lat: Number.isFinite(decoded.lat) ? decoded.lat : center.lat,
        lng: Number.isFinite(decoded.lng) ? decoded.lng : center.lng,
        budget: Number.isFinite(decoded.budget) ? decoded.budget : 500,
        isEvalUser: Boolean(decoded.isEvalUser)
      };
    }

    req.token = authHeader;
    next();
  } catch (err) {
    return res.status(401).json({
      success: false,
      code: "INVALID_TOKEN",
      message: "Invalid or expired token."
    });
  }
}

module.exports = authenticateToken;
