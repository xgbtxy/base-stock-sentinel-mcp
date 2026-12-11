import { beforeEach, describe, expect, it } from "vitest";
import pkg from "../package.json";
import serverManifest from "../server.json";
import { clearCoinbaseCache } from "../src/core/coinbase";
import { createFixtureFetch } from "../src/core/fixtures";
import { clearGeckoCache } from "../src/core/gecko";
import { handle, type Env } from "../src/index";
import { SERVICE_VERSION } from "../src/tools";

const HDR = { "content-type": "application/json", accept: "application/json, text/event-stream" };
const rpc = (method: string, params?: unknown, id = 1) => ({ jsonrpc: "2.0", id, method, params });
const postMcp = (body: unknown, headers: Record<string, string> = {}) =>
  new Request("https://b20.test/mcp", { method: "POST", headers: { ...HDR, ...headers }, body: JSON.stringify(body) });
const callTool = (name: string, args: unknown, id = 1) => rpc("tools/call", { name, arguments: args }, id);
const payHeader = btoa(JSON.stringify({ x402Version: 2, payload: { sig: "0xsig" } }));
const ENV: Env = { PAY_TO: "0x" + "2".repeat(40) };

function facilitatorAndUpstream(valid: boolean) {
  const calls: string[] = [];
  const upstream = createFixtureFetch();
  const f = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    calls.push(url);
    if (url.endsWith("/verify")) {
      return Response.json({ isValid: valid, invalidReason: valid ? undefined : "invalid_signature" });
    }
    if (url.endsWith("/settle")) {
      return Response.json({ success: true, transaction: "0xbase_tx_123" });
    }
    return upstream(input, init);
  }) as unknown as typeof fetch;
  return { f, calls };
}

beforeEach(() => {
  clearCoinbaseCache();
  clearGeckoCache();
});

describe("Base Stock Sentinel HTTP, x402 v2, OpenAPI, MCP & Terminal", () => {
  it("keeps package.json, server.json, and SERVICE_VERSION synchronized (v0.3.0, description <= 100c)", () => {
    expect(pkg.name).toBe("base-stock-sentinel-mcp");
    expect(pkg.version).toBe("0.3.0");
    expect(serverManifest.name).toBe("io.github.xgbtxy/base-stock-sentinel-mcp");
    expect(serverManifest.version).toBe("0.3.0");
    expect(serverManifest.description.length).toBeLessThanOrEqual(100);
    expect(SERVICE_VERSION).toBe("0.3.0");
  });

  it("GET /health lists prices and read_only flag; 404/405/400 behave correctly", async () => {
    const r = await handle(new Request("https://b20.test/health"), ENV);
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({
      name: "base-stock-sentinel-mcp",
      version: "0.3.0",
      read_only: true,
      prices_usdc: {
        stock_inspect: "0.01",
        stock_compare: "0.02",
        multiplier_radar: "0.01",
        stock_execution_plan: "0.01",
      },
    });

    expect((await handle(new Request("https://b20.test/unknown"), ENV)).status).toBe(404);
    expect((await handle(new Request("https://b20.test/mcp"), ENV)).status).toBe(405);
    expect((await handle(new Request("https://b20.test/api/stock-inspect"), ENV)).status).toBe(405);
    expect((await handle(new Request("https://b20.test/api/stock-execution-plan"), ENV)).status).toBe(405);
    expect((await handle(new Request("https://b20.test/api/catalog", { method: "POST" }), ENV)).status).toBe(405);
    expect((await handle(new Request("https://b20.test/mcp", { method: "POST", headers: HDR, body: "{" }), ENV)).status).toBe(400);
  });

  it("GET /favicon.ico returns SVG icon and GET /llms.txt advertises all routes and disclaimer", async () => {
    const fav = await handle(new Request("https://b20.test/favicon.ico"), ENV);
    expect(fav.status).toBe(200);
    expect(fav.headers.get("content-type")).toContain("image/svg+xml");

    const llms = await handle(new Request("https://b20.test/llms.txt"), ENV);
    expect(llms.status).toBe(200);
    const txt = await llms.text();
    expect(txt).toContain("base-stock-sentinel-mcp (v0.3.0)");
    expect(txt).toContain("/api/stock-inspect");
    expect(txt).toContain("/api/stock-compare");
    expect(txt).toContain("/api/multiplier-radar");
    expect(txt).toContain("/api/stock-execution-plan");
    expect(txt).toContain("/api/catalog");
    expect(txt).toContain("Not investment advice");
  });

  it("GET /api/catalog supports ?demo=1 with zero outbound fetches and highlights multiplier != 1", async () => {
    const mustNotFetch = (async () => {
      throw new Error("demo catalog must not fetch");
    }) as unknown as typeof fetch;

    const r = await handle(new Request("https://b20.test/api/catalog?demo=1"), ENV, mustNotFetch);
    expect(r.status).toBe(200);
    const j = (await r.json()) as {
      dataSource: string;
      total: number;
      adjustedCount: number;
      protocol: { chain_id: string };
      tokens: Array<{ symbol: string; isAdjusted: boolean; multiplierDriftBps: number }>;
    };
    expect(j.dataSource).toBe("fixture_demo");
    expect(j.total).toBe(5);
    expect(j.adjustedCount).toBe(3); // THINc, AAPLc, GOOGLc
    expect(j.protocol.chain_id).toBe("8453");
    expect(j.tokens.some((t) => t.symbol === "GOOGLc" && t.isAdjusted)).toBe(true);

    const adjOnly = await handle(new Request("https://b20.test/api/catalog?demo=1&only_adjusted=true"), ENV, mustNotFetch);
    const aj = (await adjOnly.json()) as { tokens: Array<{ isAdjusted: boolean }> };
    expect(aj.tokens).toHaveLength(3);
    expect(aj.tokens.every((t) => t.isAdjusted)).toBe(true);
  });

  it("GET /.well-known/x402 returns x402 v2 Base-USDC discovery manifest with dynamic resources, endpoints & 4 tools", async () => {
    const r = await handle(new Request("https://b20.test/.well-known/x402"), ENV);
    expect(r.status).toBe(200);
    expect(r.headers.get("Access-Control-Allow-Origin")).toBe("*");
    const m = (await r.json()) as {
      x402Version: number;
      service: string;
      version: string;
      network: string;
      asset: string;
      payTo: string;
      resources: string[];
      endpoints: Record<string, { method: string; paid: boolean; priceUsd: string }>;
      tools: Array<{ name: string; endpoint: string; priceUsd: string; priceAtomic: string }>;
    };
    expect(m).toMatchObject({
      x402Version: 2,
      service: "base-stock-sentinel-mcp",
      version: "0.3.0",
      network: "eip155:8453",
      asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
      payTo: ENV.PAY_TO,
    });
    expect(m.resources).toEqual([
      "https://b20.test/api/stock-inspect",
      "https://b20.test/api/stock-compare",
      "https://b20.test/api/multiplier-radar",
      "https://b20.test/api/stock-execution-plan",
    ]);
    expect(m.endpoints["/api/catalog"]).toMatchObject({ method: "GET", paid: false, priceUsd: "0" });
    expect(m.endpoints["/api/stock-execution-plan"]).toMatchObject({
      method: "POST",
      paid: true,
      priceUsd: "0.01",
    });
    expect(m.tools.map((t) => [t.name, t.priceUsd, t.priceAtomic, t.endpoint])).toEqual([
      ["stock_inspect", "0.01", "10000", "https://b20.test/api/stock-inspect"],
      ["stock_compare", "0.02", "20000", "https://b20.test/api/stock-compare"],
      ["multiplier_radar", "0.01", "10000", "https://b20.test/api/multiplier-radar"],
      ["stock_execution_plan", "0.01", "10000", "https://b20.test/api/stock-execution-plan"],
    ]);
  });

  it("GET /openapi.json is strict OpenAPI 3.1 + x402scan compliant across all 4 paid endpoints", async () => {
    const r = await handle(new Request("https://b20.test/openapi.json"), ENV);
    expect(r.status).toBe(200);
    const spec = (await r.json()) as {
      openapi: string;
      info: { title: string; version: string; "x-guidance": string; contact: { email: string } };
      servers: Array<{ url: string }>;
      paths: Record<
        string,
        {
          post: {
            operationId: string;
            "x-payment-info": { price: { mode: string; currency: string; amount: string }; protocols: unknown[] };
            requestBody: { required: boolean };
            responses: Record<string, unknown>;
          };
        }
      >;
    };
    expect(spec.openapi).toBe("3.1.0");
    expect(spec.info.title).toBe("base-stock-sentinel-mcp");
    expect(spec.info.version).toBe("0.3.0");
    expect(spec.info["x-guidance"]).toContain("/api/stock-execution-plan");
    expect(spec.info.contact.email).toBeTruthy();
    expect(spec.servers[0].url).toBe("https://b20.test");

    expect(spec.paths["/api/stock-inspect"].post["x-payment-info"]).toEqual({
      price: { mode: "fixed", currency: "USD", amount: "0.010000" },
      protocols: [{ x402: {} }],
    });
    expect(spec.paths["/api/stock-compare"].post["x-payment-info"]).toEqual({
      price: { mode: "fixed", currency: "USD", amount: "0.020000" },
      protocols: [{ x402: {} }],
    });
    expect(spec.paths["/api/multiplier-radar"].post["x-payment-info"]).toEqual({
      price: { mode: "fixed", currency: "USD", amount: "0.010000" },
      protocols: [{ x402: {} }],
    });
    expect(spec.paths["/api/stock-execution-plan"].post["x-payment-info"]).toEqual({
      price: { mode: "fixed", currency: "USD", amount: "0.010000" },
      protocols: [{ x402: {} }],
    });
    for (const p of Object.keys(spec.paths)) {
      expect(spec.paths[p].post.responses["200"], p).toBeTruthy();
      expect(spec.paths[p].post.responses["402"], p).toBeTruthy();
    }
  });

  it("enforces HTTP 402 BEFORE body validation on all 4 unpaid POST /api/* endpoints", async () => {
    for (const [path, expectedAmount] of [
      ["/api/stock-inspect", "10000"],
      ["/api/stock-compare", "20000"],
      ["/api/multiplier-radar", "10000"],
      ["/api/stock-execution-plan", "10000"],
    ]) {
      const r = await handle(new Request(`https://b20.test${path}`, { method: "POST", body: "not-json" }), ENV);
      expect(r.status, path).toBe(402);
      const hdr = JSON.parse(atob(r.headers.get("PAYMENT-REQUIRED")!));
      const body = (await r.json()) as { x402Version: number; accepts: Array<{ amount: string; network: string }> };
      expect(body).toEqual(hdr);
      expect(body.x402Version).toBe(2);
      expect(body.accepts[0].amount).toBe(expectedAmount);
      expect(body.accepts[0].network).toBe("eip155:8453");
    }
  });

  it("serves ?sample=true on all 4 paid REST routes with zero outbound fetches", async () => {
    const mustNotFetch = (async () => {
      throw new Error("sample must never make outbound requests");
    }) as unknown as typeof fetch;

    const r1 = await handle(
      new Request("https://b20.test/api/stock-inspect?sample=true", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query: "THINc" }),
      }),
      ENV,
      mustNotFetch,
    );
    expect(r1.status).toBe(200);
    expect(((await r1.json()) as { token: { symbol: string }; risk: { level: string } })).toMatchObject({
      token: { symbol: "THINc" },
      risk: { level: "CRITICAL" },
    });

    const r2 = await handle(new Request("https://b20.test/api/stock-compare?sample=true", { method: "POST" }), ENV, mustNotFetch);
    expect(r2.status).toBe(200);
    expect(((await r2.json()) as { count: number }).count).toBe(4);

    const r3 = await handle(new Request("https://b20.test/api/multiplier-radar?sample=true", { method: "POST" }), ENV, mustNotFetch);
    expect(r3.status).toBe(200);
    expect(((await r3.json()) as { summary: { adjustedCount: number } }).summary.adjustedCount).toBe(3);

    const r4 = await handle(
      new Request("https://b20.test/api/stock-execution-plan?sample=true", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query: "GOOGLc", clip_usd: 25000, max_slippage_bps: 150 }),
      }),
      ENV,
      mustNotFetch,
    );
    expect(r4.status).toBe(200);
    const plan = (await r4.json()) as {
      executionRegime: string;
      allocations: unknown[];
      strategies: { twapPlan: { trancheCount: number } };
      planDigest: string;
    };
    expect(plan.executionRegime).toBe("TWAP_REQUIRED");
    expect(plan.allocations).toHaveLength(2);
    expect(plan.strategies.twapPlan.trancheCount).toBe(3);
    expect(plan.planDigest).toMatch(/^[0-9a-f]{64}$/);
  });

  it("verifies and settles paid REST calls (including stock-execution-plan) and never settles on 400 validation / SSRF errors", async () => {
    const { f, calls } = facilitatorAndUpstream(true);
    const paid = await handle(
      new Request("https://b20.test/api/stock-execution-plan", {
        method: "POST",
        headers: { "content-type": "application/json", "PAYMENT-SIGNATURE": payHeader },
        body: JSON.stringify({ query: "NVDAc", clip_usd: 50000, max_slippage_bps: 120 }),
      }),
      ENV,
      f,
    );
    expect(paid.status).toBe(200);
    expect(JSON.parse(atob(paid.headers.get("PAYMENT-RESPONSE")!)).transaction).toBe("0xbase_tx_123");
    expect(calls.some((u) => u.endsWith("/verify"))).toBe(true);
    expect(calls.some((u) => u.endsWith("/settle"))).toBe(true);

    // SSRF attempt or out-of-range clip_usd with valid payment must fail 400 and NOT settle
    for (const badBody of [
      { query: "https://169.254.169.254/latest/meta-data" },
      { query: "GOOGLc", clip_usd: 50 },
      { query: "GOOGLc", max_slippage_bps: 5000 },
    ]) {
      const attempt = facilitatorAndUpstream(true);
      const bad = await handle(
        new Request("https://b20.test/api/stock-execution-plan", {
          method: "POST",
          headers: { "content-type": "application/json", "X-PAYMENT": payHeader },
          body: JSON.stringify(badBody),
        }),
        ENV,
        attempt.f,
      );
      expect(bad.status).toBe(400);
      expect(attempt.calls.some((u) => u.endsWith("/settle"))).toBe(false);
    }
  });

  it("rejects invalid payment signatures, malformed headers, and facilitator outage without running tool", async () => {
    const { f, calls } = facilitatorAndUpstream(false);
    const r1 = await handle(
      new Request("https://b20.test/api/stock-inspect", {
        method: "POST",
        headers: { "X-PAYMENT": payHeader, "content-type": "application/json" },
        body: JSON.stringify({ query: "NVDAc" }),
      }),
      ENV,
      f,
    );
    expect(r1.status).toBe(402);
    expect(((await r1.json()) as { error: string }).error).toBe("invalid_signature");
    expect(calls).toHaveLength(1);

    const r2 = await handle(
      new Request("https://b20.test/api/stock-inspect", {
        method: "POST",
        headers: { "X-PAYMENT": "%%%not-base64%%%" },
      }),
      ENV,
    );
    expect(r2.status).toBe(402);

    const down = (async () => {
      throw new Error("network down");
    }) as unknown as typeof fetch;
    const r3 = await handle(
      new Request("https://b20.test/api/stock-inspect", {
        method: "POST",
        headers: { "PAYMENT-SIGNATURE": payHeader },
      }),
      ENV,
      down,
    );
    expect(r3.status).toBe(402);
    expect(((await r3.json()) as { error: string }).error).toBe("facilitator unreachable");
  });

  it("FREE_DRY_RUN=true allows paid routes without payment header", async () => {
    const r = await handle(
      new Request("https://b20.test/api/stock-compare", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ queries: ["NVDAc", "THINc"], demo: true }),
      }),
      { ...ENV, FREE_DRY_RUN: "true" },
    );
    expect(r.status).toBe(200);
    const j = (await r.json()) as { recommendedRoute: { symbol: string } };
    expect(j.recommendedRoute.symbol).toBe("NVDAc");
  });

  it("MCP JSON-RPC initialize, notifications/initialized, tools/list annotations, unpaid 402, sample:true & paid call work end-to-end", async () => {
    const init = await handle(
      postMcp(rpc("initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "test", version: "1" } })),
      ENV,
    );
    expect(init.status).toBe(200);
    const initJson = (await init.json()) as { result: { serverInfo: { name: string; version: string } } };
    expect(initJson.result.serverInfo).toMatchObject({ name: "base-stock-sentinel-mcp", version: "0.3.0" });

    const notif = await handle(postMcp({ jsonrpc: "2.0", method: "notifications/initialized" }), ENV);
    expect(notif.status).toBe(202);

    const list = await handle(postMcp(rpc("tools/list", {}, 2)), ENV);
    const listJson = (await list.json()) as {
      result: {
        tools: Array<{
          name: string;
          title?: string;
          annotations?: {
            readOnlyHint?: boolean;
            destructiveHint?: boolean;
            idempotentHint?: boolean;
            openWorldHint?: boolean;
          };
        }>;
      };
    };
    expect(listJson.result.tools.map((t) => t.name).sort()).toEqual([
      "multiplier_radar",
      "sample_tools",
      "stock_compare",
      "stock_execution_plan",
      "stock_inspect",
    ]);

    for (const paidName of ["stock_inspect", "stock_compare", "multiplier_radar", "stock_execution_plan"]) {
      const toolDef = listJson.result.tools.find((t) => t.name === paidName)!;
      expect(toolDef.title, paidName).toBeTruthy();
      expect(toolDef.annotations, paidName).toEqual({
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      });
    }

    // Glama TDQS A-grade check: all 5 MCP tool descriptions start with an imperative verb and avoid parenthetical fragments
    for (const toolDef of listJson.result.tools as Array<{ name: string; description?: string }>) {
      expect(toolDef.description, toolDef.name).toMatch(/^(Inspect|Compare|Scan|Compute|List)\b/);
      expect(toolDef.description, toolDef.name).not.toMatch(/[()]/);
    }

    const freeTools = await handle(postMcp(callTool("sample_tools", {})), ENV);
    expect(freeTools.status).toBe(200);

    // Unpaid single & batch MCP calls -> 402
    const unpaid = await handle(postMcp(callTool("stock_execution_plan", { query: "GOOGLc", clip_usd: 25000 })), ENV);
    expect(unpaid.status).toBe(402);
    expect(((await unpaid.json()) as { accepts: Array<{ amount: string }> }).accepts[0].amount).toBe("10000");

    const unpaidCompare = await handle(postMcp(callTool("stock_compare", { queries: ["NVDAc", "GOOGLc"] })), ENV);
    expect(unpaidCompare.status).toBe(402);
    expect(((await unpaidCompare.json()) as { accepts: Array<{ amount: string }> }).accepts[0].amount).toBe("20000");

    const unpaidBatch = await handle(postMcp([callTool("sample_tools", {}), callTool("multiplier_radar", {})]), ENV);
    expect(unpaidBatch.status).toBe(402);

    // Free sample:true via MCP with zero outbound fetch across all 4 paid tools
    const mustNotFetch = (async () => {
      throw new Error("sample must not fetch");
    }) as unknown as typeof fetch;
    for (const tool of ["stock_inspect", "stock_compare", "multiplier_radar", "stock_execution_plan"]) {
      const res = await handle(postMcp(callTool(tool, { sample: true })), ENV, mustNotFetch);
      expect(res.status, tool).toBe(200);
    }

    // Paid MCP tool call on stock_execution_plan settles and returns PAYMENT-RESPONSE
    const { f } = facilitatorAndUpstream(true);
    const paidMcp = await handle(
      postMcp(callTool("stock_execution_plan", { query: "GOOGLc", clip_usd: 25000, max_slippage_bps: 150 }), {
        "PAYMENT-SIGNATURE": payHeader,
      }),
      ENV,
      f,
    );
    expect(paidMcp.status).toBe(200);
    expect(paidMcp.headers.get("PAYMENT-RESPONSE")).toBeTruthy();
    const mcpJson = (await paidMcp.json()) as { result: { content: Array<{ text: string }> } };
    const parsed = JSON.parse(mcpJson.result.content[0].text) as { executionRegime: string; planDigest: string };
    expect(parsed.executionRegime).toBe("TWAP_REQUIRED");
    expect(parsed.planDigest).toMatch(/^[0-9a-f]{64}$/);

    // Paid MCP tool call with SSRF or out-of-range args must NOT trigger /settle or upstream fetches
    for (const badArgs of [
      { query: "https://169.254.169.254/latest/meta-data" },
      { query: "GOOGLc", clip_usd: 10 },
      { query: "GOOGLc", max_slippage_bps: 5000 },
    ]) {
      const mcpBad = facilitatorAndUpstream(true);
      const badRes = await handle(
        postMcp(callTool("stock_execution_plan", badArgs), { "PAYMENT-SIGNATURE": payHeader }),
        ENV,
        mcpBad.f,
      );
      expect(badRes.headers.get("PAYMENT-RESPONSE")).toBeNull();
      expect(mcpBad.calls.some((u) => u.endsWith("/settle"))).toBe(false);
      expect(mcpBad.calls.every((u) => u.endsWith("/verify"))).toBe(true);
    }
  });

  it("blocks paid /mcp JSON-RPC batch bypass (400 -32600, zero settle) and never settles id-less 202 notifications", async () => {
    // (a) Paid batch [paid_tool, bogus/method] with valid PAYMENT-SIGNATURE -> 400 -32600, settleCalls === 0, zero upstream calls
    const batchAttempt = facilitatorAndUpstream(true);
    const batchRes = await handle(
      postMcp(
        [
          callTool("stock_execution_plan", { query: "GOOGLc", clip_usd: 25000 }),
          rpc("bogus/method", {}, 2),
        ],
        { "PAYMENT-SIGNATURE": payHeader },
      ),
      ENV,
      batchAttempt.f,
    );
    expect(batchRes.status).toBe(400);
    expect(batchRes.headers.get("PAYMENT-RESPONSE")).toBeNull();
    const batchJson = (await batchRes.json()) as { error: { code: number; message: string } };
    expect(batchJson.error.code).toBe(-32600);
    expect(batchJson.error.message).toBe("Paid tools/call cannot be batched; send one request per payment");
    expect(batchAttempt.calls.filter((u) => u.endsWith("/settle"))).toHaveLength(0);
    expect(batchAttempt.calls.every((u) => u.endsWith("/verify"))).toBe(true);

    // Multi-paid-tool batch is likewise rejected with 400 -32600 and zero settlement
    const multiPaidAttempt = facilitatorAndUpstream(true);
    const multiPaidRes = await handle(
      postMcp(
        [
          callTool("stock_inspect", { query: "NVDAc" }, 1),
          callTool("stock_compare", { queries: ["NVDAc", "GOOGLc"] }, 2),
        ],
        { "PAYMENT-SIGNATURE": payHeader },
      ),
      ENV,
      multiPaidAttempt.f,
    );
    expect(multiPaidRes.status).toBe(400);
    expect(((await multiPaidRes.json()) as { error: { code: number } }).error.code).toBe(-32600);
    expect(multiPaidAttempt.calls.filter((u) => u.endsWith("/settle"))).toHaveLength(0);

    // (b) Notification (no id) for a paid tools/call returns HTTP 202 and NEVER calls /verify or /settle
    const notifPaidAttempt = facilitatorAndUpstream(true);
    const notifPaidRes = await handle(
      postMcp(
        {
          jsonrpc: "2.0",
          method: "tools/call",
          params: { name: "stock_execution_plan", arguments: { query: "GOOGLc", clip_usd: 25000 } },
        },
        { "PAYMENT-SIGNATURE": payHeader },
      ),
      ENV,
      notifPaidAttempt.f,
    );
    expect(notifPaidRes.status).toBe(202);
    expect(notifPaidRes.headers.get("PAYMENT-RESPONSE")).toBeNull();
    expect(notifPaidAttempt.calls.filter((u) => u.endsWith("/settle"))).toHaveLength(0);
    expect(notifPaidAttempt.calls).toHaveLength(0);

    const notifUnpaidRes = await handle(
      postMcp({
        jsonrpc: "2.0",
        method: "tools/call",
        params: { name: "stock_inspect", arguments: { query: "NVDAc" } },
      }),
      ENV,
      notifPaidAttempt.f,
    );
    expect(notifUnpaidRes.status).toBe(202);
    expect(notifPaidAttempt.calls).toHaveLength(0);
  });

  it("OPTIONS preflight and all responses expose required x402 & MCP CORS headers", async () => {
    for (const p of ["/", "/health", "/api/catalog", "/.well-known/x402", "/openapi.json", "/mcp"]) {
      const opt = await handle(new Request(`https://b20.test${p}`, { method: "OPTIONS" }), ENV);
      expect(opt.status, p).toBe(204);
      expect(opt.headers.get("Access-Control-Allow-Origin")).toBe("*");
      expect(opt.headers.get("Access-Control-Expose-Headers")).toContain("PAYMENT-REQUIRED");
      expect(opt.headers.get("Access-Control-Expose-Headers")).toContain("PAYMENT-RESPONSE");
    }
  });

  it("GET / negotiates Interactive HTML Terminal vs JSON, has zero external CDNs, and inline JS compiles cleanly", async () => {
    // Default, */*, and JSON-preferred Accept return JSON
    for (const accept of [undefined, "*/*", "application/json", "application/json, text/html;q=0.8", "text/html;q=0"]) {
      const headers: Record<string, string> = accept ? { accept } : {};
      const r = await handle(new Request("https://b20.test/", { headers }), ENV);
      expect(r.status, String(accept)).toBe(200);
      expect(r.headers.get("content-type"), String(accept)).toContain("application/json");
      expect(r.headers.get("vary")).toContain("Accept");
    }

    // Browser Accept: text/html returns zero-CDN dark Interactive Terminal
    const htmlRes = await handle(
      new Request("https://b20.test/", {
        headers: { accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8" },
      }),
      ENV,
    );
    expect(htmlRes.status).toBe(200);
    expect(htmlRes.headers.get("content-type")).toContain("text/html");
    expect(htmlRes.headers.get("vary")).toContain("Accept");

    const html = await htmlRes.text();
    expect(html).toContain("<!DOCTYPE html>");
    expect(html).toContain("Base B20 Stock Sentinel Terminal");
    expect(html).toContain("stock_inspect");
    expect(html).toContain("stock_compare");
    expect(html).toContain("multiplier_radar");
    expect(html).toContain("stock_execution_plan");
    expect(html).toContain("Execution Split &amp; TWAP Simulator");
    expect(html).toContain('data-clip="10000"');
    expect(html).toContain('data-clip="25000"');
    expect(html).toContain('data-clip="50000"');
    expect(html).toContain(
      '<a href="https://glama.ai/mcp/connectors/io.github.xgbtxy/base-stock-sentinel-mcp" target="_blank" rel="noopener">Glama MCP Connector</a>',
    );
    expect(html).toContain('data-ticker="SNDKc"');
    expect(html).toContain("Not investment advice");
    expect(html).not.toMatch(/<script[^>]+src=/i);
    expect(html).not.toMatch(/<link[^>]+href=["']https?:/i);

    // Extract inline <script> and verify syntax compiles cleanly + single-quote XSS escaping & NO_LIQUIDITY KPI label
    const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
    expect(scriptMatch).toBeTruthy();
    expect(scriptMatch![1]).toContain('.replace(/\'/g, "&#39;")');
    expect(scriptMatch![1]).toContain('"N/A (No Liquidity)"');
    expect(scriptMatch![1]).toContain("if (comparePanelLoaded)");
    expect(scriptMatch![1]).toContain('"/api/catalog?demo=1&only_adjusted=true"');
    expect(() => new Function(scriptMatch![1])).not.toThrow();

    const escLine = scriptMatch![1].match(/const esc = [^\n]+/)?.[0];
    expect(escLine).toBeTruthy();
    const escFn = new Function(`${escLine}; return esc;`)() as (s: unknown) => string;
    expect(escFn("BAD' onclick='alert(1)\"<>&")).toBe("BAD&#39; onclick=&#39;alert(1)&quot;&lt;&gt;&amp;");

    // GET /health always returns JSON even when Accept: text/html
    const healthRes = await handle(new Request("https://b20.test/health", { headers: { accept: "text/html" } }), ENV);
    expect(healthRes.headers.get("content-type")).toContain("application/json");
  });

  it("handles unlisted 0x contract addresses gracefully in stock_execution_plan and rejects non-numeric clip_usd / max_slippage_bps", async () => {
    const unlistedAddr = "0x1234567890abcdef1234567890abcdef12345678";
    const { f } = facilitatorAndUpstream(true);

    const noLiq = await handle(
      new Request("https://b20.test/api/stock-execution-plan", {
        method: "POST",
        headers: { "content-type": "application/json", "PAYMENT-SIGNATURE": payHeader },
        body: JSON.stringify({ query: unlistedAddr, clip_usd: 10000, demo: true }),
      }),
      ENV,
      f,
    );
    expect(noLiq.status).toBe(200);
    const noLiqJson = (await noLiq.json()) as { executable: boolean; executionRegime: string };
    expect(noLiqJson.executable).toBe(false);
    expect(noLiqJson.executionRegime).toBe("NO_LIQUIDITY");

    const badType = await handle(
      new Request("https://b20.test/api/stock-execution-plan?sample=true", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query: "GOOGLc", clip_usd: "not-a-number" }),
      }),
      ENV,
    );
    expect(badType.status).toBe(400);

    // Out-of-range clip_usd / max_slippage_bps on REST fails 400 BEFORE any upstream Coinbase/GeckoTerminal fetch
    for (const outOfRange of [
      { query: "GOOGLc", clip_usd: 99 },
      { query: "GOOGLc", clip_usd: 500_001 },
      { query: "GOOGLc", max_slippage_bps: 9 },
      { query: "GOOGLc", max_slippage_bps: 1_001 },
    ]) {
      const verifyOnlyCalls: string[] = [];
      const verifyOnlyFetch = (async (input: string | URL | Request) => {
        const u = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        verifyOnlyCalls.push(u);
        if (u.endsWith("/verify")) return Response.json({ isValid: true });
        throw new Error(`unexpected outbound call: ${u}`);
      }) as unknown as typeof fetch;

      const r = await handle(
        new Request("https://b20.test/api/stock-execution-plan", {
          method: "POST",
          headers: { "content-type": "application/json", "PAYMENT-SIGNATURE": payHeader },
          body: JSON.stringify(outOfRange),
        }),
        ENV,
        verifyOnlyFetch,
      );
      expect(r.status, JSON.stringify(outOfRange)).toBe(400);
      expect(verifyOnlyCalls).toHaveLength(1);
      expect(verifyOnlyCalls[0].endsWith("/verify")).toBe(true);
    }
  });

  it("never silently substitutes GOOGLc on ?sample=true for live B20 stocks (SNDKc/TSLAc/AAPLc) and returns 404 on unknown tickers", async () => {
    const sndkToken = {
      contract_address: "0xb200000000000000000000397293Cb8cda9a10c5",
      symbol: "SNDKc",
      name: "Sandisk Corporation",
      decimals: 8,
      icon_url: "https://metadata.coinbase.com/equity_icons/sndk.png",
      total_supply: 2346.78853669,
      isin: "US80004C2008",
      multiplier: 8,
      description: "Sandisk Corporation B20 Tokenized Stock",
      first_mint_date: "2026-09-03T18:13:27Z",
      adgm_isin: "AE000A4AWGU5",
    };
    const tslaToken = {
      contract_address: "0xb2000000000000000000001e800a7f5189430cD0",
      symbol: "TSLAc",
      name: "Tesla Inc.",
      decimals: 8,
      icon_url: "https://metadata.coinbase.com/equity_icons/tsla.png",
      total_supply: 6153.29066844,
      isin: "US88160R1014",
      multiplier: 1,
      description: "Tesla Inc. B20 Tokenized Stock",
      first_mint_date: "2026-09-03T18:16:27Z",
      adgm_isin: "AE000A4AWG09",
    };

    const mockLiveAndDexScreener = (async (input: string | URL | Request) => {
      const u = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (u.endsWith("/verify")) return Response.json({ isValid: true });
      if (u.endsWith("/settle")) throw new Error("must not settle on 404");
      if (u === "https://api.coinbase.com/v1/tokenized-stocks") {
        return Response.json({ tokens: [sndkToken], next_page_token: "p2" });
      }
      if (u === "https://api.coinbase.com/v1/tokenized-stocks?page_token=p2") {
        return Response.json({ tokens: [tslaToken], next_page_token: null });
      }
      if (u === "https://api.coinbase.com/v1/tokenized-stocks/chains") {
        return Response.json({
          chains: [
            {
              chain_id: "8453",
              chain: "base",
              policy_registry_address: "0x8453000000000000000000000000000000000002",
              token_supply_manager_address: "0xD1Ca4dAcdf3231011D175351f1f02D15C7c5664C",
              token_factory_address: "0x4bA3E29E254F25E94E61C4c9d67b37027331534D",
            },
          ],
        });
      }
      // Simulate GeckoTerminal 429 -> triggers DexScreener Base fallback
      if (u.includes("api.geckoterminal.com")) {
        return new Response("rate limited", { status: 429 });
      }
      if (u === `https://api.dexscreener.com/latest/dex/tokens/${sndkToken.contract_address.toLowerCase()}`) {
        return Response.json({
          pairs: [
            {
              chainId: "base",
              dexId: "aero",
              pairAddress: "0x2836e062a3fe75943a7F4A552E2365b98E414E75",
              baseToken: { address: sndkToken.contract_address, symbol: "SNDKc" },
              quoteToken: { address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", symbol: "USDC" },
              priceUsd: "815.73",
              liquidity: { usd: 984_989.34 },
              volume: { h24: 14_217_017.56 },
              txns: { h24: { buys: 500, sells: 480 } },
            },
          ],
        });
      }
      if (u === `https://api.dexscreener.com/latest/dex/tokens/${tslaToken.contract_address.toLowerCase()}`) {
        return Response.json({
          pairs: [
            {
              chainId: "base",
              dexId: "uniswap",
              labels: ["v4"],
              pairAddress: "0x342af3dc58e331704cd79b187098e43cc7bf76b7938e3bf63aa1b2f3b2d9e965",
              baseToken: { address: tslaToken.contract_address, symbol: "TSLAc" },
              quoteToken: { address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", symbol: "USDC" },
              priceUsd: "411.96",
              liquidity: { usd: 44_605.86 },
              volume: { h24: 7_640.22 },
              txns: { h24: { buys: 20, sells: 18 } },
            },
          ],
        });
      }
      return new Response("not found", { status: 404 });
    }) as unknown as typeof fetch;

    // 1) AAPLc on ?sample=true matches calibrated fixture with REAL onchain address and ZERO outbound fetches
    const mustNotFetch = (async () => {
      throw new Error("fixture match must not fetch");
    }) as unknown as typeof fetch;
    const aaplRes = await handle(
      new Request("https://b20.test/api/stock-inspect?sample=true", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query: "AAPLc" }),
      }),
      ENV,
      mustNotFetch,
    );
    expect(aaplRes.status).toBe(200);
    const aaplJson = (await aaplRes.json()) as { token: { symbol: string; contractAddress: string }; pricing: { multiplier: number } };
    expect(aaplJson.token.symbol).toBe("AAPLc");
    expect(aaplJson.token.contractAddress).toBe("0xb200000000000000000000C2e324d24d7eEcd1fb");
    expect(aaplJson.pricing.multiplier).toBeCloseTo(1.0005003893, 6);

    // 2) SNDKc on ?sample=true resolves live paginated catalog + DexScreener Base fallback (NEVER silently becomes GOOGLc!)
    const sndkRes = await handle(
      new Request("https://b20.test/api/stock-inspect?sample=true", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query: "SNDKc" }),
      }),
      ENV,
      mockLiveAndDexScreener,
    );
    expect(sndkRes.status).toBe(200);
    const sndkJson = (await sndkRes.json()) as {
      dataSource: string;
      token: { symbol: string; contractAddress: string };
      pricing: { multiplier: number; dexPriceUsd: number; underlyingEquivalentUsd: number };
      liquidity: { totalLiquidityUsd: number };
    };
    expect(sndkJson.dataSource).toBe("live");
    expect(sndkJson.token.symbol).toBe("SNDKc");
    expect(sndkJson.token.contractAddress).toBe("0xb200000000000000000000397293Cb8cda9a10c5");
    expect(sndkJson.pricing.multiplier).toBe(8);
    expect(sndkJson.pricing.dexPriceUsd).toBe(815.73);
    expect(sndkJson.pricing.underlyingEquivalentUsd).toBeCloseTo(815.73 / 8, 2);
    expect(sndkJson.liquidity.totalLiquidityUsd).toBeCloseTo(984_989.34, 1);

    // 3) SNDKc on stock-execution-plan?sample=true and SNDKc vs TSLAc on stock-compare?sample=true never become GOOGLc
    const sndkPlanRes = await handle(
      new Request("https://b20.test/api/stock-execution-plan?sample=true", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query: "SNDKc", clip_usd: 25000 }),
      }),
      ENV,
      mockLiveAndDexScreener,
    );
    expect(sndkPlanRes.status).toBe(200);
    expect(((await sndkPlanRes.json()) as { token: { symbol: string } }).token.symbol).toBe("SNDKc");

    const cmpRes = await handle(
      new Request("https://b20.test/api/stock-compare?sample=true", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ queries: ["SNDKc", "TSLAc"] }),
      }),
      ENV,
      mockLiveAndDexScreener,
    );
    expect(cmpRes.status).toBe(200);
    const cmpJson = (await cmpRes.json()) as { ranked: Array<{ symbol: string }> };
    expect(cmpJson.ranked.map((r) => r.symbol).sort()).toEqual(["SNDKc", "TSLAc"]);

    // 4) Unknown ticker returns explicit HTTP 404 (on both ?sample=true and paid calls, with ZERO settlement)
    for (const [path, body] of [
      ["/api/stock-inspect?sample=true", { query: "NO_SUCH_B20" }],
      ["/api/stock-execution-plan?sample=true", { query: "NO_SUCH_B20", clip_usd: 10000 }],
      ["/api/stock-compare?sample=true", { queries: ["SNDKc", "NO_SUCH_B20"] }],
    ] as const) {
      const unk = await handle(
        new Request(`https://b20.test${path}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
        ENV,
        mockLiveAndDexScreener,
      );
      expect(unk.status, path).toBe(404);
      expect(((await unk.json()) as { error: string }).error).toMatch(/not found/i);
    }

    const paidUnknown = await handle(
      new Request("https://b20.test/api/stock-inspect", {
        method: "POST",
        headers: { "content-type": "application/json", "PAYMENT-SIGNATURE": payHeader },
        body: JSON.stringify({ query: "NO_SUCH_B20" }),
      }),
      ENV,
      mockLiveAndDexScreener,
    );
    expect(paidUnknown.status).toBe(404);
    expect(paidUnknown.headers.get("PAYMENT-RESPONSE")).toBeNull();

    // 5) ?sample=true with explicit demo:false fetches live catalog & pools even for fixture symbols (e.g. NVDAc live dividend drift), while THINc stays synthetic trap
    const liveNvdaToken = {
      ...sndkToken,
      contract_address: "0xb20000000000000000000078ee7ce2fE4908108C",
      symbol: "NVDAc",
      name: "NVIDIA Corporation",
      multiplier: 1.0005379395763694,
    };
    const mockLiveNvda = (async (input: string | URL | Request) => {
      const u = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (u === "https://api.coinbase.com/v1/tokenized-stocks") {
        return Response.json({ tokens: [liveNvdaToken], next_page_token: null });
      }
      if (u === "https://api.coinbase.com/v1/tokenized-stocks/chains") {
        return Response.json({ chains: [{ chain_id: "8453", chain: "base" }] });
      }
      if (u.includes("api.geckoterminal.com")) {
        return Response.json({
          data: [
            {
              id: "base_0xnvda1",
              type: "pool",
              attributes: {
                address: "0xf668e21993f0acd7ab00bb1cfbaed0df28a3c8ec",
                name: "NVDAc / USDC",
                base_token_price_usd: "128.55",
                reserve_in_usd: "1950000",
                volume_usd: { h24: "9100000" },
                fdv_usd: "10270000",
                price_change_percentage: { h24: "0.8" },
                transactions: { h24: { buys: 2100, sells: 2050, unique_traders: 950 } },
              },
              relationships: {
                base_token: { data: { id: `base_${liveNvdaToken.contract_address.toLowerCase()}`, type: "token" } },
                dex: { data: { id: "aero-slipstream-base", type: "dex" } },
              },
            },
          ],
        });
      }
      return new Response("not found", { status: 404 });
    }) as unknown as typeof fetch;

    clearCoinbaseCache();
    clearGeckoCache();
    const liveNvdaRes = await handle(
      new Request("https://b20.test/api/stock-inspect?sample=true", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query: "NVDAc", demo: false }),
      }),
      ENV,
      mockLiveNvda,
    );
    expect(liveNvdaRes.status).toBe(200);
    const liveNvdaJson = (await liveNvdaRes.json()) as {
      dataSource: string;
      pricing: { multiplier: number; multiplierDriftBps: number; dexPriceUsd: number };
    };
    expect(liveNvdaJson.dataSource).toBe("live");
    expect(liveNvdaJson.pricing.multiplier).toBeCloseTo(1.00053794, 6);
    expect(liveNvdaJson.pricing.multiplierDriftBps).toBe(5);
    expect(liveNvdaJson.pricing.dexPriceUsd).toBe(128.55);

    const trapInLiveMode = await handle(
      new Request("https://b20.test/api/stock-inspect?sample=true", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query: "THINc", demo: false }),
      }),
      ENV,
      mustNotFetch,
    );
    expect(trapInLiveMode.status).toBe(200);
    expect(((await trapInLiveMode.json()) as { risk: { level: string } }).risk.level).toBe("CRITICAL");
  });

  it("enforces fail-closed settlement on REST and MCP when facilitator /settle returns error or success=false", async () => {
    const upstream = createFixtureFetch();
    const failSettleJson = (async (input: string | URL | Request, init?: RequestInit) => {
      const u = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (u.endsWith("/verify")) return Response.json({ isValid: true });
      if (u.endsWith("/settle")) return Response.json({ success: false, errorReason: "insufficient_balance" });
      return upstream(input, init);
    }) as unknown as typeof fetch;

    const restFail = await handle(
      new Request("https://b20.test/api/stock-inspect", {
        method: "POST",
        headers: { "content-type": "application/json", "PAYMENT-SIGNATURE": payHeader },
        body: JSON.stringify({ query: "NVDAc", demo: true }),
      }),
      ENV,
      failSettleJson,
    );
    expect(restFail.status).toBe(402);
    expect(restFail.headers.get("PAYMENT-RESPONSE")).toBeNull();
    expect(restFail.headers.get("PAYMENT-REQUIRED")).toBeTruthy();
    expect(((await restFail.json()) as { error: string }).error).toBe("insufficient_balance");

    const failSettleHttp = (async (input: string | URL | Request, init?: RequestInit) => {
      const u = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (u.endsWith("/verify")) return Response.json({ isValid: true });
      if (u.endsWith("/settle")) return new Response("bad gateway", { status: 502 });
      return upstream(input, init);
    }) as unknown as typeof fetch;

    const mcpFail = await handle(
      postMcp(callTool("stock_inspect", { query: "NVDAc", demo: true }), { "PAYMENT-SIGNATURE": payHeader }),
      ENV,
      failSettleHttp,
    );
    expect(mcpFail.status).toBe(402);
    expect(mcpFail.headers.get("PAYMENT-RESPONSE")).toBeNull();
    expect(mcpFail.headers.get("PAYMENT-REQUIRED")).toBeTruthy();
    expect(((await mcpFail.json()) as { error: string }).error).toContain("HTTP 502");
  });

  it("supports @x402/mcp _meta['x402/payment'] (object & base64) and emits result._meta['x402/payment-response']", async () => {
    const paymentObj = { x402Version: 2, payload: { sig: "0xmcp_b20" } };

    // 1) Object _meta["x402/payment"] without HTTP payment header
    const { f: f1, calls: c1 } = facilitatorAndUpstream(true);
    const resObj = await handle(
      postMcp({
        jsonrpc: "2.0",
        id: 51,
        method: "tools/call",
        params: {
          name: "stock_execution_plan",
          arguments: { query: "GOOGLc", clip_usd: 25000, max_slippage_bps: 150 },
          _meta: { "x402/payment": paymentObj },
        },
      }),
      ENV,
      f1,
    );
    expect(resObj.status).toBe(200);
    expect(c1.some((u) => u.endsWith("/verify"))).toBe(true);
    expect(c1.some((u) => u.endsWith("/settle"))).toBe(true);
    expect(JSON.parse(atob(resObj.headers.get("PAYMENT-RESPONSE")!)).transaction).toBe("0xbase_tx_123");
    const jsonObj = (await resObj.json()) as { result: { content: Array<{ text: string }>; _meta: Record<string, unknown> } };
    expect(jsonObj.result._meta["x402/payment-response"]).toEqual({ success: true, transaction: "0xbase_tx_123" });
    expect(JSON.parse(jsonObj.result.content[0].text).executionRegime).toBe("TWAP_REQUIRED");

    // 2) Base64 _meta["x402/payment"] without HTTP payment header
    const { f: f2, calls: c2 } = facilitatorAndUpstream(true);
    const resB64 = await handle(
      postMcp({
        jsonrpc: "2.0",
        id: 52,
        method: "tools/call",
        params: {
          name: "stock_inspect",
          arguments: { query: "NVDAc", demo: true },
          _meta: { "x402/payment": payHeader },
        },
      }),
      ENV,
      f2,
    );
    expect(resB64.status).toBe(200);
    expect(c2.some((u) => u.endsWith("/settle"))).toBe(true);
    const jsonB64 = (await resB64.json()) as { result: { _meta: Record<string, unknown> } };
    expect(jsonB64.result._meta["x402/payment-response"]).toEqual({ success: true, transaction: "0xbase_tx_123" });

    // 3) Malformed _meta["x402/payment"] returns 402 without hitting facilitator
    const { f: fBad, calls: cBad } = facilitatorAndUpstream(true);
    const badRes = await handle(
      postMcp({
        jsonrpc: "2.0",
        id: 53,
        method: "tools/call",
        params: {
          name: "stock_inspect",
          arguments: { query: "NVDAc", demo: true },
          _meta: { "x402/payment": "%%%malformed%%%" },
        },
      }),
      ENV,
      fBad,
    );
    expect(badRes.status).toBe(402);
    expect(cBad).toEqual([]);

    // 4) SSRF/validation error with _meta["x402/payment"] never settles
    const { f: fSsrf, calls: cSsrf } = facilitatorAndUpstream(true);
    const ssrfRes = await handle(
      postMcp({
        jsonrpc: "2.0",
        id: 54,
        method: "tools/call",
        params: {
          name: "stock_execution_plan",
          arguments: { query: "GOOGLc", clip_usd: 10 },
          _meta: { "x402/payment": paymentObj },
        },
      }),
      ENV,
      fSsrf,
    );
    expect(ssrfRes.headers.get("PAYMENT-RESPONSE")).toBeNull();
    expect(cSsrf.some((u) => u.endsWith("/settle"))).toBe(false);
    expect(cSsrf.some((u) => u.endsWith("/verify"))).toBe(true);
  });
});
