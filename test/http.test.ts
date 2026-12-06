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
const callTool = (name: string, args: unknown) => rpc("tools/call", { name, arguments: args });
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
  it("keeps package.json, server.json, and SERVICE_VERSION synchronized (v0.1.0, description <= 100c)", () => {
    expect(pkg.name).toBe("base-stock-sentinel-mcp");
    expect(pkg.version).toBe("0.1.0");
    expect(serverManifest.name).toBe("io.github.xgbtxy/base-stock-sentinel-mcp");
    expect(serverManifest.version).toBe("0.1.0");
    expect(serverManifest.description.length).toBeLessThanOrEqual(100);
    expect(SERVICE_VERSION).toBe("0.1.0");
  });

  it("GET /health lists prices and read_only flag; 404/405/400 behave correctly", async () => {
    const r = await handle(new Request("https://b20.test/health"), ENV);
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({
      name: "base-stock-sentinel-mcp",
      version: "0.1.0",
      read_only: true,
      prices_usdc: { stock_inspect: "0.01", stock_compare: "0.02", multiplier_radar: "0.01" },
    });

    expect((await handle(new Request("https://b20.test/unknown"), ENV)).status).toBe(404);
    expect((await handle(new Request("https://b20.test/mcp"), ENV)).status).toBe(405);
    expect((await handle(new Request("https://b20.test/api/stock-inspect"), ENV)).status).toBe(405);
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
    expect(txt).toContain("base-stock-sentinel-mcp");
    expect(txt).toContain("/api/stock-inspect");
    expect(txt).toContain("/api/stock-compare");
    expect(txt).toContain("/api/multiplier-radar");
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

  it("GET /.well-known/x402 returns x402 v2 Base-USDC discovery manifest", async () => {
    const r = await handle(new Request("https://b20.test/.well-known/x402"), ENV);
    expect(r.status).toBe(200);
    expect(r.headers.get("Access-Control-Allow-Origin")).toBe("*");
    const m = (await r.json()) as {
      x402Version: number;
      service: string;
      network: string;
      asset: string;
      payTo: string;
      tools: Array<{ name: string; priceUsd: string; priceAtomic: string }>;
    };
    expect(m).toMatchObject({
      x402Version: 2,
      service: "base-stock-sentinel-mcp",
      network: "eip155:8453",
      asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
      payTo: ENV.PAY_TO,
    });
    expect(m.tools.map((t) => [t.name, t.priceUsd, t.priceAtomic])).toEqual([
      ["stock_inspect", "0.01", "10000"],
      ["stock_compare", "0.02", "20000"],
      ["multiplier_radar", "0.01", "10000"],
    ]);
  });

  it("GET /openapi.json is strict OpenAPI 3.1 + x402scan compliant (x-payment-info, x-guidance, 402 response)", async () => {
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
    expect(spec.info.version).toBe("0.1.0");
    expect(spec.info["x-guidance"]).toContain("/api/stock-inspect");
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
    for (const p of Object.keys(spec.paths)) {
      expect(spec.paths[p].post.responses["200"], p).toBeTruthy();
      expect(spec.paths[p].post.responses["402"], p).toBeTruthy();
    }
  });

  it("enforces HTTP 402 BEFORE body validation on unpaid POST /api/* endpoints", async () => {
    for (const [path, expectedAmount] of [
      ["/api/stock-inspect", "10000"],
      ["/api/stock-compare", "20000"],
      ["/api/multiplier-radar", "10000"],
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

  it("serves ?sample=true on all 3 paid REST routes with zero outbound fetches", async () => {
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
  });

  it("verifies and settles paid REST calls and never settles on 400 validation / SSRF errors", async () => {
    const { f, calls } = facilitatorAndUpstream(true);
    const paid = await handle(
      new Request("https://b20.test/api/stock-inspect", {
        method: "POST",
        headers: { "content-type": "application/json", "PAYMENT-SIGNATURE": payHeader },
        body: JSON.stringify({ query: "GOOGLc" }),
      }),
      ENV,
      f,
    );
    expect(paid.status).toBe(200);
    expect(JSON.parse(atob(paid.headers.get("PAYMENT-RESPONSE")!)).transaction).toBe("0xbase_tx_123");
    expect(calls.some((u) => u.endsWith("/verify"))).toBe(true);
    expect(calls.some((u) => u.endsWith("/settle"))).toBe(true);

    // SSRF attempt with valid payment must fail 400 and NOT settle
    const ssrf = facilitatorAndUpstream(true);
    const bad = await handle(
      new Request("https://b20.test/api/stock-inspect", {
        method: "POST",
        headers: { "content-type": "application/json", "X-PAYMENT": payHeader },
        body: JSON.stringify({ query: "https://169.254.169.254/latest/meta-data" }),
      }),
      ENV,
      ssrf.f,
    );
    expect(bad.status).toBe(400);
    expect(ssrf.calls.some((u) => u.endsWith("/settle"))).toBe(false);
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

  it("MCP JSON-RPC initialize, tools/list, sample_tools, unpaid 402, batch 402, sample:true & paid call work end-to-end", async () => {
    const init = await handle(
      postMcp(rpc("initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "test", version: "1" } })),
      ENV,
    );
    expect(init.status).toBe(200);
    const initJson = (await init.json()) as { result: { serverInfo: { name: string; version: string } } };
    expect(initJson.result.serverInfo).toMatchObject({ name: "base-stock-sentinel-mcp", version: "0.1.0" });

    const list = await handle(postMcp(rpc("tools/list", {}, 2)), ENV);
    const listJson = (await list.json()) as { result: { tools: Array<{ name: string }> } };
    expect(listJson.result.tools.map((t) => t.name).sort()).toEqual([
      "multiplier_radar",
      "sample_tools",
      "stock_compare",
      "stock_inspect",
    ]);

    const freeTools = await handle(postMcp(callTool("sample_tools", {})), ENV);
    expect(freeTools.status).toBe(200);

    // Unpaid single & batch MCP calls -> 402
    const unpaid = await handle(postMcp(callTool("stock_compare", { queries: ["NVDAc", "GOOGLc"] })), ENV);
    expect(unpaid.status).toBe(402);
    expect(((await unpaid.json()) as { accepts: Array<{ amount: string }> }).accepts[0].amount).toBe("20000");

    const unpaidBatch = await handle(postMcp([callTool("sample_tools", {}), callTool("multiplier_radar", {})]), ENV);
    expect(unpaidBatch.status).toBe(402);

    // Free sample:true via MCP with zero outbound fetch
    const mustNotFetch = (async () => {
      throw new Error("sample must not fetch");
    }) as unknown as typeof fetch;
    for (const tool of ["stock_inspect", "stock_compare", "multiplier_radar"]) {
      const res = await handle(postMcp(callTool(tool, { sample: true })), ENV, mustNotFetch);
      expect(res.status, tool).toBe(200);
    }

    // Paid MCP tool call settles and returns PAYMENT-RESPONSE
    const { f } = facilitatorAndUpstream(true);
    const paidMcp = await handle(
      postMcp(callTool("multiplier_radar", { only_adjusted: true }), { "PAYMENT-SIGNATURE": payHeader }),
      ENV,
      f,
    );
    expect(paidMcp.status).toBe(200);
    expect(paidMcp.headers.get("PAYMENT-RESPONSE")).toBeTruthy();
    const mcpJson = (await paidMcp.json()) as { result: { content: Array<{ text: string }> } };
    const parsed = JSON.parse(mcpJson.result.content[0].text) as { summary: { adjustedCount: number } };
    expect(parsed.summary.adjustedCount).toBe(3);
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
    expect(html).toContain("Not investment advice");
    expect(html).not.toMatch(/<script[^>]+src=/i);
    expect(html).not.toMatch(/<link[^>]+href=["']https?:/i);

    // Extract inline <script> and verify syntax compiles cleanly with new Function()
    const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
    expect(scriptMatch).toBeTruthy();
    expect(() => new Function(scriptMatch![1])).not.toThrow();

    // GET /health always returns JSON even when Accept: text/html
    const healthRes = await handle(new Request("https://b20.test/health", { headers: { accept: "text/html" } }), ENV);
    expect(healthRes.headers.get("content-type")).toContain("application/json");
  });
});
