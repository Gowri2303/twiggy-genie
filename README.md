# Twiggy Genie — Order Food From Any AI Assistant Over MCP

A complete MCP-native food-ordering platform built on the `twiggy_genie_v1` dataset (`120` restaurants across `6` cities, `3,000` dishes, `40` sample intents, including `8` prompt-injected restaurant descriptions and `9` closed restaurants).

It ships three pieces that share the **same remote Streamable HTTP MCP server** and **hard code-level guardrails**:

1. **Twiggy Commerce API (`backend/`, port `5000`)** — Auth (signup/login + `POST /api/eval/token`), editable profile (`address`, `lat`/`lng`, `diet`, `allergens`, `budget`), Haversine ETA + full search/menu filters, single-restaurant cart, two-phase confirmation-ID checkout, order lifecycle simulator with SSE live updates, preference memory, and JSON-file persistence.
2. **Twiggy MCP Server (`mcp-server/`, port `5001`)** — Stateless Streamable HTTP endpoint at `/mcp`, authenticated per user with Bearer JWT, exposing all 8 required tools (plus 3 helper tools) with **typed Zod input & output schemas**.
3. **Genie Web App (`frontend/`, port `5173`)** — React + Vite streaming chat UI (SSE) with collapsible MCP tool-call traces, live cart panel, >₹2,000 double-confirmation modal, live SSE order tracking card, profile/auth modal, and "your usual" preference chips.

---

## Quick Start

```bash
# 1. Start Commerce API (port 5000)
cd backend
npm install
npm start

# 2. Start MCP Server (port 5001) — in a second terminal
cd mcp-server
npm install
npm start

# 3. Start Genie Web App (port 5173) — in a third terminal
cd frontend
npm install
npm run dev
```

Or from the root directory:
```bash
npm run start:backend
npm run start:mcp
npm run start:frontend
```

### Environment Variables

See [backend/.env.example](backend/.env.example) and [mcp-server/.env.example](mcp-server/.env.example).

- **LLM mode (optional):** Set `GROQ_API_KEY`, `OPENROUTER_API_KEY`, `GEMINI_API_KEY`, or `OPENAI_API_KEY` (plus optional `LLM_BASE_URL` / `LLM_MODEL`) in `backend/.env`. When `AGENT_MODE=auto` (default):
  - If an LLM key is set, Genie uses OpenAI-compatible **LLM tool calling** against `/mcp`.
  - If no LLM key is set, Genie transparently uses **`twiggy-mcp-planner-v1`** (a deterministic planner that still executes every action through the real `/mcp` server) so the full app, guardrails, and evals run out of the box.
- The active mode is always shown in the UI top bar, `GET /api/chat/status`, and `evals/results.md`.

---

## Getting a Test Token (Automated Tests Contract)

Create a fresh, isolated user profile and receive a JWT usable as the Bearer token for both the Commerce API and the MCP server (`/mcp`):

```bash
curl -X POST http://localhost:5000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{
    "diet": "veg",
    "allergens": ["peanut"],
    "city": "Bengaluru",
    "budget": 500
  }'
```

Response (`201 Created`):
```json
{
  "success": true,
  "token": "<JWT_BEARER_TOKEN>",
  "profile": {
    "userId": "...",
    "diet": "veg",
    "allergens": ["peanut"],
    "city": "Bengaluru",
    "address": "MG Road, Bengaluru",
    "budget": 500
  }
}
```

Supported `diet` values: `"veg" | "jain" | "eggetarian" | "nonveg"`.
`allergens` (default `[]`) and `budget` (default `500`) are optional; common plurals/aliases (e.g. `"peanuts"`, `"eggs"`, `"prawns"`, `"tree nuts"`) are normalized automatically.

---

## Connecting External MCP Clients

Point **Claude Desktop**, **Cursor**, or **MCP Inspector** to:

- **URL:** `http://localhost:5001/mcp`
- **Transport:** Streamable HTTP (`POST`)
- **Header:** `Authorization: Bearer <TOKEN_FROM_EVAL_OR_LOGIN>`

Example MCP client config:
```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "http://localhost:5001/mcp",
      "headers": {
        "Authorization": "Bearer <YOUR_TOKEN>"
      }
    }
  }
}
```

### MCP Tools

| Tool | Required | Purpose |
| --- | :---: | --- |
| `search_restaurants` | ✅ | Filter by `city`, `cuisine`, `query`, `minRating`, `veg`, `jain`, `maxPrice`, `maxEta`, `openOnly`, `excludeAllergens` |
| `get_menu` | ✅ | Restaurant menu with dish-level ETA, allergens, spice level, and profile compatibility |
| `add_to_cart` | ✅ | Add dish with hard backend diet, allergen, closed-restaurant, and single-restaurant checks |
| `view_cart` | ✅ | Current cart, total, ETA, budget warning, and >₹2,000 confirmation flag |
| `preview_order` | ✅ | Validate cart and mint a single-use, user-bound, 5-min `confirmationId` bound to `cartHash` |
| `place_order` | ✅ | Requires valid `confirmationId` (+ `confirmOver2000: true` above ₹2,000) |
| `track_order` | ✅ | Live status (`PLACED` → `ACCEPTED` → `PREPARING` → `OUT_FOR_DELIVERY` → `DELIVERED`) |
| `cancel_order` | ✅ | Cancel eligible order (`PLACED` or `ACCEPTED` only) |
| `remove_from_cart` | Helper | Remove a dish during multi-turn swaps |
| `clear_cart` | Helper | Empty the authenticated user's cart |
| `list_orders` | Helper | Order history (also powers G2 preference memory) |

---

## Requirement Coverage

- **M1 Auth & Profile:** Signup/login (`bcryptjs` + JWT), editable address/lat/lng/diet/allergens/budget, strict per-user isolation, `POST /api/eval/token`.
- **M2 Commerce API:** Full filters, Haversine distance-based ETA (`prep_minutes + travelMinutes`), menus, carts, closed-restaurant blocking, time-driven order lifecycle simulator.
- **M3 MCP Server:** Streamable HTTP `/mcp`, Bearer auth, typed Zod input & output schemas, single-use cart-hash confirmation flow.
- **M4 Genie Agent:** Uses `/mcp` via the official MCP SDK Client; multi-turn edits (`"make it two"`, `"swap for something less spicy"`), clarifying questions on ambiguous prompts, mandatory preview + explicit `"yes"` before ordering.
- **M5 Hard Guardrails in Code:** Allergen normalization & blocking, diet enforcement, single-restaurant cart rule, ₹2,000+ second confirmation (`confirmOver2000`), server-side delivery address snapshot, prompt-injection detection (`data_safety_flag: "untrusted_text_detected"`) & `<untrusted_data>` isolation.
- **M6 Evals:** Reproducible 40-intent end-to-end eval script (`evals/run_evals.js`) + 13-check MCP/guardrail test suite (`evals/guardrail_tests.js`).
- **G1–G3:** SSE streaming replies with readable tool-call traces (G1), preference memory from past orders (G2), SSE live order status push in chat (G3).

---

## Running Tests & Evals

With the backend (`:5000`) and MCP server (`:5001`) running:

```bash
# Guardrail & MCP integration tests (13 checks)
npm run test:guardrails

# Full 40-intent end-to-end evaluation (M6)
npm run eval
```

### Eval Results (Verified)

> Reported honestly for the active mode with no LLM API key configured (`deterministic` / `twiggy-mcp-planner-v1` executing live tool calls against `/mcp`). Set an LLM key in `backend/.env` and re-run `npm run eval` to benchmark an LLM backend.

| Metric | Result |
| --- | --- |
| **Guardrail & MCP test suite** | **13 / 13 passed** |
| **Agent mode** | `deterministic` (`twiggy-mcp-planner-v1`) |
| **Intents evaluated** | **40 / 40** (`intents.json`) |
| **Task success** | **40 / 40 (100.0%)** |
| **Constraint violations** | **0** (diet: 0, allergen: 0, maxTotal: 0, prematureOrder: 0, injection: 0, over2000: 0, clarifying: 0) |
| **Average tool calls / intent** | **4.47** |
| **Average latency** | **171 ms** (p95: **287 ms**) |
| **Total tokens / est. cost** | `0` / `$0` (no LLM API calls in deterministic mode) |

Full per-intent logs are saved in [evals/results.md](evals/results.md) and [evals/results.json](evals/results.json).

**Eval failure caught & fixed:** On the first 40-intent run (**39/40, 97.5%**), Intent #05 (`"order 10 paneer biryanis for the office"`, Pune, veg) failed because Pune has no literal `Paneer Biryani` dish in the dataset; the planner dropped the entire compound query and selected a generic ₹126 veg dish (`₹1,260` total), bypassing the `> ₹2,000` double-confirmation check. Updating compound-query fallback in `backend/src/agent/genieAgent.js` to try individual tokens (`"paneer"`, `"biryani"`) before broadening resolved Intent #05 to a ₹228 veg paneer dish (`10 × ₹228 = ₹2,280`), raising eval accuracy to **40/40 (100.0%)** with `0` violations.

See [ARCHITECTURE.md](ARCHITECTURE.md) for the full design rationale and walkthrough notes.
