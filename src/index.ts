import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { buildMultiplierRadar } from "./core/analytics.js";
import { fetchB20Catalog } from "./core/coinbase.js";
import { READ_ONLY_DISCLAIMER } from "./core/types.js";
import { prefersHtml, renderTerminalHtml } from "./terminal.js";
import {
  buildServer,
  isPaidTool,
  PRICES,
  runPaidTool,
  SERVICE_VERSION,
  TokenNotFoundError,
  TOOL_DESCRIPTIONS,
  type PaidTool,
} from "./tools.js";
import {
  buildRequirements,
  isFreeDryRun,
  isValidAddress,
  paymentRequiredResponse,
  PLACEHOLDER_PAY_TO,
  type PaymentRequirements,
  type SettleOutcome,
  USDC_BASE,
  usdToAtomic,
  verifyPayment,
  type X402Env,
} from "./x402.js";
import {
  BUILDER_CODE_EXTENSION_KEY,
  buildBuilderCodeDiagnostics,
  declareBuilderCodeExtension,
  encodeSchema0DataSuffix,
  encodeSchema2DataSuffix,
  resolveBuilderCode,
} from "./erc8021.js";

export const API_ROUTES: Record<string, PaidTool> = {
  "/api/stock-inspect": "stock_inspect",
  "/api/stock-compare": "stock_compare",
  "/api/multiplier-radar": "multiplier_radar",
  "/api/stock-execution-plan": "stock_execution_plan",
};

export const TOOL_ROUTES: Record<PaidTool, string> = {
  stock_inspect: "/api/stock-inspect",
  stock_compare: "/api/stock-compare",
  multiplier_radar: "/api/multiplier-radar",
  stock_execution_plan: "/api/stock-execution-plan",
};

export type Env = X402Env & { CONTACT_EMAIL?: string };

interface RpcCall {
  id?: unknown;
  method?: string;
  params?: { name?: string; arguments?: { sample?: unknown } };
}

function hasRpcRequestId(id: unknown): boolean {
  return typeof id === "string" || (typeof id === "number" && Number.isInteger(id));
}

/** Returns the paid tool name an MCP JSON-RPC request would invoke, or null if free. */
function paidToolOf(body: unknown): PaidTool | null {
  const calls: RpcCall[] = Array.isArray(body) ? body : [body as RpcCall];
  for (const c of calls) {
    if (
      c?.method === "tools/call" &&
      hasRpcRequestId(c.id) &&
      isPaidTool(c.params?.name) &&
      c.params?.arguments?.sample !== true
    ) {
      return c.params!.name as PaidTool;
    }
  }
  return null;
}

export const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Accept, Mcp-Session-Id, PAYMENT-SIGNATURE, X-PAYMENT",
  "Access-Control-Expose-Headers": "PAYMENT-REQUIRED, PAYMENT-RESPONSE, Mcp-Session-Id",
};

function withCors(res: Response): Response {
  const h = new Headers(res.headers);
  for (const [k, v] of Object.entries(CORS_HEADERS)) h.set(k, v);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
}

export function discoveryManifest(
  env: Env,
  origin = "https://base-stock-sentinel-mcp.yan8925298.workers.dev",
) {
  const safeOrigin = origin.replace(/\/$/, "");
  const network = env.NETWORK || "eip155:8453";
  const payTo = isValidAddress(env.PAY_TO) ? env.PAY_TO : PLACEHOLDER_PAY_TO;
  const resources = Object.keys(API_ROUTES).map((path) => `${safeOrigin}${path}`);

  const endpoints: Record<string, unknown> = {
    "/": {
      method: "GET",
      url: `${safeOrigin}/`,
      priceUsd: "0",
      paid: false,
      description: "Interactive Base B20 Stock Sentinel HTML terminal (Accept: text/html) or JSON status",
    },
    "/health": {
      method: "GET",
      url: `${safeOrigin}/health`,
      priceUsd: "0",
      paid: false,
      description: "Service health, version, read-only status, and Base USDC pricing table",
    },
    "/api/catalog": {
      method: "GET",
      url: `${safeOrigin}/api/catalog`,
      priceUsd: "0",
      paid: false,
      description: "Free full paginated Coinbase Base B20 catalog (490+ tokenized stocks) + corporate-action multiplier drift highlights",
    },
    "/openapi.json": {
      method: "GET",
      url: `${safeOrigin}/openapi.json`,
      priceUsd: "0",
      paid: false,
      description: "OpenAPI 3.1 specification with x402 x-payment-info metadata",
    },
    "/llms.txt": {
      method: "GET",
      url: `${safeOrigin}/llms.txt`,
      priceUsd: "0",
      paid: false,
      description: "LLM and autonomous agent discovery index",
    },
    "/mcp": {
      method: "POST",
      url: `${safeOrigin}/mcp`,
      priceUsd: "0.01-0.02",
      paid: true,
      description: "Streamable HTTP MCP endpoint (free initialize/tools/list/sample_tools; x402 Base USDC on paid tools)",
    },
  };

  for (const [path, tool] of Object.entries(API_ROUTES)) {
    endpoints[path] = {
      method: "POST",
      url: `${safeOrigin}${path}`,
      tool,
      paid: true,
      network,
      asset: USDC_BASE,
      payTo,
      priceUsd: PRICES[tool],
      priceAtomic: usdToAtomic(PRICES[tool]),
      description: TOOL_DESCRIPTIONS[tool],
    };
  }

  const builder = resolveBuilderCode(env.BASE_BUILDER_CODE);

  return {
    x402Version: 2,
    service: "base-stock-sentinel-mcp",
    version: SERVICE_VERSION,
    network,
    asset: USDC_BASE,
    payTo,
    mcpEndpoint: "/mcp",
    mcpUrl: `${safeOrigin}/mcp`,
    facilitator: (env.FACILITATOR_URL || "https://x402.org/facilitator").replace(/\/$/, ""),
    freeDryRun: isFreeDryRun(env),
    ...(builder.configured && builder.code
      ? {
          extensions: {
            [BUILDER_CODE_EXTENSION_KEY]: declareBuilderCodeExtension(builder.code),
          },
          builderCode: {
            standard: "ERC-8021" as const,
            code: builder.code,
            dataSuffixSchema0: encodeSchema0DataSuffix([builder.code]),
            dataSuffixSchema2: encodeSchema2DataSuffix({ a: builder.code }),
          },
        }
      : {}),
    resources,
    endpoints,
    tools: (Object.keys(PRICES) as PaidTool[]).map((name) => ({
      name,
      endpoint: `${safeOrigin}${TOOL_ROUTES[name]}`,
      description: TOOL_DESCRIPTIONS[name],
      priceUsd: PRICES[name],
      priceAtomic: usdToAtomic(PRICES[name]),
      sampleArguments: { sample: true },
    })),
  };
}

const API_SCHEMAS: Record<PaidTool, { req: unknown; res: unknown }> = {
  stock_inspect: {
    req: {
      type: "object",
      properties: {
        query: {
          type: "string",
          minLength: 1,
          maxLength: 64,
          description: "Base B20 tokenized stock ticker (e.g. NVDAc, GOOGLc, MSTRc) or 0x contract address",
        },
        demo: {
          type: "boolean",
          description: "Optional: use built-in deterministic 5-stock fixture dataset",
        },
      },
      required: ["query"],
    },
    res: {
      type: "object",
      properties: {
        schemaVersion: { type: "string" },
        dataSource: { type: "string" },
        token: { type: "object" },
        pricing: { type: "object" },
        liquidity: { type: "object" },
        slippage: { type: "object" },
        risk: { type: "object" },
        routing: { type: "object" },
        pools: { type: "array", items: { type: "object" } },
        decisionDigest: { type: "string" },
        disclaimer: { type: "string" },
      },
      required: ["token", "pricing", "liquidity", "slippage", "risk", "routing", "decisionDigest"],
    },
  },
  stock_compare: {
    req: {
      type: "object",
      properties: {
        queries: {
          type: "array",
          minItems: 2,
          maxItems: 5,
          items: { type: "string", minLength: 1, maxLength: 64 },
          description: "2 to 5 Base B20 tickers or 0x contract addresses to compare side-by-side",
        },
        demo: {
          type: "boolean",
          description: "Optional: use built-in deterministic 5-stock fixture dataset",
        },
      },
      required: ["queries"],
    },
    res: {
      type: "object",
      properties: {
        schemaVersion: { type: "string" },
        count: { type: "integer" },
        ranked: { type: "array", items: { type: "object" } },
        recommendedRoute: { type: ["object", "null"] },
        noSafePick: { type: "boolean" },
        highestRiskWarning: { type: "object" },
        comparisonDigest: { type: "string" },
        disclaimer: { type: "string" },
      },
      required: ["count", "ranked", "noSafePick", "highestRiskWarning", "comparisonDigest"],
    },
  },
  multiplier_radar: {
    req: {
      type: "object",
      properties: {
        only_adjusted: {
          type: "boolean",
          description: "If true, return only B20 stocks with corporate-action multiplier != 1",
        },
        min_drift_bps: {
          type: "number",
          minimum: 0,
          description: "Minimum multiplier drift in basis points",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 500,
          description: "Max B20 tokens to return (default 25)",
        },
        search: {
          type: "string",
          maxLength: 64,
          description: "Optional ticker, issuer name, or ISIN substring filter",
        },
        demo: {
          type: "boolean",
          description: "Optional: use built-in deterministic 5-stock fixture dataset",
        },
      },
    },
    res: {
      type: "object",
      properties: {
        schemaVersion: { type: "string" },
        dataSource: { type: "string" },
        summary: { type: "object" },
        items: { type: "array", items: { type: "object" } },
        topSupplyLeaders: { type: "array", items: { type: "object" } },
        disclaimer: { type: "string" },
      },
      required: ["summary", "items", "topSupplyLeaders"],
    },
  },
  stock_execution_plan: {
    req: {
      type: "object",
      properties: {
        query: {
          type: "string",
          minLength: 1,
          maxLength: 64,
          description: "Base B20 tokenized stock ticker (e.g. NVDAc, GOOGLc, MSTRc) or 0x contract address",
        },
        clip_usd: {
          type: "number",
          minimum: 100,
          maximum: 500000,
          default: 25000,
          description: "Target USD order notional to split across Base DEX pools (100..500000, default 25000)",
        },
        max_slippage_bps: {
          type: "number",
          minimum: 10,
          maximum: 1000,
          default: 150,
          description: "Maximum tolerated slippage budget in basis points (10..1000, default 150 = 1.50%)",
        },
        demo: {
          type: "boolean",
          description: "Optional: use built-in deterministic 5-stock fixture dataset",
        },
      },
      required: ["query"],
    },
    res: {
      type: "object",
      properties: {
        schemaVersion: { type: "string" },
        dataSource: { type: "string" },
        executable: { type: "boolean" },
        executionRegime: { type: "string", enum: ["SINGLE_CLIP_OPTIMAL", "TWAP_REQUIRED", "NO_LIQUIDITY"] },
        token: { type: "object" },
        orderParams: { type: "object" },
        liquidityFilter: { type: "object" },
        mathProofSummary: { type: "object" },
        allocations: { type: "array", items: { type: "object" } },
        strategies: { type: "object" },
        multiplierAdvisory: { type: "object" },
        summary: { type: "string" },
        planDigest: { type: "string" },
        disclaimer: { type: "string" },
      },
      required: [
        "executable",
        "executionRegime",
        "token",
        "orderParams",
        "liquidityFilter",
        "allocations",
        "strategies",
        "multiplierAdvisory",
        "summary",
        "planDigest",
      ],
    },
  },
};

export function openApiSpec(origin: string, env: Env) {
  const paths: Record<string, unknown> = {};
  for (const [path, tool] of Object.entries(API_ROUTES)) {
    const amount = Number(PRICES[tool]).toFixed(6);
    paths[path] = {
      post: {
        operationId: tool,
        summary: TOOL_DESCRIPTIONS[tool],
        tags: ["Base B20 Stocks", "DeFi Analytics", "MCP"],
        "x-payment-info": {
          price: { mode: "fixed", currency: "USD", amount },
          protocols: [{ x402: {} }],
        },
        requestBody: {
          required: true,
          content: { "application/json": { schema: API_SCHEMAS[tool].req } },
        },
        responses: {
          "200": {
            description: "Successful Base B20 analytics JSON response",
            content: { "application/json": { schema: API_SCHEMAS[tool].res } },
          },
          "402": { description: "Payment Required (x402 v2 Base USDC)" },
          "404": { description: "Unknown Base B20 ticker not found in catalog" },
        },
      },
    };
  }

  return {
    openapi: "3.1.0",
    info: {
      title: "base-stock-sentinel-mcp",
      version: SERVICE_VERSION,
      description:
        "Autonomous Base B20 tokenized-stock due diligence, corporate-action multiplier drift & DEX liquidity routing MCP + x402 v2 Base-USDC API. Read-only analytics; zero private keys; not investment advice.",
      "x-guidance":
        "Call POST /api/stock-inspect ($0.01), POST /api/stock-compare ($0.02), POST /api/multiplier-radar ($0.01), or POST /api/stock-execution-plan ($0.01) using x402 Base USDC, or append ?sample=true for a free offline sample. Browse the free catalog at GET /api/catalog or connect MCP clients to POST /mcp.",
      contact: { email: env.CONTACT_EMAIL || "xgbtxy@users.noreply.github.com" },
    },
    servers: [{ url: origin }],
    paths,
  };
}

interface PendingSettlement {
  run: () => Promise<SettleOutcome>;
  req: PaymentRequirements;
  builderCode?: string;
}

async function gatePayment(
  request: Request,
  env: Env,
  tool: PaidTool,
  fetcher: typeof fetch,
): Promise<{ blocked: Response } | { settlement: PendingSettlement | null }> {
  if (isFreeDryRun(env)) return { settlement: null };
  const req = buildRequirements(env, PRICES[tool], request.url, `base-stock-sentinel-mcp tool ${tool}`);
  const builderCode = resolveBuilderCode(env.BASE_BUILDER_CODE).code;
  if (!request.headers.get("PAYMENT-SIGNATURE") && !request.headers.get("X-PAYMENT")) {
    return { blocked: paymentRequiredResponse(req, "payment required", builderCode) };
  }
  const v = await verifyPayment(env, request.headers, req, fetcher);
  if (!v.ok) return { blocked: paymentRequiredResponse(req, v.error, builderCode) };
  return { settlement: { run: v.settle, req, builderCode } };
}

async function attachSettlement(
  res: Response,
  settlement: PendingSettlement | null,
): Promise<Response> {
  if (!settlement) return res;
  const settled = await settlement.run();
  if (!settled.ok) {
    return paymentRequiredResponse(settlement.req, settled.error, settlement.builderCode);
  }
  const h = new Headers(res.headers);
  h.set("PAYMENT-RESPONSE", btoa(JSON.stringify(settled.receipt)));
  return new Response(res.body, { status: res.status, headers: h });
}

async function shouldSettleMcpResponse(res: Response): Promise<boolean> {
  if (res.status !== 200) return false;
  const ct = res.headers.get("content-type") || "";
  if (!ct.includes("application/json")) return false;
  try {
    const body = await res.clone().json();
    const items = Array.isArray(body) ? body : [body];
    if (items.length === 0) return false;
    for (const item of items) {
      if (!item || typeof item !== "object") return false;
      if ("error" in item && (item as { error?: unknown }).error) return false;
      if (!("result" in item)) return false;
      const result = (item as { result?: { isError?: unknown } }).result;
      if (result && result.isError === true) return false;
    }
    return true;
  } catch {
    return false;
  }
}

export async function handle(request: Request, env: Env, fetcher: typeof fetch = fetch): Promise<Response> {
  return withCors(await route(request, env, fetcher));
}

async function route(request: Request, env: Env, fetcher: typeof fetch): Promise<Response> {
  const url = new URL(request.url);
  if (request.method === "OPTIONS") return new Response(null, { status: 204 });

  if (url.pathname === "/favicon.ico") {
    return new Response(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#0052ff"/><text x="32" y="41" font-size="22" font-weight="bold" text-anchor="middle" fill="#ffffff" font-family="monospace">B20</text></svg>`,
      { status: 200, headers: { "content-type": "image/svg+xml", "cache-control": "public, max-age=86400" } },
    );
  }

  if (url.pathname === "/.well-known/x402") return Response.json(discoveryManifest(env, url.origin));
  if (url.pathname === "/openapi.json") return Response.json(openApiSpec(url.origin, env));

  if (url.pathname === "/llms.txt") {
    const lines = [
      `# base-stock-sentinel-mcp (v${SERVICE_VERSION})`,
      "",
      "> Autonomous Base B20 tokenized-stock due diligence, corporate-action multiplier drift & DEX liquidity routing server settled in Base USDC (eip155:8453) via x402 v2.",
      "",
      `- Interactive Terminal (HTML via Accept: text/html): ${url.origin}/`,
      `- Free B20 Catalog (supports ?demo=1): ${url.origin}/api/catalog`,
      `- Streamable HTTP MCP Endpoint: ${url.origin}/mcp`,
      `- Discovery Manifest: ${url.origin}/.well-known/x402`,
      `- OpenAPI 3.1 Spec: ${url.origin}/openapi.json`,
      "",
      "## Paid Tools (Base USDC via x402 v2)",
      ...(Object.keys(PRICES) as PaidTool[]).map(
        (t) => `- \`${t}\` ($${PRICES[t]} USDC): ${TOOL_DESCRIPTIONS[t]}`,
      ),
      "",
      "## REST Routes (POST)",
      ...Object.entries(API_ROUTES).map(
        ([path, tool]) => `- \`POST ${path}\` -> \`${tool}\` ($${PRICES[tool]} USDC)`,
      ),
      "",
      "Pass `{\"sample\": true}` in MCP `tools/call` or `?sample=true` on POST `/api/*` routes for a free offline sample.",
      "",
      `Disclaimer: ${READ_ONLY_DISCLAIMER}`,
    ];
    return new Response(lines.join("\n"), {
      status: 200,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  }

  if (url.pathname === "/" && prefersHtml(request)) {
    return new Response(renderTerminalHtml(url.origin, env), {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8", vary: "Accept" },
    });
  }

  if (url.pathname === "/" || url.pathname === "/health") {
    const hasBuilderCode = typeof env.BASE_BUILDER_CODE === "string" && env.BASE_BUILDER_CODE.trim().length > 0;
    return Response.json(
      {
        name: "base-stock-sentinel-mcp",
        version: SERVICE_VERSION,
        mcp: "/mcp",
        openapi: "/openapi.json",
        catalog: "/api/catalog",
        prices_usdc: PRICES,
        free_dry_run: isFreeDryRun(env),
        read_only: true,
        ...(hasBuilderCode ? { builder_code: buildBuilderCodeDiagnostics(env.BASE_BUILDER_CODE) } : {}),
      },
      url.pathname === "/" ? { headers: { vary: "Accept" } } : undefined,
    );
  }

  if (url.pathname === "/api/catalog") {
    if (request.method !== "GET") {
      return new Response("method not allowed", { status: 405, headers: { allow: "GET, OPTIONS" } });
    }
    const demo = url.searchParams.get("demo") === "1" || url.searchParams.get("demo") === "true";
    const onlyAdjusted = url.searchParams.get("only_adjusted") === "true";
    const search = url.searchParams.get("search") ?? "";
    const rawLimit = Number(url.searchParams.get("limit"));
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(500, Math.trunc(rawLimit)) : 100;
    const catalog = await fetchB20Catalog({ demo }, fetcher);
    const radar = buildMultiplierRadar(catalog.tokens, catalog.chain, catalog.dataSource, {
      onlyAdjusted,
      search,
      limit,
    });
    return Response.json({
      schemaVersion: radar.schemaVersion,
      generatedAt: radar.generatedAt,
      dataSource: catalog.dataSource,
      protocol: catalog.chain,
      total: radar.summary.totalCatalogTokens,
      matched: radar.summary.matchedCount,
      adjustedCount: radar.summary.adjustedCount,
      maxDriftBps: radar.summary.maxDriftBps,
      tokens: radar.items,
      disclaimer: READ_ONLY_DISCLAIMER,
    });
  }

  const apiTool = API_ROUTES[url.pathname];
  if (apiTool) {
    if (request.method !== "POST") {
      return new Response("method not allowed", { status: 405, headers: { allow: "POST, OPTIONS" } });
    }
    const sampleQuery = url.searchParams.get("sample") === "true";
    let settlement: PendingSettlement | null = null;
    if (!sampleQuery) {
      const gate = await gatePayment(request, env, apiTool, fetcher);
      if ("blocked" in gate) return gate.blocked;
      settlement = gate.settlement;
    }

    let body: Record<string, unknown> = {};
    try {
      const raw = await request.text();
      if (raw.trim()) {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          return Response.json({ error: "request body must be a JSON object" }, { status: 400 });
        }
        body = parsed as Record<string, unknown>;
      }
    } catch {
      return Response.json({ error: "invalid JSON body" }, { status: 400 });
    }

    let out: unknown;
    try {
      out = await runPaidTool(apiTool, sampleQuery ? { ...body, sample: true } : body, fetcher);
    } catch (err) {
      const status = err instanceof TokenNotFoundError ? 404 : 400;
      return Response.json({ error: err instanceof Error ? err.message : String(err) }, { status });
    }
    if (out && typeof out === "object" && "error" in out && (out as { error?: unknown }).error) {
      return Response.json(out, { status: 400 });
    }
    return attachSettlement(Response.json(out), settlement);
  }

  if (url.pathname !== "/mcp") return new Response("not found", { status: 404 });
  if (request.method !== "POST") {
    return new Response("method not allowed", { status: 405, headers: { allow: "POST, OPTIONS" } });
  }

  let parsed: unknown;
  try {
    parsed = await request.clone().json();
  } catch {
    return Response.json(
      { jsonrpc: "2.0", error: { code: -32700, message: "Parse error" }, id: null },
      { status: 400 },
    );
  }

  let settlement: PendingSettlement | null = null;
  const tool = paidToolOf(parsed);
  if (tool) {
    const gate = await gatePayment(request, env, tool, fetcher);
    if ("blocked" in gate) return gate.blocked;
    if (Array.isArray(parsed) && parsed.length > 1) {
      return Response.json(
        {
          jsonrpc: "2.0",
          error: { code: -32600, message: "Paid tools/call cannot be batched; send one request per payment" },
          id: null,
        },
        { status: 400 },
      );
    }
    settlement = gate.settlement;
  }

  const server = buildServer(fetcher);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  const res = await transport.handleRequest(request);
  if (settlement && !(await shouldSettleMcpResponse(res))) {
    return res;
  }
  return attachSettlement(res, settlement);
}

export default {
  fetch: (req: Request, env: Env) => handle(req, env),
};
