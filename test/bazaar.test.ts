import { describe, expect, it } from "vitest";
import glamaManifest from "../glama.json";
import { BAZAAR_EXTENSION_KEY, buildResourceServiceMetadata, declareBazaarExtension } from "../src/bazaar";
import { BUILDER_CODE_EXTENSION_KEY } from "../src/erc8021";
import { API_ROUTES, handle, type Env } from "../src/index";
import { API_SCHEMAS, TOOL_BAZAAR_EXAMPLES } from "../src/schemas";
import { PRICES, type PaidTool } from "../src/tools";
import { buildRequirements, decodeUtf8Base64, paymentRequiredResponse } from "../src/x402";

const ENV: Env = { PAY_TO: "0x" + "2".repeat(40) };
const HDR = { "content-type": "application/json", accept: "application/json, text/event-stream" };

function hasExternalSchemaRef(node: unknown): boolean {
  if (!node || typeof node !== "object") return false;
  if (Array.isArray(node)) return node.some(hasExternalSchemaRef);
  for (const [key, val] of Object.entries(node as Record<string, unknown>)) {
    if ((key === "$ref" || key === "$id") && typeof val === "string" && !val.startsWith("#")) {
      return true;
    }
    if (hasExternalSchemaRef(val)) return true;
  }
  return false;
}

describe("x402 Bazaar v2 extension & Glama manifest (base-stock-sentinel-mcp)", () => {
  it("ships a valid glama.json matching Glama maintainer schema", () => {
    expect(glamaManifest.$schema).toBe("https://glama.ai/mcp/schemas/server.json");
    expect(glamaManifest.maintainers).toEqual(["xgbtxy"]);
  });

  it("emits spec-compliant HTTP bazaar metadata & serviceName/tags/iconUrl on all 4 paid REST 402 routes", async () => {
    for (const [routePath, tool] of Object.entries(API_ROUTES) as Array<[string, PaidTool]>) {
      const res = await handle(new Request(`https://b20.test${routePath}`, { method: "POST" }), ENV);
      expect(res.status, routePath).toBe(402);

      const headerVal = res.headers.get("PAYMENT-REQUIRED")!;
      expect(headerVal.length, `${routePath} header size`).toBeLessThan(6144);

      const body = (await res.json()) as any;
      expect(JSON.parse(decodeUtf8Base64(headerVal))).toEqual(body);

      expect(body.resource).toMatchObject({
        url: `https://b20.test${routePath}`,
        mimeType: "application/json",
        serviceName: "base-stock-sentinel-mcp",
        tags: ["mcp", "base", "b20", "defi", "x402"],
        iconUrl: "https://b20.test/favicon.ico",
      });

      const bazaar = body.extensions?.[BAZAAR_EXTENSION_KEY];
      expect(bazaar, routePath).toBeDefined();
      expect(bazaar.info.input).toMatchObject({
        type: "http",
        method: "POST",
        bodyType: "json",
        body: TOOL_BAZAAR_EXAMPLES[tool].input,
      });
      expect(bazaar.info.output).toEqual({
        type: "json",
        example: TOOL_BAZAAR_EXAMPLES[tool].output,
      });
      expect(bazaar.schema.$schema).toBe("https://json-schema.org/draft/2020-12/schema");
      expect(bazaar.schema.properties.input.required).toEqual(["type", "method", "bodyType", "body"]);
      expect(hasExternalSchemaRef(bazaar.schema)).toBe(false);

      const reqRequired = (API_SCHEMAS[tool].req.required as string[] | undefined) || [];
      for (const reqKey of reqRequired) {
        expect(bazaar.info.input.body).toHaveProperty(reqKey);
      }
      const resRequired = (API_SCHEMAS[tool].res.required as string[] | undefined) || [];
      for (const resKey of resRequired) {
        expect(bazaar.info.output.example).toHaveProperty(resKey);
      }
    }
  });

  it("emits spec-compliant MCP bazaar metadata on all 4 paid MCP tools/call 402 responses", async () => {
    for (const tool of Object.keys(PRICES) as PaidTool[]) {
      const res = await handle(
        new Request("https://b20.test/mcp", {
          method: "POST",
          headers: HDR,
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: tool, arguments: {} } }),
        }),
        ENV,
      );
      expect(res.status, tool).toBe(402);
      const headerVal = res.headers.get("PAYMENT-REQUIRED")!;
      expect(headerVal.length, `${tool} mcp header size`).toBeLessThan(6144);
      const body = (await res.json()) as any;
      const bazaar = body.extensions?.[BAZAAR_EXTENSION_KEY];
      expect(bazaar, tool).toBeDefined();
      expect(bazaar.info.input).toMatchObject({
        type: "mcp",
        toolName: tool,
        transport: "streamable-http",
        inputSchema: API_SCHEMAS[tool].req,
        example: TOOL_BAZAAR_EXAMPLES[tool].input,
      });
      expect(bazaar.schema.properties.input.required).toEqual(["type", "toolName", "inputSchema"]);
      expect(hasExternalSchemaRef(bazaar.schema)).toBe(false);
    }
  });

  it("keeps worst-case production PAYMENT-REQUIRED headers (< 6144 B) across all 4 tools with max BASE_BUILDER_CODE", async () => {
    const prodOrigin = "https://base-stock-sentinel-mcp.yan8925298.workers.dev";
    const prodEnv: Env = { ...ENV, BASE_BUILDER_CODE: "bc_" + "a".repeat(29) };
    const restMap: Record<PaidTool, string> = {
      stock_inspect: "/api/stock-inspect",
      stock_compare: "/api/stock-compare",
      multiplier_radar: "/api/multiplier-radar",
      stock_execution_plan: "/api/stock-execution-plan",
    };

    for (const tool of Object.keys(PRICES) as PaidTool[]) {
      const httpRes = await handle(new Request(`${prodOrigin}${restMap[tool]}`, { method: "POST" }), prodEnv);
      expect(httpRes.status, `${tool} http`).toBe(402);
      expect(httpRes.headers.get("PAYMENT-REQUIRED")!.length, `${tool} http header`).toBeLessThan(6144);
      const httpBody = (await httpRes.json()) as any;
      expect(httpBody.extensions[BAZAAR_EXTENSION_KEY]).toEqual(declareBazaarExtension(tool, "http"));
      expect(httpBody.extensions[BUILDER_CODE_EXTENSION_KEY].info.a).toBe(prodEnv.BASE_BUILDER_CODE);

      const mcpRes = await handle(
        new Request(`${prodOrigin}/mcp`, {
          method: "POST",
          headers: HDR,
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: tool, arguments: {} } }),
        }),
        prodEnv,
      );
      expect(mcpRes.status, `${tool} mcp`).toBe(402);
      expect(mcpRes.headers.get("PAYMENT-REQUIRED")!.length, `${tool} mcp header`).toBeLessThan(6144);
      const mcpBody = (await mcpRes.json()) as any;
      expect(mcpBody.extensions[BAZAAR_EXTENSION_KEY]).toEqual(declareBazaarExtension(tool, "mcp"));
      expect(mcpBody.extensions[BUILDER_CODE_EXTENSION_KEY].info.a).toBe(prodEnv.BASE_BUILDER_CODE);
    }
  });

  it("handles UTF-8 non-ASCII characters safely and omits iconUrl on private/IP hosts", async () => {
    const req = buildRequirements(
      ENV,
      "0.01",
      "https://base-stock-sentinel-mcp.yan8925298.workers.dev/api/stock-inspect?q=中文测试",
      "base-stock-sentinel-mcp tool stock_inspect",
    );
    const res = paymentRequiredResponse(req, "payment required", undefined, undefined, buildResourceServiceMetadata(req.resource));
    expect(res.status).toBe(402);
    const decoded = JSON.parse(decodeUtf8Base64(res.headers.get("PAYMENT-REQUIRED")!));
    expect(decoded.resource.url).toContain("中文测试");

    expect(buildResourceServiceMetadata("http://localhost:8787/mcp").iconUrl).toBeUndefined();
    expect(buildResourceServiceMetadata("https://127.0.0.1/mcp").iconUrl).toBeUndefined();
    expect(buildResourceServiceMetadata("https://base-stock-sentinel-mcp.yan8925298.workers.dev/mcp").iconUrl).toBe(
      "https://base-stock-sentinel-mcp.yan8925298.workers.dev/favicon.ico",
    );
  });
});
