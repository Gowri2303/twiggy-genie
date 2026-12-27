const { Client } = require("@modelcontextprotocol/sdk/client/index.js");
const { StreamableHTTPClientTransport } = require("@modelcontextprotocol/sdk/client/streamableHttp.js");
const { config } = require("../config");

/**
 * Connects to the real remote Twiggy Genie MCP server (/mcp) over Streamable HTTP
 * using the authenticated user's Bearer token. Every Genie action flows through MCP.
 */
async function withMcpClient(authHeader, fn) {
  const client = new Client({
    name: "twiggy-genie-web-agent",
    version: "1.0.0"
  });

  const transport = new StreamableHTTPClientTransport(new URL(config.mcpUrl), {
    requestInit: {
      headers: {
        Authorization: authHeader
      }
    }
  });

  await client.connect(transport);
  try {
    return await fn(client);
  } finally {
    await client.close().catch(() => {});
  }
}

async function callMcpTool(client, name, args, traceList, emit) {
  const startedAt = Date.now();
  let parsed = null;
  let isError = false;
  let errorText = null;

  try {
    const res = await client.callTool({ name, arguments: args || {} });
    isError = Boolean(res.isError);
    if (res.structuredContent && !isError) {
      parsed = res.structuredContent;
    } else if (Array.isArray(res.content) && res.content[0]?.text) {
      try {
        parsed = JSON.parse(res.content[0].text);
      } catch {
        parsed = { text: res.content[0].text };
      }
      if (isError) {
        errorText = res.content[0].text;
      }
    }
  } catch (err) {
    isError = true;
    errorText = err.message || "Tool call failed";
    parsed = { error: errorText };
  }

  const entry = {
    tool: name,
    args: args || {},
    durationMs: Date.now() - startedAt,
    isError,
    summary: summarizeToolResult(name, parsed, isError, errorText),
    result: parsed
  };

  if (traceList) traceList.push(entry);
  if (typeof emit === "function") emit("tool", entry);

  return { isError, data: parsed, errorText };
}

function summarizeToolResult(name, data, isError, errorText) {
  if (isError) return errorText || `${name} blocked by guardrail`;
  if (!data) return "done";
  switch (name) {
    case "search_restaurants":
      return `Found ${data.count ?? 0} restaurant(s)`;
    case "get_menu":
      return `Loaded ${data.count ?? 0} dish(es) from ${data.restaurant?.name || "restaurant"}`;
    case "add_to_cart":
      return data.message || `Cart total ₹${data.total ?? 0}`;
    case "remove_from_cart":
    case "clear_cart":
      return data.message || `Cart updated (${data.itemCount ?? 0} items)`;
    case "view_cart":
      return `${data.itemCount ?? 0} item(s), total ₹${data.total ?? 0}`;
    case "preview_order":
      return `Preview ready: ₹${data.total ?? 0}, ETA ${data.estimatedEtaMinutes ?? "?"}m${data.requiresExtraConfirmation ? " (needs 2nd >₹2,000 confirm)" : ""}`;
    case "place_order":
      return `Order placed: ${data.order?.orderId?.slice(0, 8) || ""} (${data.order?.status || "PLACED"})`;
    case "track_order":
      return `Order ${data.order?.status || "unknown"}`;
    case "cancel_order":
      return `Order ${data.order?.status || "CANCELLED"}`;
    case "list_orders":
      return `${data.count ?? 0} order(s)`;
    default:
      return "done";
  }
}

module.exports = {
  withMcpClient,
  callMcpTool
};
