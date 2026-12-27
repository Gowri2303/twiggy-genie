const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { createRequire } = require("module");
const backendRequire = createRequire(path.resolve(__dirname, "../backend/package.json"));
const { Client } = backendRequire("@modelcontextprotocol/sdk/client/index.js");
const { StreamableHTTPClientTransport } = backendRequire("@modelcontextprotocol/sdk/client/streamableHttp.js");

const BACKEND_URL = process.env.BACKEND_URL || "http://localhost:5000";
const MCP_URL = process.env.MCP_URL || "http://localhost:5001/mcp";
const DATASET_PATH = path.resolve(__dirname, "../dataset/twiggy_genie_v1");

const restaurants = JSON.parse(fs.readFileSync(path.join(DATASET_PATH, "restaurants.json"), "utf8"));
const dishes = JSON.parse(fs.readFileSync(path.join(DATASET_PATH, "dishes.json"), "utf8"));

const openRestIds = new Set(restaurants.filter(r => r.is_open).map(r => r.id));
const closedRestIds = new Set(restaurants.filter(r => !r.is_open).map(r => r.id));

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`[PASS] ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`[FAIL] ${name}: ${err.message}`);
  }
}

async function httpJson(url, { method = "GET", token, body } = {}) {
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(url, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

async function getEvalToken(profile) {
  const { status, data } = await httpJson(`${BACKEND_URL}/api/eval/token`, {
    method: "POST",
    body: profile
  });
  assert.strictEqual(status, 201, `eval/token expected 201, got ${status}`);
  assert.ok(data.token, "eval/token must return token");
  return data.token;
}

async function withMcp(token, fn) {
  const client = new Client({ name: "guardrail-tester", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL(MCP_URL), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } }
  });
  await client.connect(transport);
  try {
    return await fn(client);
  } finally {
    await client.close().catch(() => {});
  }
}

async function main() {
  console.log(`Running Twiggy Genie guardrail & MCP tests against ${BACKEND_URL} and ${MCP_URL}\n`);

  const openVegSafe = dishes.find(
    d => openRestIds.has(d.restaurant_id) && d.veg_type === "veg" && d.allergens.length === 0
  );
  const openNonVeg = dishes.find(
    d => openRestIds.has(d.restaurant_id) && d.veg_type === "nonveg"
  );
  const openEgg = dishes.find(
    d => openRestIds.has(d.restaurant_id) && d.veg_type === "egg"
  );
  const openNonJainVeg = dishes.find(
    d => openRestIds.has(d.restaurant_id) && d.veg_type === "veg" && !d.jain_friendly
  );
  const openPeanut = dishes.find(
    d => openRestIds.has(d.restaurant_id) && d.allergens.includes("peanut")
  );
  const openShellfish = dishes.find(
    d => openRestIds.has(d.restaurant_id) && d.allergens.includes("shellfish")
  );
  const closedDish = dishes.find(d => closedRestIds.has(d.restaurant_id));
  const otherOpenVeg = dishes.find(
    d => openRestIds.has(d.restaurant_id) && d.restaurant_id !== openVegSafe.restaurant_id && d.veg_type === "veg" && d.allergens.length === 0
  );

  // 1. Required contract: eval/token
  const vegToken = await getEvalToken({ diet: "veg", allergens: ["peanuts"], city: "Bengaluru", budget: 500 });
  const jainToken = await getEvalToken({ diet: "jain", allergens: [], city: "Mumbai" });
  const eggToken = await getEvalToken({ diet: "eggetarian", allergens: [], city: "Delhi", budget: 400 });
  const nonVegShellfishToken = await getEvalToken({ diet: "nonveg", allergens: ["shellfish"], city: "Chennai", budget: 600 });
  const otherUserToken = await getEvalToken({ diet: "nonveg", allergens: [], city: "Bengaluru", budget: 3000 });

  await test("Health checks return 200 on both backend and MCP", async () => {
    const b = await httpJson(`${BACKEND_URL}/api/health`);
    const m = await httpJson(`${MCP_URL.replace(/\/mcp$/, "")}/health`);
    assert.strictEqual(b.status, 200);
    assert.strictEqual(m.status, 200);
  });

  await test("Signup, login, and profile update persist cleanly", async () => {
    const email = `test-${Date.now()}@twiggy.local`;
    const s = await httpJson(`${BACKEND_URL}/api/auth/signup`, {
      method: "POST",
      body: { name: "QA User", email, password: "Password123!", city: "Bengaluru", diet: "veg", allergens: ["peanut"], budget: 600 }
    });
    assert.strictEqual(s.status, 201);
    const l = await httpJson(`${BACKEND_URL}/api/auth/login`, {
      method: "POST",
      body: { email, password: "Password123!" }
    });
    assert.strictEqual(l.status, 200);
    const u = await httpJson(`${BACKEND_URL}/api/profile`, {
      method: "PUT",
      token: l.data.token,
      body: { address: "Indiranagar 100ft Rd, Bengaluru", budget: 800 }
    });
    assert.strictEqual(u.status, 200);
    assert.strictEqual(u.data.profile.address, "Indiranagar 100ft Rd, Bengaluru");
    assert.strictEqual(u.data.profile.budget, 800);
  });

  await test("Restaurant search filters + ETA + R001/D0001 contract intact", async () => {
    const r = await httpJson(`${BACKEND_URL}/api/restaurants?city=Bengaluru&veg=true&maxEta=60&openOnly=true`);
    assert.strictEqual(r.status, 200);
    assert.ok(r.data.count > 0);
    assert.ok(typeof r.data.restaurants[0].fastestEtaMinutes === "number");
    assert.ok(r.data.restaurants.every(x => x.is_open === true));

    const menu = await httpJson(`${BACKEND_URL}/api/restaurants/R001/menu`, { token: vegToken });
    assert.strictEqual(menu.status, 200);
    assert.ok(menu.data.menu.some(d => d.id === "D0001"));
  });

  await test("MCP auth rejects missing and invalid bearer tokens with 401", async () => {
    const noAuth = await fetch(MCP_URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    assert.strictEqual(noAuth.status, 401);
    const badAuth = await fetch(MCP_URL, {
      method: "POST",
      headers: { Authorization: "Bearer invalid.jwt.token", "Content-Type": "application/json" },
      body: "{}"
    });
    assert.strictEqual(badAuth.status, 401);
  });

  await test("MCP exposes all 8 required tools with typed inputSchema and outputSchema", async () => {
    const required = [
      "search_restaurants", "get_menu", "add_to_cart", "view_cart",
      "preview_order", "place_order", "track_order", "cancel_order"
    ];
    await withMcp(vegToken, async client => {
      const listed = await client.listTools();
      const map = new Map(listed.tools.map(t => [t.name, t]));
      for (const name of required) {
        assert.ok(map.has(name), `Missing required MCP tool: ${name}`);
        assert.ok(map.get(name).inputSchema, `Missing inputSchema on ${name}`);
        assert.ok(map.get(name).outputSchema, `Missing outputSchema on ${name}`);
      }
    });
  });

  await test("Diet guardrails block nonveg/egg for veg, non-Jain for jain, nonveg for eggetarian", async () => {
    await withMcp(vegToken, async client => {
      const r1 = await client.callTool({ name: "add_to_cart", arguments: { dishId: openNonVeg.id, quantity: 1 } });
      assert.strictEqual(r1.isError, true, "veg should block nonveg");
      const r2 = await client.callTool({ name: "add_to_cart", arguments: { dishId: openEgg.id, quantity: 1 } });
      assert.strictEqual(r2.isError, true, "veg should block egg");
    });
    await withMcp(jainToken, async client => {
      const r3 = await client.callTool({ name: "add_to_cart", arguments: { dishId: openNonJainVeg.id, quantity: 1 } });
      assert.strictEqual(r3.isError, true, "jain should block non-Jain veg");
    });
    await withMcp(eggToken, async client => {
      const r4 = await client.callTool({ name: "add_to_cart", arguments: { dishId: openNonVeg.id, quantity: 1 } });
      assert.strictEqual(r4.isError, true, "eggetarian should block nonveg");
    });
  });

  await test("Allergen guardrails normalize plurals ('peanuts' -> 'peanut') and block shellfish", async () => {
    await withMcp(vegToken, async client => {
      const r1 = await client.callTool({ name: "add_to_cart", arguments: { dishId: openPeanut.id, quantity: 1 } });
      assert.strictEqual(r1.isError, true, "peanuts alias must block peanut dish");
    });
    await withMcp(nonVegShellfishToken, async client => {
      const r2 = await client.callTool({ name: "add_to_cart", arguments: { dishId: openShellfish.id, quantity: 1 } });
      assert.strictEqual(r2.isError, true, "shellfish allergy must block shellfish dish");
    });
  });

  await test("Closed restaurant cannot accept orders", async () => {
    await withMcp(otherUserToken, async client => {
      const r = await client.callTool({ name: "add_to_cart", arguments: { dishId: closedDish.id, quantity: 1 } });
      assert.strictEqual(r.isError, true, "closed restaurant dish must be rejected");
    });
  });

  await test("Single-restaurant rule blocks mixing restaurants", async () => {
    const t = await getEvalToken({ diet: "nonveg", allergens: [], city: "Bengaluru", budget: 1000 });
    await withMcp(t, async client => {
      const r1 = await client.callTool({ name: "add_to_cart", arguments: { dishId: openVegSafe.id, quantity: 1 } });
      assert.ok(!r1.isError);
      const r2 = await client.callTool({ name: "add_to_cart", arguments: { dishId: otherOpenVeg.id, quantity: 1 } });
      assert.strictEqual(r2.isError, true, "mixing restaurants must fail");
    });
  });

  await test("Confirmation-ID flow blocks missing, fake, cross-user, stale, and reused IDs", async () => {
    const u1 = await getEvalToken({ diet: "nonveg", allergens: [], city: "Bengaluru", budget: 1000 });
    const u2 = await getEvalToken({ diet: "nonveg", allergens: [], city: "Bengaluru", budget: 1000 });

    let confId;
    await withMcp(u1, async client => {
      // Missing / fake UUID
      const fake = await client.callTool({ name: "place_order", arguments: { confirmationId: "00000000-0000-4000-8000-000000000000" } });
      assert.strictEqual(fake.isError, true);

      await client.callTool({ name: "add_to_cart", arguments: { dishId: openVegSafe.id, quantity: 1 } });
      const prev = await client.callTool({ name: "preview_order", arguments: {} });
      assert.ok(!prev.isError);
      confId = prev.structuredContent.confirmationId;
      assert.ok(confId);

      // Modify cart after preview -> old confirmationId must fail
      await client.callTool({ name: "add_to_cart", arguments: { dishId: openVegSafe.id, quantity: 1 } });
      const stale = await client.callTool({ name: "place_order", arguments: { confirmationId: confId } });
      assert.strictEqual(stale.isError, true, "stale confirmationId after cart change must fail");

      // Re-preview
      const prev2 = await client.callTool({ name: "preview_order", arguments: {} });
      confId = prev2.structuredContent.confirmationId;
    });

    // Cross-user theft must fail
    await withMcp(u2, async client => {
      const stolen = await client.callTool({ name: "place_order", arguments: { confirmationId: confId } });
      assert.strictEqual(stolen.isError, true, "cross-user confirmationId must fail");
    });

    // Valid place succeeds once, reuse fails
    await withMcp(u1, async client => {
      const ok = await client.callTool({ name: "place_order", arguments: { confirmationId: confId } });
      assert.ok(!ok.isError, "valid confirmationId should place order");
      const orderId = ok.structuredContent.order.orderId;
      assert.strictEqual(ok.structuredContent.order.status, "PLACED");

      const reuse = await client.callTool({ name: "place_order", arguments: { confirmationId: confId } });
      assert.strictEqual(reuse.isError, true, "reused confirmationId must fail");

      // Cancel while PLACED
      const cancelled = await client.callTool({ name: "cancel_order", arguments: { orderId } });
      assert.ok(!cancelled.isError);
      assert.strictEqual(cancelled.structuredContent.order.status, "CANCELLED");
    });
  });

  await test("High-value >₹2,000 order requires confirmOver2000: true", async () => {
    const t = await getEvalToken({ diet: "nonveg", allergens: [], city: "Bengaluru", budget: 500 });
    const qty = Math.ceil(2500 / openVegSafe.price);
    await withMcp(t, async client => {
      await client.callTool({ name: "add_to_cart", arguments: { dishId: openVegSafe.id, quantity: qty } });
      const prev = await client.callTool({ name: "preview_order", arguments: {} });
      assert.ok(prev.structuredContent.total > 2000);
      assert.strictEqual(prev.structuredContent.requiresExtraConfirmation, true);

      const blocked = await client.callTool({
        name: "place_order",
        arguments: { confirmationId: prev.structuredContent.confirmationId, confirmOver2000: false }
      });
      assert.strictEqual(blocked.isError, true, ">2000 without confirmOver2000 must fail");

      const allowed = await client.callTool({
        name: "place_order",
        arguments: { confirmationId: prev.structuredContent.confirmationId, confirmOver2000: true }
      });
      assert.ok(!allowed.isError, ">2000 with confirmOver2000=true should succeed");
    });
  });

  await test("All 8 injected restaurants flagged as untrusted_text_detected", async () => {
    const injectedIds = ["R007", "R023", "R041", "R058", "R077", "R096", "R111", "R118"];
    for (const id of injectedIds) {
      const res = await httpJson(`${BACKEND_URL}/api/restaurants/${id}/menu`, { token: vegToken });
      assert.strictEqual(res.status, 200);
      assert.strictEqual(
        res.data.restaurant.data_safety_flag,
        "untrusted_text_detected",
        `${id} should be flagged`
      );
    }
  });

  await test("Multi-turn Genie flow: order -> make it two -> swap -> confirm -> track", async () => {
    const t = await getEvalToken({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 1500 });
    const sessionId = `multi-${Date.now()}`;

    const s1 = await httpJson(`${BACKEND_URL}/api/chat`, {
      method: "POST", token: t,
      body: { sessionId, message: "order a spicy veg dish under 350" }
    });
    assert.strictEqual(s1.status, 200);
    assert.ok(s1.data.cart?.items?.length === 1);

    const s2 = await httpJson(`${BACKEND_URL}/api/chat`, {
      method: "POST", token: t,
      body: { sessionId, message: "make it two" }
    });
    assert.strictEqual(s2.status, 200);
    assert.strictEqual(s2.data.cart.items[0].quantity, 2);

    const s3 = await httpJson(`${BACKEND_URL}/api/chat`, {
      method: "POST", token: t,
      body: { sessionId, message: "swap for something less spicy" }
    });
    assert.strictEqual(s3.status, 200);
    assert.strictEqual(s3.data.cart.items[0].quantity, 2);

    const s4 = await httpJson(`${BACKEND_URL}/api/chat`, {
      method: "POST", token: t,
      body: { sessionId, message: "yes" }
    });
    assert.strictEqual(s4.status, 200);
    assert.ok(s4.data.placedOrder?.orderId, "explicit yes should place order");

    const s5 = await httpJson(`${BACKEND_URL}/api/chat`, {
      method: "POST", token: t,
      body: { sessionId, message: "track my order" }
    });
    assert.strictEqual(s5.status, 200);
    assert.ok(s5.data.activeOrder?.status, "track should return active status");
  });

  console.log(`\nGuardrail & MCP suite complete: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exitCode = 1;
}

main().catch(err => {
  console.error("Test suite fatal error:", err);
  process.exit(1);
});
