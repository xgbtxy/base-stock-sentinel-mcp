import { describe, expect, it } from "vitest";
import { createFixtureFetch } from "../src/core/fixtures";
import {
  BUILDER_CODE_EXTENSION_KEY,
  BUILDER_CODE_SCHEMA,
  ERC_8021_MARKER,
  buildBuilderCodeDiagnostics,
  declareBuilderCodeExtension,
  encodeSchema0DataSuffix,
  encodeSchema2DataSuffix,
  isValidBuilderCode,
  parseSchema0DataSuffix,
  parseSchema2DataSuffix,
  resolveBuilderCode,
  validateClientBuilderCodeEcho,
} from "../src/erc8021";
import { handle, type Env } from "../src/index";

const ENV_BASE: Env = { PAY_TO: "0x" + "2".repeat(40) };
const HDR = { "content-type": "application/json", accept: "application/json, text/event-stream" };

function mockFacilitatorAndFixtures() {
  const upstream = createFixtureFetch();
  const bodies: Array<{ url: string; body: any }> = [];
  const f = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.endsWith("/verify") || url.endsWith("/settle")) {
      bodies.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null });
      if (url.endsWith("/verify")) return Response.json({ isValid: true });
      return Response.json({ success: true, transaction: "0xbase_b20_erc8021_tx" });
    }
    return upstream(input, init);
  }) as unknown as typeof fetch;
  return { f, bodies };
}

describe("ERC-8021 Builder Code codec & spec vectors", () => {
  it("validates official ^[a-z0-9_]{1,32}$ builder code pattern", () => {
    expect(isValidBuilderCode("a")).toBe(true);
    expect(isValidBuilderCode("bc_b7k3p9da")).toBe(true);
    expect(isValidBuilderCode("a".repeat(32))).toBe(true);

    for (const bad of ["", "A", "bc_MyApp", "bc-hyphen", "has space", "a".repeat(33), "bc.dot", undefined]) {
      expect(isValidBuilderCode(bad), String(bad)).toBe(false);
    }

    expect(resolveBuilderCode(undefined)).toEqual({ configured: false, valid: true });
    expect(resolveBuilderCode("   ")).toEqual({ configured: false, valid: true });
    expect(resolveBuilderCode("  bc_b7k3p9da  ")).toEqual({ configured: true, valid: true, code: "bc_b7k3p9da" });
    expect(resolveBuilderCode("INVALID-CODE")).toEqual({ configured: false, valid: false });
  });

  it("matches official wevm/ox ERC-8021 Schema 0 vector and round-trips calldata", () => {
    const suffix = encodeSchema0DataSuffix(["baseapp", "morpho"]);
    expect(suffix).toBe("0x626173656170702c6d6f7270686f0e0080218021802180218021802180218021");
    expect(parseSchema0DataSuffix(suffix)).toEqual(["baseapp", "morpho"]);

    const fullCalldata = `0xa9059cbb${"00".repeat(64)}${suffix.slice(2)}`;
    expect(parseSchema0DataSuffix(fullCalldata)).toEqual(["baseapp", "morpho"]);

    expect(() => encodeSchema0DataSuffix([])).toThrow();
    expect(() => encodeSchema0DataSuffix(["BAD-CODE"])).toThrow();
    expect(parseSchema0DataSuffix("0x1234")).toBeUndefined();
  });

  it("matches all 3 official x402-foundation/x402 ERC-8021 Schema 2 CBOR vectors", () => {
    // Vector 1: {"a": "bc_myapp"}
    const v1 = encodeSchema2DataSuffix({ a: "bc_myapp" });
    expect(v1).toBe(`0xa161616862635f6d79617070000c02${ERC_8021_MARKER}`);
    expect(parseSchema2DataSuffix(v1)).toEqual({ a: "bc_myapp" });

    // Vector 2: {"a": "bc_myapp", "w": "bc_myfacilitator"}
    const v2 = encodeSchema2DataSuffix({ a: "bc_myapp", w: "bc_myfacilitator" });
    expect(v2).toBe(`0xa261616862635f6d7961707061777062635f6d79666163696c697461746f72001f02${ERC_8021_MARKER}`);
    expect(parseSchema2DataSuffix(v2)).toEqual({ a: "bc_myapp", w: "bc_myfacilitator" });

    // Vector 3: {"a": "bc_myapp", "w": "bc_myfacilitator", "m": {"x402Example": 7}}
    const v3 = encodeSchema2DataSuffix({ a: "bc_myapp", w: "bc_myfacilitator", m: { x402Example: 7 } });
    expect(v3).toBe(
      `0xa361616862635f6d7961707061777062635f6d79666163696c697461746f72616da16b783430324578616d706c6507002f02${ERC_8021_MARKER}`,
    );
    expect(parseSchema2DataSuffix(`0xdeadbeef${v3.slice(2)}`)).toEqual({
      a: "bc_myapp",
      w: "bc_myfacilitator",
      m: { x402Example: 7n },
    });

    const v4 = encodeSchema2DataSuffix({
      a: "bc_b20",
      s: ["bc_client", "bc_sdk"],
      m: { x402LongKey: "ok", x402A: [1, 2] },
    });
    expect(parseSchema2DataSuffix(v4)).toEqual({
      a: "bc_b20",
      s: ["bc_client", "bc_sdk"],
      m: { x402A: [1n, 2n], x402LongKey: "ok" },
    });

    expect(() => encodeSchema2DataSuffix({})).toThrow();
    expect(() => encodeSchema2DataSuffix({ a: "BAD" })).toThrow();
    expect(() => encodeSchema2DataSuffix({ s: Array.from({ length: 12 }, (_, i) => `c${i}`) })).toThrow();
    expect(() => encodeSchema2DataSuffix({ m: { x402Bad: 1.5 } })).toThrow();
    expect(parseSchema2DataSuffix(encodeSchema0DataSuffix(["bc_myapp"]))).toBeUndefined();
  });

  it("declares official x402 builder-code extension & validates echo rules", () => {
    const ext = declareBuilderCodeExtension("bc_b20_sentinel");
    expect(ext).toEqual({ info: { a: "bc_b20_sentinel" }, schema: BUILDER_CODE_SCHEMA });
    expect(declareBuilderCodeExtension("bc_b20_sentinel", ["bc_sdk_1"]).info).toEqual({
      a: "bc_b20_sentinel",
      s: ["bc_sdk_1"],
    });
    expect(() => declareBuilderCodeExtension("BAD-CODE")).toThrow();
    expect(() => declareBuilderCodeExtension("bc_b20_sentinel", ["a", "b", "c", "d", "e", "f"])).toThrow();

    expect(validateClientBuilderCodeEcho({ x402Version: 2 }, "bc_b20_sentinel")).toEqual({ ok: true });
    expect(
      validateClientBuilderCodeEcho(
        { extensions: { [BUILDER_CODE_EXTENSION_KEY]: { info: { a: "bc_b20_sentinel", s: ["bc_cli"] } } } },
        "bc_b20_sentinel",
      ),
    ).toEqual({ ok: true });
    expect(
      validateClientBuilderCodeEcho(
        { extensions: { [BUILDER_CODE_EXTENSION_KEY]: { info: { a: "bc_wrong" } } } },
        "bc_b20_sentinel",
      ),
    ).toEqual({ ok: false, error: "extension_echo_mismatch" });
    expect(
      validateClientBuilderCodeEcho(
        { extensions: { [BUILDER_CODE_EXTENSION_KEY]: { info: { a: "bc_spoof" } } } },
        undefined,
      ),
    ).toEqual({ ok: false, error: "extension_echo_mismatch" });
    expect(
      validateClientBuilderCodeEcho(
        {
          extensions: {
            [BUILDER_CODE_EXTENSION_KEY]: {
              info: { s: Array.from({ length: 11 }, (_, i) => `s_${i}`) },
            },
          },
        },
        "bc_b20_sentinel",
      ),
    ).toEqual({ ok: false, error: "extension_echo_mismatch" });
  });

  it("produces clean diagnostics for unset, valid, and invalid BASE_BUILDER_CODE", () => {
    expect(buildBuilderCodeDiagnostics(undefined)).toEqual({
      standard: "ERC-8021",
      extension: "builder-code",
      configured: false,
    });
    expect(buildBuilderCodeDiagnostics("BAD-CODE!")).toEqual({
      standard: "ERC-8021",
      extension: "builder-code",
      configured: false,
      valid: false,
    });
    const diag = buildBuilderCodeDiagnostics("bc_b20_sentinel");
    expect(diag.configured).toBe(true);
    expect(diag.code).toBe("bc_b20_sentinel");
    expect(parseSchema0DataSuffix(diag.dataSuffixSchema0!)).toEqual(["bc_b20_sentinel"]);
    expect(parseSchema2DataSuffix(diag.dataSuffixSchema2!)).toEqual({ a: "bc_b20_sentinel" });
  });
});

describe("base-stock-sentinel-mcp ERC-8021 HTTP & x402 integration", () => {
  it("stays 100% backward compatible when BASE_BUILDER_CODE is unset", async () => {
    const r402 = await handle(new Request("https://b20.test/api/stock-inspect", { method: "POST" }), ENV_BASE);
    expect(r402.status).toBe(402);
    const body402: any = await r402.json();
    expect(body402.extensions?.["builder-code"]).toBeUndefined();
    expect(body402.extensions?.bazaar).toBeDefined();
    expect(JSON.parse(atob(r402.headers.get("PAYMENT-REQUIRED")!))).toEqual(body402);

    const well: any = await (await handle(new Request("https://b20.test/.well-known/x402"), ENV_BASE)).json();
    expect(well.extensions).toBeUndefined();
    expect(well.builderCode).toBeUndefined();

    const health: any = await (await handle(new Request("https://b20.test/health"), ENV_BASE)).json();
    expect(health.builder_code).toBeUndefined();
  });

  it("attaches x402 builder-code extension & ERC-8021 telemetry when BASE_BUILDER_CODE is configured", async () => {
    const env: Env = { ...ENV_BASE, BASE_BUILDER_CODE: "bc_b20_sentinel" };

    // REST 402
    const rRest = await handle(new Request("https://b20.test/api/stock-execution-plan", { method: "POST" }), env);
    expect(rRest.status).toBe(402);
    const bodyRest: any = await rRest.json();
    expect(bodyRest.extensions?.["builder-code"]).toEqual(declareBuilderCodeExtension("bc_b20_sentinel"));
    expect(bodyRest.extensions?.bazaar).toBeDefined();
    expect(JSON.parse(atob(rRest.headers.get("PAYMENT-REQUIRED")!))).toEqual(bodyRest);

    // MCP 402
    const rMcp = await handle(
      new Request("https://b20.test/mcp", {
        method: "POST",
        headers: HDR,
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "stock_inspect", arguments: { query: "NVDAc" } },
        }),
      }),
      env,
    );
    expect(rMcp.status).toBe(402);
    const bodyMcp: any = await rMcp.json();
    expect(bodyMcp.extensions["builder-code"].info).toEqual({ a: "bc_b20_sentinel" });

    // /.well-known/x402
    const well: any = await (await handle(new Request("https://b20.test/.well-known/x402"), env)).json();
    expect(well.extensions["builder-code"]).toEqual(declareBuilderCodeExtension("bc_b20_sentinel"));
    expect(well.builderCode).toEqual({
      standard: "ERC-8021",
      code: "bc_b20_sentinel",
      dataSuffixSchema0: encodeSchema0DataSuffix(["bc_b20_sentinel"]),
      dataSuffixSchema2: encodeSchema2DataSuffix({ a: "bc_b20_sentinel" }),
    });

    // /health
    const health: any = await (await handle(new Request("https://b20.test/health"), env)).json();
    expect(health.builder_code).toMatchObject({
      standard: "ERC-8021",
      extension: "builder-code",
      configured: true,
      code: "bc_b20_sentinel",
      dataSuffixSchema0: encodeSchema0DataSuffix(["bc_b20_sentinel"]),
      dataSuffixSchema2: encodeSchema2DataSuffix({ a: "bc_b20_sentinel" }),
    });
  });

  it("forwards matching client builder-code echo to facilitator and rejects mismatched echo before verify", async () => {
    const env: Env = { ...ENV_BASE, BASE_BUILDER_CODE: "bc_b20_sentinel" };

    // Matching echo -> forwards to facilitator and settles
    const okFac = mockFacilitatorAndFixtures();
    const okPayload = btoa(
      JSON.stringify({
        x402Version: 2,
        payload: { sig: "0xok" },
        extensions: { "builder-code": { info: { a: "bc_b20_sentinel", s: ["bc_agent"] } } },
      }),
    );
    const okRes = await handle(
      new Request("https://b20.test/api/stock-inspect", {
        method: "POST",
        headers: { "content-type": "application/json", "PAYMENT-SIGNATURE": okPayload },
        body: JSON.stringify({ query: "NVDAc", demo: true }),
      }),
      env,
      okFac.f,
    );
    expect(okRes.status).toBe(200);
    expect(okFac.bodies.map((b) => b.url.split("/").pop())).toEqual(["verify", "settle"]);
    expect(okFac.bodies[0].body.paymentPayload.extensions["builder-code"].info).toEqual({
      a: "bc_b20_sentinel",
      s: ["bc_agent"],
    });

    // Mismatched `a` -> rejected BEFORE calling facilitator
    const badFac = mockFacilitatorAndFixtures();
    const badPayload = btoa(
      JSON.stringify({
        x402Version: 2,
        payload: { sig: "0xok" },
        extensions: { "builder-code": { info: { a: "bc_hijack" } } },
      }),
    );
    const badRes = await handle(
      new Request("https://b20.test/api/stock-inspect", {
        method: "POST",
        headers: { "content-type": "application/json", "PAYMENT-SIGNATURE": badPayload },
        body: JSON.stringify({ query: "NVDAc", demo: true }),
      }),
      env,
      badFac.f,
    );
    expect(badRes.status).toBe(402);
    expect(((await badRes.json()) as any).error).toBe("extension_echo_mismatch");
    expect(badFac.bodies).toHaveLength(0);
  });

  it("ignores invalid BASE_BUILDER_CODE safely without crashing or emitting malformed extensions", async () => {
    const env: Env = { ...ENV_BASE, BASE_BUILDER_CODE: "INVALID-CODE!" };
    const r402 = await handle(new Request("https://b20.test/api/stock-inspect", { method: "POST" }), env);
    expect(r402.status).toBe(402);
    expect(((await r402.json()) as any).extensions?.["builder-code"]).toBeUndefined();

    const health: any = await (await handle(new Request("https://b20.test/health"), env)).json();
    expect(health.builder_code).toEqual({
      standard: "ERC-8021",
      extension: "builder-code",
      configured: false,
      valid: false,
    });
  });
});
