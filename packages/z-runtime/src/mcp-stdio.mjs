/**
 * Shared MCP stdio server (JSON-RPC 2.0, newline-delimited) for z-plugin MCP servers.
 *
 * Source of truth: packages/z-runtime/src/mcp-stdio.mjs. tools/sync-shared.mjs copies it into each
 * plugin as scripts/lib/mcp-stdio.mjs so plugins stay installable standalone.
 *
 * Usage:
 *   startMcpServer({
 *     name: "z-gate", version: "1.16.0",
 *     tools: TOOLS,                                   // array or () => array
 *     callTool: async (name, args) => result,         // MCP result ({ content, isError }) or any value
 *     formatResult: (value, name, args) => mcpResult, // optional; default: JSON text unless value has `content`
 *     errorPrefix: "z-gate error: ",                  // optional prefix for tool error text
 *     resources: { list, templates, read },           // optional; enables the resources capability
 *     methods: { "custom/method": async (params) => result }, // optional extra JSON-RPC methods
 *     onShutdown: async () => {},                     // optional; runs on stdin close / SIGINT / SIGTERM
 *   });
 */
import readline from "node:readline";

export const DEFAULT_PROTOCOL_VERSION = "2024-11-05";

export const JSON_RPC_ERRORS = {
  PARSE_ERROR: -32700,
  METHOD_NOT_FOUND: -32601,
  INVALID_PARAMS: -32602,
  INTERNAL_ERROR: -32603,
};

/** Error carrying a JSON-RPC error code, for non-tool methods (e.g. unknown resource URI -> -32602). */
export function rpcError(code, message) {
  const err = new Error(message);
  err.rpcCode = code;
  return err;
}

export function textResult(text, isError = false) {
  const result = { content: [{ type: "text", text: String(text) }] };
  if (isError) result.isError = true;
  return result;
}

function defaultFormat(value) {
  if (value && typeof value === "object" && Array.isArray(value.content)) return value;
  if (typeof value === "string") return textResult(value);
  return textResult(JSON.stringify(value ?? null, null, 2));
}

export function createMcpHandler(options) {
  const {
    name,
    version,
    tools = [],
    callTool,
    formatResult = defaultFormat,
    errorPrefix = "Error: ",
    resources = null,
    experimental = null,
    onInitialize = null,
    sendNotification = () => {},
    methods = {},
  } = options;

  let clientInfo = null;
  const listTools = () => (typeof tools === "function" ? tools() : tools);

  const builtins = {
    initialize: (params) => {
      clientInfo = params?.clientInfo || null;
      const capabilities = { tools: {} };
      if (resources) {
        capabilities.resources = resources.subscribe ? { subscribe: true } : {};
      }
      const exp = typeof experimental === "function" ? experimental(clientInfo, params) : experimental;
      if (exp && typeof exp === "object" && Object.keys(exp).length > 0) {
        capabilities.experimental = exp;
      }
      onInitialize?.(params, { clientInfo });
      return {
        protocolVersion: params?.protocolVersion || DEFAULT_PROTOCOL_VERSION,
        capabilities,
        serverInfo: { name, version },
      };
    },
    ping: () => ({}),
    "tools/list": () => ({ tools: listTools() }),
    "tools/call": async (params) => {
      const toolName = params?.name;
      const args = params?.arguments || {};
      const progressToken = params?._meta?.progressToken ?? null;
      const ctx = {
        progressToken,
        clientInfo,
        sendNotification,
        sendProgress(progress, total, message) {
          if (progressToken === null || progressToken === undefined) return;
          const p = { progressToken, progress };
          if (total !== undefined) p.total = total;
          if (message !== undefined) p.message = String(message);
          sendNotification("notifications/progress", p);
        },
      };
      try {
        return formatResult(await callTool(toolName, args, ctx), toolName, args);
      } catch (err) {
        return textResult(`${errorPrefix}${err?.message || String(err)}`, true);
      }
    },
  };

  if (resources) {
    builtins["resources/list"] = async () => ({ resources: (await resources.list?.()) || [] });
    builtins["resources/templates/list"] = async () => ({ resourceTemplates: (await resources.templates?.()) || [] });
    builtins["resources/read"] = async (params) => resources.read(params?.uri, params);
    if (resources.subscribe) {
      builtins["resources/subscribe"] = async (params) => {
        await resources.subscribe(params?.uri, params);
        return {};
      };
      builtins["resources/unsubscribe"] = async (params) => {
        await resources.unsubscribe?.(params?.uri, params);
        return {};
      };
    }
  }

  const handlers = { ...builtins, ...methods };

  /** Handles one raw line; returns the JSON-RPC response object, or null when no reply is due. */
  return async function handleLine(line) {
    const trimmed = String(line).trim();
    if (!trimmed) return null;

    let req;
    try {
      req = JSON.parse(trimmed);
    } catch {
      return { jsonrpc: "2.0", id: null, error: { code: JSON_RPC_ERRORS.PARSE_ERROR, message: "Parse error" } };
    }

    const { id, method, params } = req || {};
    const isNotification = id === undefined || id === null;
    if (!method || method.startsWith("notifications/")) return null;

    const handler = handlers[method];
    if (!handler) {
      if (isNotification) return null;
      return { jsonrpc: "2.0", id, error: { code: JSON_RPC_ERRORS.METHOD_NOT_FOUND, message: `Method not found: ${method}` } };
    }

    try {
      const result = await handler(params, req);
      return isNotification ? null : { jsonrpc: "2.0", id, result };
    } catch (err) {
      if (isNotification) return null;
      return { jsonrpc: "2.0", id, error: { code: err?.rpcCode ?? JSON_RPC_ERRORS.INTERNAL_ERROR, message: err?.message || String(err) } };
    }
  };
}

export function startMcpServer(options) {
  const { input = process.stdin, output = process.stdout, onShutdown } = options;
  const send = (msg) => output.write(`${JSON.stringify(msg)}\n`);
  const sendNotification = (method, params) =>
    send(params === undefined ? { jsonrpc: "2.0", method } : { jsonrpc: "2.0", method, params });
  const handleLine = createMcpHandler({ ...options, sendNotification });

  const rl = readline.createInterface({ input, terminal: false, crlfDelay: Infinity });
  rl.on("line", async (line) => {
    const response = await handleLine(line);
    if (response) send(response);
  });

  let closing = false;
  const shutdown = async (exitCode) => {
    if (closing) return;
    closing = true;
    try {
      await onShutdown?.();
    } finally {
      if (exitCode !== undefined) process.exit(exitCode);
    }
  };

  rl.on("close", () => shutdown());
  if (input === process.stdin) {
    process.on("SIGINT", () => shutdown(0));
    process.on("SIGTERM", () => shutdown(0));
  }

  return { send, sendNotification, close: () => rl.close(), handleLine };
}
