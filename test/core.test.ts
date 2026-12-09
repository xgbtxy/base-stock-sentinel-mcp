import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  ANALYTICS_SCHEMA_VERSION,
  analyzeStock,
  buildExecutionPlan,
  buildMultiplierRadar,
  compareStocks,
  computeSlippageCurve,
  extractCounterpartySymbol,
  isDormantGhostPool,
  isStandardSettlementPool,
  MIN_ROUTABLE_POOL_USD,
  SAFE_SLIPPAGE_PCT,
} from "../src/core/analytics";
import {
  clearCoinbaseCache,
  COINBASE_B20_CHAINS_URL,
  COINBASE_B20_TOKENS_URL,
  fetchB20Catalog,
  MAX_CATALOG_PAGES,
  resolveToken,
  validateStockQuery,
} from "../src/core/coinbase";
import {
  DEXSCREENER_SEARCH_PREFIX,
  DEXSCREENER_TOKENS_PREFIX,
  fetchDexScreenerBasePools,
} from "../src/core/dexscreener";
import {
  BASE_CHAIN_FIXTURE,
  createFixtureFetch,
  FIXTURE_POOLS,
  FIXTURE_TOKENS,
  getFixturePools,
} from "../src/core/fixtures";
import { clearGeckoCache, fetchTokenPools } from "../src/core/gecko";
import { fetchJsonWithRetry } from "../src/core/httpRetry";
import type { DexPool } from "../src/core/types";
import { runPaidTool } from "../src/tools";

beforeEach(() => {
  clearCoinbaseCache();
  clearGeckoCache();
});

describe("core analytics & B20 pricing", () => {
  it("computes B20 corporate-action multiplier adjusted price and drift bps accurately", async () => {
    const googl = FIXTURE_TOKENS.find((t) => t.symbol === "GOOGLc")!;
    const pools = getFixturePools(googl.contract_address);
    const report = await analyzeStock(googl, pools, BASE_CHAIN_FIXTURE, "fixture_demo");

    expect(report.pricing.multiplier).toBeCloseTo(1.0003771186767842, 8);
    expect(report.pricing.isMultiplierAdjusted).toBe(true);
    expect(report.pricing.multiplierDriftBps).toBe(4);
    expect(report.pricing.underlyingEquivalentUsd).toBeLessThan(report.pricing.dexPriceUsd);
    expect(report.pricing.underlyingEquivalentUsd).toBeCloseTo(
      report.pricing.dexPriceUsd / googl.multiplier,
      3,
    );
    expect(report.risk.tags).toContain("MULTIPLIER_DRIFT");
  });

  it("computes monotonic 3-tier ($1k/$10k/$50k) constant-product slippage curve and exact <=1.5% maxSafeTradeUsd", () => {
    const { tiers, maxSafeTradeUsd } = computeSlippageCurve(1_000_000, 100);
    // One-sided depth = $500,000 -> safe cap = 500000 * (0.015 / 0.985) = 7614
    expect(maxSafeTradeUsd).toBe(7614);
    expect(tiers.map((t) => t.tradeSizeUsd)).toEqual([1_000, 10_000, 50_000]);
    expect(tiers[0].slippagePct).toBeLessThan(tiers[1].slippagePct);
    expect(tiers[1].slippagePct).toBeLessThan(tiers[2].slippagePct);
    expect(tiers[0].safe).toBe(true); // $1,000 -> ~0.20% <= 1.5%
    expect(tiers[1].safe).toBe(false); // $10,000 -> ~1.96% > 1.5%
    expect(tiers[2].slippagePct).toBeCloseTo(9.09, 2);
    expect(tiers[0].estimatedOutputUsd).toBeGreaterThan(995);
    expect(SAFE_SLIPPAGE_PCT).toBe(1.5);
  });

  it("handles zero liquidity pools gracefully with 100% slippage and zero maxSafeTradeUsd", () => {
    const { tiers, maxSafeTradeUsd } = computeSlippageCurve(0, 50);
    expect(maxSafeTradeUsd).toBe(0);
    expect(tiers.every((t) => t.slippagePct === 100 && t.safe === false && t.estimatedOutputUsd === 0)).toBe(true);
  });

  it("scores deep multi-pool NVDAc as LOW risk and thin single-pool THINc as CRITICAL trap", async () => {
    const nvda = FIXTURE_TOKENS.find((t) => t.symbol === "NVDAc")!;
    const thin = FIXTURE_TOKENS.find((t) => t.symbol === "THINc")!;

    const nvdaReport = await analyzeStock(nvda, getFixturePools(nvda.contract_address), BASE_CHAIN_FIXTURE, "fixture_demo");
    const thinReport = await analyzeStock(thin, getFixturePools(thin.contract_address), BASE_CHAIN_FIXTURE, "fixture_demo");

    expect(nvdaReport.risk.level).toBe("LOW");
    expect(nvdaReport.risk.score).toBeLessThan(25);
    expect(nvdaReport.liquidity.poolCount).toBe(2);
    expect(nvdaReport.liquidity.crossPoolSpreadBps).toBeGreaterThan(0);
    expect(nvdaReport.liquidity.crossPoolSpreadBps).toBeLessThan(50);

    expect(thinReport.risk.level).toBe("CRITICAL");
    expect(thinReport.risk.score).toBeGreaterThanOrEqual(75);
    expect(thinReport.risk.tags).toEqual(
      expect.arrayContaining([
        "THIN_LIQUIDITY",
        "SINGLE_POOL_CONCENTRATION",
        "HIGH_TURNOVER",
        "MULTIPLIER_DRIFT",
        "SUPPLY_MISMATCH",
      ]),
    );
    expect(thinReport.slippage.maxSafeTradeUsd).toBeLessThan(100);
  });

  it("triggers CROSS_POOL_DISPERSION when multi-pool prices diverge >= 50 bps", async () => {
    const mstr = FIXTURE_TOKENS.find((t) => t.symbol === "MSTRc")!;
    const pools = getFixturePools(mstr.contract_address);
    const report = await analyzeStock(mstr, pools, BASE_CHAIN_FIXTURE, "fixture_demo");
    expect(report.liquidity.crossPoolSpreadBps).toBeGreaterThanOrEqual(50);
    expect(report.risk.tags).toContain("CROSS_POOL_DISPERSION");
  });

  it("produces deterministic SHA-256 decisionDigest across identical runs", async () => {
    const nvda = FIXTURE_TOKENS.find((t) => t.symbol === "NVDAc")!;
    const pools = getFixturePools(nvda.contract_address);
    const r1 = await analyzeStock(nvda, pools, BASE_CHAIN_FIXTURE, "fixture_demo");
    const r2 = await analyzeStock(nvda, [...pools].reverse(), BASE_CHAIN_FIXTURE, "fixture_demo");

    expect(r1.decisionDigest).toMatch(/^[0-9a-f]{64}$/);
    expect(r1.decisionDigest).toBe(r2.decisionDigest);
  });

  it("ranks stocks in compareStocks and triggers noSafePick when all candidates are HIGH/CRITICAL", async () => {
    const reports = await Promise.all(
      ["THINc", "MSTRc", "NVDAc", "GOOGLc"].map((sym) => {
        const tok = FIXTURE_TOKENS.find((t) => t.symbol === sym)!;
        return analyzeStock(tok, getFixturePools(tok.contract_address), BASE_CHAIN_FIXTURE, "fixture_demo");
      }),
    );

    const cmp = await compareStocks(reports);
    expect(cmp.count).toBe(4);
    expect(cmp.ranked[0].symbol).toBe("NVDAc");
    expect(cmp.ranked[cmp.ranked.length - 1].symbol).toBe("THINc");
    expect(cmp.noSafePick).toBe(false);
    expect(cmp.recommendedRoute?.symbol).toBe("NVDAc");
    expect(cmp.highestRiskWarning.symbol).toBe("THINc");
    expect(cmp.comparisonDigest).toMatch(/^[0-9a-f]{64}$/);

    // Construct two CRITICAL reports to test NO SAFE PICK guard
    const thinTok = FIXTURE_TOKENS.find((t) => t.symbol === "THINc")!;
    const thinA = await analyzeStock(thinTok, getFixturePools(thinTok.contract_address), BASE_CHAIN_FIXTURE, "fixture_demo");
    const thinB = await analyzeStock(
      { ...thinTok, symbol: "TRAP2c", contract_address: "0xb200000000000000000000dead00000000009999" },
      [],
      BASE_CHAIN_FIXTURE,
      "fixture_demo",
    );
    const unsafeCmp = await compareStocks([thinA, thinB]);
    expect(unsafeCmp.noSafePick).toBe(true);
    expect(unsafeCmp.recommendedRoute).toBeNull();
  });

  it("buildMultiplierRadar filters adjusted tokens, classifies splits vs dividends, and ranks supply leaders", () => {
    const tokens = [
      ...FIXTURE_TOKENS,
      {
        ...FIXTURE_TOKENS[0],
        symbol: "SNDKc",
        name: "Sandisk Corporation",
        contract_address: "0xb200000000000000000000397293Cb8cda9a10c5",
        multiplier: 8,
        total_supply: 2292.5,
      },
    ];
    const radar = buildMultiplierRadar(tokens, BASE_CHAIN_FIXTURE, "live", { onlyAdjusted: true });
    expect(radar.summary.totalCatalogTokens).toBe(6);
    expect(radar.summary.adjustedCount).toBe(4);
    expect(radar.summary.majorSplitCount).toBe(1);
    expect(radar.summary.dividendDriftCount).toBe(3);
    expect(radar.summary.topAdjustedSymbol).toBe("SNDKc");
    expect(radar.items[0].corporateActionClass).toBe("SPLIT_OR_MAJOR_ADJUSTMENT");
    expect(radar.items.every((i) => i.isAdjusted)).toBe(true);
    expect(radar.topSupplyLeaders).toHaveLength(5);
  });
});

describe("core fetchers, caching, fallback & SSRF input validation", () => {
  it("fetches Coinbase B20 catalog via mock fetch, caches it, and gracefully falls back on HTTP 429", async () => {
    let calls = 0;
    const baseFetch = createFixtureFetch();
    const countedFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      calls++;
      return baseFetch(input, init);
    }) as unknown as typeof fetch;

    const first = await fetchB20Catalog({}, countedFetch);
    expect(first.dataSource).toBe("live");
    expect(first.tokens).toHaveLength(5);
    expect(calls).toBe(2); // tokens + chains

    const second = await fetchB20Catalog({}, countedFetch);
    expect(second.dataSource).toBe("live");
    expect(calls).toBe(2); // served from TTL cache

    clearCoinbaseCache();
    const rateLimited = (async () => new Response("rate limited", { status: 429 })) as unknown as typeof fetch;
    const fallback = await fetchB20Catalog({}, rateLimited);
    expect(fallback.dataSource).toBe("fixture_fallback");
    expect(fallback.tokens.length).toBe(5);
  });

  it("parses GeckoTerminal pool price correctly when B20 token is the quote token", async () => {
    const addr = "0xb20000000000000000000078ee7ce2fe4908108c";
    const quoteSideFetch = (async () =>
      Response.json({
        data: [
          {
            id: "base_0x999",
            type: "pool",
            attributes: {
              address: "0x9999999999999999999999999999999999999999",
              name: "WETH / NVDAc 0.05%",
              base_token_price_usd: "2500.00",
              quote_token_price_usd: "135.25",
              reserve_in_usd: "500000",
              volume_usd: { h24: "1200000" },
              fdv_usd: "10800000",
              price_change_percentage: { h24: "1.5" },
              transactions: { h24: { buys: 50, sells: 45, unique_traders: 40 } },
              pool_created_at: "2026-10-25T00:00:00Z",
            },
            relationships: {
              base_token: { data: { id: "base_0x4200000000000000000000000000000000000006", type: "token" } },
              dex: { data: { id: "uniswap-v3-base", type: "dex" } },
            },
          },
        ],
      })) as unknown as typeof fetch;

    const res = await fetchTokenPools(addr, {}, quoteSideFetch);
    expect(res.dataSource).toBe("live");
    expect(res.pools).toHaveLength(1);
    expect(res.pools[0].tokenPriceUsd).toBe(135.25);
    expect(res.pools[0].dex).toBe("uniswap-v3-base");
  });

  it("resolves tickers case-insensitively, with or without trailing 'c', and by 0x address", () => {
    expect(resolveToken("nvda", FIXTURE_TOKENS)?.symbol).toBe("NVDAc");
    expect(resolveToken("GOOGLc", FIXTURE_TOKENS)?.symbol).toBe("GOOGLc");
    expect(resolveToken("0xb2000000000000000000002d0ba3164cc74f58b7", FIXTURE_TOKENS)?.symbol).toBe("GOOGLc");
  });

  it("blocks SSRF URLs, path traversal, and malformed addresses in query and GeckoTerminal fetcher", async () => {
    for (const bad of [
      "",
      "http://169.254.169.254/latest/meta-data",
      "https://evil.test/tokens",
      "../../etc/passwd",
      "NVDAc?foo=bar",
      "NVDAc#frag",
      "0x1234",
      "NVDAc;rm -rf /",
    ]) {
      expect(() => validateStockQuery(bad), bad).toThrow();
    }

    await expect(fetchTokenPools("https://169.254.169.254/pools")).rejects.toThrow(/valid 42-character/i);
    await expect(fetchTokenPools("../other")).rejects.toThrow(/valid 42-character/i);
  });

  it("verifies fixture pool keys match all 5 fixture tokens and real Base B20 contract addresses", () => {
    const bySym = Object.fromEntries(FIXTURE_TOKENS.map((t) => [t.symbol, t]));
    expect(bySym.AAPLc.contract_address).toBe("0xb200000000000000000000C2e324d24d7eEcd1fb");
    expect(bySym.NVDAc.contract_address).toBe("0xb20000000000000000000078ee7ce2fE4908108C");
    expect(bySym.GOOGLc.contract_address).toBe("0xb2000000000000000000002D0BA3164cc74f58B7");
    expect(bySym.MSTRc.contract_address).toBe("0xb2000000000000000000004884b426556b92883d");

    for (const t of FIXTURE_TOKENS) {
      const pools: DexPool[] = FIXTURE_POOLS[t.contract_address.toLowerCase()];
      expect(pools.length, t.symbol).toBeGreaterThanOrEqual(1);
    }

    // Also verifies base ticker ending in "c" (e.g. "BAC" -> "BACc") resolves cleanly
    const extra = [
      ...FIXTURE_TOKENS,
      {
        ...FIXTURE_TOKENS[0],
        symbol: "BACc",
        name: "Bank of America",
        contract_address: "0xb20000000000000000000000000000000000bacc",
      },
    ];
    expect(resolveToken("BAC", extra)?.symbol).toBe("BACc");
  });

  it("follows Coinbase next_page_token across multiple pages, deduplicates contracts, and enforces page cap", async () => {
    const pageUrls: string[] = [];
    const sndk = {
      ...FIXTURE_TOKENS[0],
      symbol: "SNDKc",
      name: "Sandisk Corporation",
      contract_address: "0xb200000000000000000000397293Cb8cda9a10c5",
      multiplier: 8,
    };
    const tsla = {
      ...FIXTURE_TOKENS[0],
      symbol: "TSLAc",
      name: "Tesla Inc.",
      contract_address: "0xb2000000000000000000001e800a7f5189430cD0",
      multiplier: 1,
    };

    const paginatedFetch = (async (input: string | URL | Request) => {
      const u = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      pageUrls.push(u);
      if (u === COINBASE_B20_CHAINS_URL) {
        return Response.json({ chains: [BASE_CHAIN_FIXTURE] });
      }
      if (u === COINBASE_B20_TOKENS_URL) {
        return Response.json({
          tokens: FIXTURE_TOKENS.slice(0, 2),
          next_page_token: "tok_page_2",
        });
      }
      if (u === `${COINBASE_B20_TOKENS_URL}?page_token=tok_page_2`) {
        // Include an intentional duplicate of FIXTURE_TOKENS[1] to verify deduplication
        return Response.json({
          tokens: [FIXTURE_TOKENS[1], FIXTURE_TOKENS[2], FIXTURE_TOKENS[3]],
          next_page_token: "tok_page_3",
        });
      }
      if (u === `${COINBASE_B20_TOKENS_URL}?page_token=tok_page_3`) {
        return Response.json({
          tokens: [sndk, tsla],
          next_page_token: null,
        });
      }
      return new Response("not found", { status: 404 });
    }) as unknown as typeof fetch;

    const first = await fetchB20Catalog({}, paginatedFetch);
    expect(first.dataSource).toBe("live");
    expect(first.tokens.map((t) => t.symbol)).toEqual(["NVDAc", "GOOGLc", "MSTRc", "AAPLc", "SNDKc", "TSLAc"]);
    expect(pageUrls.filter((u) => u.startsWith(COINBASE_B20_TOKENS_URL) && u !== COINBASE_B20_CHAINS_URL)).toHaveLength(3);

    // Second call hits in-memory TTL cache without re-fetching 3 pages
    const beforeCached = pageUrls.length;
    const second = await fetchB20Catalog({}, paginatedFetch);
    expect(second.tokens).toHaveLength(6);
    expect(pageUrls.length).toBe(beforeCached);

    // Safety cap & repeated-token loop guard: infinite distinct page tokens stop at MAX_CATALOG_PAGES
    clearCoinbaseCache();
    let pageCalls = 0;
    const infiniteFetch = (async (input: string | URL | Request) => {
      const u = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (u === COINBASE_B20_CHAINS_URL) return Response.json({ chains: [BASE_CHAIN_FIXTURE] });
      pageCalls++;
      const hex = pageCalls.toString(16).padStart(40, "0");
      return Response.json({
        tokens: [{ ...FIXTURE_TOKENS[0], symbol: `T${pageCalls}c`, contract_address: `0x${hex}` }],
        next_page_token: `next_${pageCalls}`,
      });
    }) as unknown as typeof fetch;

    const capped = await fetchB20Catalog({}, infiniteFetch);
    expect(pageCalls).toBe(MAX_CATALOG_PAGES);
    expect(capped.tokens).toHaveLength(MAX_CATALOG_PAGES);
  });

  it("falls back from GeckoTerminal HTTP 429 or empty pools to DexScreener Base API with strict chainId & contract filtering", async () => {
    const aaplAddr = "0xb200000000000000000000C2e324d24d7eEcd1fb";
    const aaplLower = aaplAddr.toLowerCase();
    const seenUrls: string[] = [];

    const gecko429ThenDexScreener = (async (input: string | URL | Request) => {
      const u = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      seenUrls.push(u);
      if (u.includes("api.geckoterminal.com")) {
        return new Response("Too Many Requests", { status: 429 });
      }
      if (u === `${DEXSCREENER_TOKENS_PREFIX}${aaplLower}`) {
        return Response.json({
          pairs: [
            // Non-Base chain must be filtered out
            {
              chainId: "ethereum",
              dexId: "uniswap",
              pairAddress: "0x1111111111111111111111111111111111111111",
              baseToken: { address: aaplAddr, symbol: "AAPLc" },
              quoteToken: { address: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", symbol: "USDC" },
              priceUsd: "999.00",
              liquidity: { usd: 9_000_000 },
              volume: { h24: 1_000_000 },
            },
            // Spoofed Base token with wrong contract address must be filtered out
            {
              chainId: "base",
              dexId: "uniswap",
              pairAddress: "0x2222222222222222222222222222222222222222",
              baseToken: { address: "0xdead000000000000000000000000000000000000", symbol: "AAPLc" },
              quoteToken: { address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", symbol: "USDC" },
              priceUsd: "1.00",
              liquidity: { usd: 5_000_000 },
              volume: { h24: 500_000 },
            },
            // Valid Base Aerodrome Slipstream pool (base side)
            {
              chainId: "base",
              dexId: "aero",
              pairAddress: "0xF5FCB9CDAFcE67d50AfEf298F88E709d2B946BA6",
              baseToken: { address: aaplAddr, symbol: "AAPLc" },
              quoteToken: { address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", symbol: "USDC" },
              priceUsd: "346.16",
              priceNative: "346.16",
              liquidity: { usd: 359_520.8 },
              volume: { h24: 4_330_584.93 },
              fdv: 2_213_557,
              priceChange: { h24: 0.24 },
              txns: { h24: { buys: 2378, sells: 2630 } },
            },
            // Valid Base Uniswap V3 pool where AAPLc sits on quote side (WETH/AAPLc: $2500 / 7.22 = ~$346.26)
            {
              chainId: "base",
              dexId: "uniswap",
              labels: ["v3"],
              pairAddress: "0x3333333333333333333333333333333333333333",
              baseToken: { address: "0x4200000000000000000000000000000000000006", symbol: "WETH" },
              quoteToken: { address: aaplAddr, symbol: "AAPLc" },
              priceUsd: "2500.00",
              priceNative: "7.22",
              liquidity: { usd: 92_000 },
              volume: { h24: 120_000 },
              txns: { h24: { buys: 40, sells: 60 } },
            },
          ],
        });
      }
      return new Response("not found", { status: 404 });
    }) as unknown as typeof fetch;

    const res = await fetchTokenPools(aaplAddr, { symbol: "AAPLc" }, gecko429ThenDexScreener);
    expect(res.dataSource).toBe("live");
    expect(res.provider).toBe("dexscreener");
    expect(res.pools).toHaveLength(2);
    expect(res.pools[0].dex).toBe("aero-slipstream-base");
    expect(res.pools[0].tokenPriceUsd).toBe(346.16);
    expect(res.pools[0].reserveUsd).toBe(359_520.8);
    expect(res.pools[0].volume24hUsd).toBe(4_330_584.93);
    expect(res.pools[1].dex).toBe("uniswap-v3-base");
    expect(res.pools[1].tokenPriceUsd).toBeCloseTo(2500 / 7.22, 4);
    expect(res.pools[1].buys24h).toBe(60); // inverted from base sells when B20 token is quote side
    expect(seenUrls.some((u) => u.includes("api.dexscreener.com/latest/dex/tokens/"))).toBe(true);

    // GeckoTerminal empty [] + DexScreener /tokens empty -> falls back to DexScreener /search?q=SNDKc (strict address match)
    clearGeckoCache();
    const sndkAddr = "0xb200000000000000000000397293Cb8cda9a10c5";
    const searchFallbackFetch = (async (input: string | URL | Request) => {
      const u = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (u.includes("api.geckoterminal.com")) return Response.json({ data: [] });
      if (u.startsWith(DEXSCREENER_TOKENS_PREFIX)) return Response.json({ pairs: [] });
      if (u === `${DEXSCREENER_SEARCH_PREFIX}SNDKc`) {
        return Response.json({
          pairs: [
            {
              chainId: "base",
              dexId: "aero",
              pairAddress: "0x2836e062a3fe75943a7F4A552E2365b98E414E75",
              baseToken: { address: sndkAddr, symbol: "SNDKc" },
              quoteToken: { address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", symbol: "USDC" },
              priceUsd: "815.73",
              liquidity: { usd: 984_989.34 },
              volume: { h24: 14_217_017.56 },
            },
            {
              chainId: "base",
              dexId: "aero",
              pairAddress: "0x9999999999999999999999999999999999999999",
              baseToken: { address: "0x000000000000000000000000000000000000beef", symbol: "SNDKc" },
              quoteToken: { address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", symbol: "USDC" },
              priceUsd: "1.23",
              liquidity: { usd: 99_999_999 },
            },
          ],
        });
      }
      return new Response("not found", { status: 404 });
    }) as unknown as typeof fetch;

    const searchRes = await fetchTokenPools(sndkAddr, { symbol: "SNDKc" }, searchFallbackFetch);
    expect(searchRes.dataSource).toBe("live");
    expect(searchRes.provider).toBe("dexscreener");
    expect(searchRes.pools).toHaveLength(1);
    expect(searchRes.pools[0].tokenPriceUsd).toBe(815.73);
    expect(searchRes.pools[0].reserveUsd).toBe(984_989.34);

    // Direct DexScreener invalid address guard + dual-outage fixture fallback
    await expect(fetchDexScreenerBasePools("not-an-address")).rejects.toThrow(/valid 42-character/i);
    clearGeckoCache();
    const bothDown = (async () => new Response("rate limited", { status: 429 })) as unknown as typeof fetch;
    const fb = await fetchTokenPools(aaplAddr, { symbol: "AAPLc" }, bothDown);
    expect(fb.dataSource).toBe("fixture_fallback");
    expect(fb.provider).toBe("fixture");
    expect(fb.pools.length).toBeGreaterThanOrEqual(1);
  });
});

describe("stock_execution_plan: KKT optimal multi-pool split, TWAP tranching & boundary conditions", () => {
  it("proves KKT dx_i ∝ R_i strictly minimizes constant-product multi-pool slippage and computes TWAP tranches on GOOGLc", async () => {
    const googl = FIXTURE_TOKENS.find((t) => t.symbol === "GOOGLc")!;
    const pools = getFixturePools(googl.contract_address);
    const plan = await buildExecutionPlan(googl, pools, BASE_CHAIN_FIXTURE, "fixture_demo", {
      clipUsd: 25_000,
      maxSlippageBps: 150,
    });

    expect(plan.schemaVersion).toBe(ANALYTICS_SCHEMA_VERSION);
    expect(plan.executable).toBe(true);
    expect(plan.executionRegime).toBe("TWAP_REQUIRED");
    expect(plan.liquidityFilter.eligiblePoolCount).toBe(2);
    expect(plan.liquidityFilter.filteredDustPoolCount).toBe(0);
    expect(plan.allocations).toHaveLength(2);

    // GOOGLc pools: $940k (R_1 = $470k, 75.2%) and $310k (R_2 = $155k, 24.8%), R_total = $625k
    expect(plan.allocations[0].weight).toBeCloseTo(0.752, 5);
    expect(plan.allocations[1].weight).toBeCloseTo(0.248, 5);
    expect(plan.allocations[0].allocationUsd).toBe(18_800);
    expect(plan.allocations[1].allocationUsd).toBe(6_200);

    // Equalized marginal depth ratio dx_i / R_i and equalized per-pool slippage bps
    const r0 = plan.allocations[0].allocationUsd / plan.allocations[0].oneSidedDepthUsd;
    const r1 = plan.allocations[1].allocationUsd / plan.allocations[1].oneSidedDepthUsd;
    expect(r0).toBeCloseTo(r1, 8);
    expect(plan.allocations[0].poolSlippageBps).toBe(plan.allocations[1].poolSlippageBps);

    // Numerical optimality check: perturbing optimal weights w* = (0.752, 0.248) strictly increases total slippage loss
    const R1 = 470_000;
    const R2 = 155_000;
    const D = 25_000;
    const lossAtWeight = (w: number) => {
      const d1 = D * w;
      const d2 = D * (1 - w);
      return d1 * (d1 / (R1 + d1)) + d2 * (d2 / (R2 + d2));
    };
    const optimalLoss = lossAtWeight(R1 / (R1 + R2));
    for (const altW of [0, 0.25, 0.5, 0.65, 0.72, 0.78, 0.85, 1.0]) {
      expect(lossAtWeight(altW), `weight=${altW}`).toBeGreaterThan(optimalLoss);
    }

    // Naive ($25k in Pool 1 -> 505.05 bps) vs Optimal Split (384.62 bps) vs 3-Tranche TWAP (131.58 bps <= 150 bps)
    expect(plan.strategies.naiveSinglePool.slippageBps).toBeCloseTo(505.05, 2);
    expect(plan.strategies.optimalMultiPoolSplit.slippageBps).toBeCloseTo(384.62, 2);
    expect(plan.strategies.savings.splitVsNaiveBps).toBeCloseTo(120.44, 1);
    expect(plan.strategies.savings.splitVsNaiveUsd).toBeCloseTo(301.09, 1);

    expect(plan.strategies.twapPlan.recommended).toBe(true);
    expect(plan.strategies.twapPlan.trancheCount).toBe(3);
    expect(plan.strategies.twapPlan.trancheClipUsd).toBeCloseTo(8333.33, 2);
    expect(plan.strategies.twapPlan.perTrancheSlippageBps).toBeLessThanOrEqual(150);
    expect(plan.strategies.twapPlan.withinBudget).toBe(true);
    // Exact math proof wording & exact GOOGLc TWAP savings ($933.68 -> ~$934)
    expect(plan.mathProofSummary.optimalityCondition).toContain(
      "equalizes marginal output (R_total / (R_total + D))^2 and average slippage D / (R_total + D)",
    );
    expect(plan.strategies.savings.twapVsNaiveUsd).toBeCloseTo(933.68, 2);
    expect(plan.strategies.savings.twapVsSplitUsd).toBeGreaterThan(630);

    // Corporate-action multiplier advisory & order-independent SHA-256 planDigest
    expect(plan.multiplierAdvisory.isAdjusted).toBe(true);
    expect(plan.multiplierAdvisory.multiplierDriftBps).toBe(4);
    expect(plan.multiplierAdvisory.advisory).toContain("dexPrice / multiplier");
    expect(plan.planDigest).toMatch(/^[0-9a-f]{64}$/);

    const reversedPlan = await buildExecutionPlan(googl, [...pools].reverse(), BASE_CHAIN_FIXTURE, "fixture_demo", {
      clipUsd: 25_000,
      maxSlippageBps: 150,
    });
    expect(reversedPlan.planDigest).toBe(plan.planDigest);
  });

  it("identifies SINGLE_CLIP_OPTIMAL without unnecessary TWAP when optimal split already satisfies max_slippage_bps", async () => {
    const nvda = FIXTURE_TOKENS.find((t) => t.symbol === "NVDAc")!;
    const pools = getFixturePools(nvda.contract_address);
    const plan = await buildExecutionPlan(nvda, pools, BASE_CHAIN_FIXTURE, "fixture_demo", {
      clipUsd: 10_000,
      maxSlippageBps: 150,
    });

    expect(plan.executable).toBe(true);
    expect(plan.executionRegime).toBe("SINGLE_CLIP_OPTIMAL");
    expect(plan.strategies.optimalMultiPoolSplit.withinBudget).toBe(true);
    expect(plan.strategies.optimalMultiPoolSplit.slippageBps).toBeLessThan(plan.strategies.naiveSinglePool.slippageBps);
    expect(plan.strategies.twapPlan.recommended).toBe(false);
    expect(plan.strategies.twapPlan.trancheCount).toBe(1);
    expect(plan.strategies.savings.splitVsNaiveBps).toBeGreaterThan(40);
    expect(plan.strategies.savings.twapVsSplitBps).toBe(0);
  });

  it("handles single-pool boundary (THINc) with zero split-vs-naive delta and exact TWAP budget compliance", async () => {
    const thin = FIXTURE_TOKENS.find((t) => t.symbol === "THINc")!;
    const pools = getFixturePools(thin.contract_address);
    const plan = await buildExecutionPlan(thin, pools, BASE_CHAIN_FIXTURE, "fixture_demo", {
      clipUsd: 5_000,
      maxSlippageBps: 150,
    });

    expect(plan.liquidityFilter.eligiblePoolCount).toBe(1);
    expect(plan.allocations).toHaveLength(1);
    expect(plan.allocations[0].weight).toBe(1);
    expect(plan.strategies.savings.splitVsNaiveBps).toBe(0);
    expect(plan.strategies.savings.splitVsNaiveUsd).toBe(0);
    expect(plan.executionRegime).toBe("TWAP_REQUIRED");
    expect(plan.strategies.twapPlan.recommended).toBe(true);
    expect(plan.strategies.twapPlan.perTrancheSlippageBps).toBeLessThanOrEqual(150);
  });

  it("filters sub-$500 dust pools and handles zero-liquidity boundary cleanly", async () => {
    const nvda = FIXTURE_TOKENS.find((t) => t.symbol === "NVDAc")!;
    const basePools = getFixturePools(nvda.contract_address);
    const dustPools: DexPool[] = [
      {
        ...basePools[0],
        address: "0x00000000000000000000000000000000000000aa",
        name: "NVDAc / DUST 1%",
        reserveUsd: MIN_ROUTABLE_POOL_USD - 0.01,
      },
      {
        ...basePools[0],
        address: "0x00000000000000000000000000000000000000bb",
        name: "NVDAc / EMPTY",
        reserveUsd: 0,
      },
    ];

    const withDust = await buildExecutionPlan(nvda, [...basePools, ...dustPools], BASE_CHAIN_FIXTURE, "fixture_demo");
    expect(withDust.liquidityFilter.observedPoolCount).toBe(4);
    expect(withDust.liquidityFilter.eligiblePoolCount).toBe(2);
    expect(withDust.liquidityFilter.filteredDustPoolCount).toBe(2);
    expect(withDust.allocations).toHaveLength(2);

    const onlyDust = await buildExecutionPlan(nvda, dustPools, BASE_CHAIN_FIXTURE, "fixture_demo", { clipUsd: 10_000 });
    expect(onlyDust.executable).toBe(false);
    expect(onlyDust.executionRegime).toBe("NO_LIQUIDITY");
    expect(onlyDust.allocations).toHaveLength(0);
    expect(onlyDust.strategies.twapPlan.recommended).toBe(false);
    expect(onlyDust.strategies.twapPlan.trancheCount).toBe(0);
    expect(onlyDust.strategies.savings.splitVsNaiveUsd).toBe(0);

    const emptyPools = await buildExecutionPlan(nvda, [], BASE_CHAIN_FIXTURE, "fixture_demo");
    expect(emptyPools.executable).toBe(false);
    expect(emptyPools.executionRegime).toBe("NO_LIQUIDITY");
    expect(emptyPools.liquidityFilter.observedPoolCount).toBe(0);
  });

  it("enforces strict parameter bounds on clip_usd (100..500000) and max_slippage_bps (10..1000)", async () => {
    const nvda = FIXTURE_TOKENS.find((t) => t.symbol === "NVDAc")!;
    const pools = getFixturePools(nvda.contract_address);

    for (const badClip of [0, 99.99, 500_000.01, -1000, Number.NaN, Number.POSITIVE_INFINITY]) {
      await expect(
        buildExecutionPlan(nvda, pools, BASE_CHAIN_FIXTURE, "fixture_demo", { clipUsd: badClip }),
        `clip=${badClip}`,
      ).rejects.toThrow(/clip_usd/);
    }

    for (const badBps of [0, 9.9, 1000.1, -50, Number.NaN, Number.POSITIVE_INFINITY]) {
      await expect(
        buildExecutionPlan(nvda, pools, BASE_CHAIN_FIXTURE, "fixture_demo", { maxSlippageBps: badBps }),
        `bps=${badBps}`,
      ).rejects.toThrow(/max_slippage_bps/);
    }

    // runPaidTool("stock_execution_plan") rejects out-of-range clip_usd / max_slippage_bps with ZERO upstream fetches
    const mustNotFetch = (async () => {
      throw new Error("out-of-range stock_execution_plan must never call upstream fetch");
    }) as unknown as typeof fetch;

    for (const badArgs of [
      { query: "GOOGLc", clip_usd: 99.99 },
      { query: "GOOGLc", clip_usd: 500_000.01 },
      { query: "GOOGLc", max_slippage_bps: 9.9 },
      { query: "GOOGLc", max_slippage_bps: 1000.1 },
    ]) {
      await expect(
        runPaidTool("stock_execution_plan", badArgs, mustNotFetch),
        JSON.stringify(badArgs),
      ).rejects.toThrow(/clip_usd|max_slippage_bps/);
    }

    // Dirty NaN reserveUsd in fallback dust pools never poisons dexPriceUsd with NaN
    const dirtyPools: DexPool[] = [
      { ...pools[0], reserveUsd: Number.NaN, tokenPriceUsd: 140 },
      { ...pools[1], reserveUsd: 100, tokenPriceUsd: 138 },
    ];
    const dirtyPlan = await buildExecutionPlan(nvda, dirtyPools, BASE_CHAIN_FIXTURE, "fixture_demo");
    expect(dirtyPlan.executionRegime).toBe("NO_LIQUIDITY");
    expect(Number.isFinite(dirtyPlan.multiplierAdvisory.dexPriceUsd)).toBe(true);
    expect(dirtyPlan.multiplierAdvisory.dexPriceUsd).toBeGreaterThan(0);
  });

  it("quarantines exotic meme-counterparty hooks (MEAT/METAc, DGUY/AMZNc) and dormant ghost-TVL hooks from pricing, spread & KKT execution splits", async () => {
    const meta = {
      ...FIXTURE_TOKENS[0],
      symbol: "METAc",
      name: "Meta Platforms Inc.",
      contract_address: "0xb2000000000000000000008bC8786B856E61707C",
      multiplier: 1.0003137922895982,
    };
    const realAeroUsdc: DexPool = {
      address: "0xaaaa000000000000000000000000000000000001",
      name: "METAc / USDC",
      dex: "aero-slipstream-base",
      tokenPriceUsd: 652.1,
      reserveUsd: 1_182_090,
      volume24hUsd: 12_418_047,
      fdvUsd: 14_000_000,
      priceChange24hPct: 0.9,
      buys24h: 1800,
      sells24h: 1750,
      uniqueTraders24h: 820,
      poolCreatedAt: "2026-09-01T00:00:00Z",
    };
    const realUniWeth: DexPool = {
      address: "0xaaaa000000000000000000000000000000000002",
      name: "WETH / METAc 0.05%",
      dex: "uniswap-v3-base",
      tokenPriceUsd: 652.45,
      reserveUsd: 128_000,
      volume24hUsd: 86_000,
      fdvUsd: 14_010_000,
      priceChange24hPct: 0.92,
      buys24h: 190,
      sells24h: 180,
      uniqueTraders24h: 110,
      poolCreatedAt: "2026-09-02T00:00:00Z",
    };
    // Exotic meme-counterparty V4 hook with inflated paper TVL and $0.12 24h volume
    const exoticMeatHook: DexPool = {
      address: "0xbbbb000000000000000000000000000000000003",
      name: "MEAT / METAc v4",
      dex: "uniswap-v4-base",
      tokenPriceUsd: 664.88,
      reserveUsd: 89_166.15,
      volume24hUsd: 0.12,
      fdvUsd: 14_500_000,
      priceChange24hPct: 0,
      buys24h: 1,
      sells24h: 0,
      uniqueTraders24h: 1,
      poolCreatedAt: "2026-11-15T00:00:00Z",
    };
    // Dormant ghost USDC V4 hook ($50k paper TVL, $0.50 24h vol, stale off-market price)
    const dormantGhostUsdc: DexPool = {
      address: "0xcccc000000000000000000000000000000000004",
      name: "METAc / USDC v4",
      dex: "uniswap-v4-base",
      tokenPriceUsd: 678.0,
      reserveUsd: 50_000,
      volume24hUsd: 0.5,
      fdvUsd: 14_800_000,
      priceChange24hPct: 0,
      buys24h: 1,
      sells24h: 0,
      uniqueTraders24h: 1,
      poolCreatedAt: "2026-11-20T00:00:00Z",
    };

    expect(extractCounterpartySymbol("MEAT / METAc v4", "METAc")).toBe("MEAT");
    expect(extractCounterpartySymbol("WETH / METAc 0.05%", "METAc")).toBe("WETH");
    expect(isStandardSettlementPool(exoticMeatHook, "METAc")).toBe(false);
    expect(isStandardSettlementPool(realUniWeth, "METAc")).toBe(true);
    expect(isDormantGhostPool(dormantGhostUsdc)).toBe(true);
    expect(isDormantGhostPool(realAeroUsdc)).toBe(false);

    const mixedPools = [realAeroUsdc, exoticMeatHook, realUniWeth, dormantGhostUsdc];
    const report = await analyzeStock(meta, mixedPools, BASE_CHAIN_FIXTURE, "live");
    expect(report.liquidity.poolCount).toBe(2);
    expect(report.liquidity.quarantinedPoolCount).toBe(2);
    expect(report.liquidity.crossPoolSpreadBps).toBeLessThan(15); // ~5 bps instead of >400 bps!
    expect(report.risk.tags).not.toContain("CROSS_POOL_DISPERSION");

    const plan = await buildExecutionPlan(meta, mixedPools, BASE_CHAIN_FIXTURE, "live", {
      clipUsd: 25_000,
      maxSlippageBps: 150,
    });
    expect(plan.executable).toBe(true);
    expect(plan.liquidityFilter.observedPoolCount).toBe(4);
    expect(plan.liquidityFilter.eligiblePoolCount).toBe(2);
    expect(plan.liquidityFilter.filteredExoticOrGhostPoolCount).toBe(2);
    expect(plan.allocations.map((a) => a.poolName)).toEqual(["METAc / USDC", "WETH / METAc 0.05%"]);

    // If ONLY exotic non-settlement meme hooks exist, execution planner refuses to route (NO_LIQUIDITY)
    const exoticOnlyPlan = await buildExecutionPlan(meta, [exoticMeatHook], BASE_CHAIN_FIXTURE, "live");
    expect(exoticOnlyPlan.executable).toBe(false);
    expect(exoticOnlyPlan.executionRegime).toBe("NO_LIQUIDITY");
    expect(exoticOnlyPlan.liquidityFilter.filteredExoticOrGhostPoolCount).toBe(1);

    // Fail-closed on malformed/unparseable pool names (never treat unrecognized names as standard settlement pools)
    const malformedPool: DexPool = { ...realAeroUsdc, name: "UNPARSEABLE_POOL_WITHOUT_SLASH" };
    const mismatchedTickerPool: DexPool = { ...realAeroUsdc, name: "OTHER / USDC" };
    expect(extractCounterpartySymbol("UNPARSEABLE_POOL_WITHOUT_SLASH", "METAc")).toBe("");
    expect(isStandardSettlementPool(malformedPool, "METAc")).toBe(false);
    expect(isStandardSettlementPool(mismatchedTickerPool, "METAc")).toBe(false);

    // Fail-closed when ALL standard pools are dormant ghost hooks: neither inspect nor execution plan treats them as routable
    const ghostOnlyInspect = await analyzeStock(meta, [dormantGhostUsdc], BASE_CHAIN_FIXTURE, "live");
    expect(ghostOnlyInspect.liquidity.poolCount).toBe(0);
    expect(ghostOnlyInspect.liquidity.quarantinedPoolCount).toBe(1);
    expect(ghostOnlyInspect.slippage.maxSafeTradeUsd).toBe(0);
    expect(ghostOnlyInspect.risk.reasons[0]).toContain("quarantined 1");

    const ghostOnlyPlan = await buildExecutionPlan(meta, [dormantGhostUsdc], BASE_CHAIN_FIXTURE, "live");
    expect(ghostOnlyPlan.executable).toBe(false);
    expect(ghostOnlyPlan.executionRegime).toBe("NO_LIQUIDITY");
    expect(ghostOnlyPlan.liquidityFilter.filteredExoticOrGhostPoolCount).toBe(1);
  });

  async function withMockEdgeCache(
    fn: (store: Map<string, Response>) => Promise<void>,
  ): Promise<void> {
    clearGeckoCache();
    const store = new Map<string, Response>();
    const prevCaches = (globalThis as unknown as { caches?: unknown }).caches;
    (globalThis as unknown as { caches: unknown }).caches = {
      default: {
        async match(key: string | Request) {
          const hit = store.get(typeof key === "string" ? key : key.url);
          return hit ? hit.clone() : undefined;
        },
        async put(key: string | Request, res: Response) {
          store.set(typeof key === "string" ? key : key.url, res.clone());
        },
      },
    };
    try {
      await fn(store);
    } finally {
      clearGeckoCache();
      if (prevCaches === undefined) delete (globalThis as unknown as { caches?: unknown }).caches;
      else (globalThis as unknown as { caches: unknown }).caches = prevCaches;
    }
  }

  it("validates versioned v3/base Cloudflare Edge pool cache entries and rejects corrupted or mismatched cache items", async () => {
    const aaplAddr = "0xb200000000000000000000c2e324d24d7eecd1fb";
    const edgeKey = `https://cache.base-stock-sentinel.internal/pools/v3/base/${aaplAddr}`;
    await withMockEdgeCache(async (store) => {
      // Seed corrupted pool item (reserveUsd: "bad-string") -> must be rejected by validator
      store.set(
        edgeKey,
        new Response(
          JSON.stringify({
            fetchedAt: Date.now(),
            network: "base",
            tokenAddress: aaplAddr,
            provider: "geckoterminal",
            pools: [
              {
                address: "0xf5fcb9cdafce67d50afef298f88e709d2b946ba6",
                name: "AAPLc / USDC",
                dex: "aero",
                tokenPriceUsd: 340,
                reserveUsd: "bad",
                volume24hUsd: 100,
                fdvUsd: 1000,
                priceChange24hPct: 0,
                buys24h: 1,
                sells24h: 1,
                uniqueTraders24h: 1,
                poolCreatedAt: "",
              },
            ],
          }),
          { headers: { "content-type": "application/json" } },
        ),
      );
      clearGeckoCache();
      const prevFetch = globalThis.fetch;
      let upstreamCount = 0;
      globalThis.fetch = (async () => {
        upstreamCount++;
        return Response.json({
          data: [
            {
              id: "base_0xaapl",
              type: "pool",
              attributes: {
                address: "0xf5fcb9cdafce67d50afef298f88e709d2b946ba6",
                name: "AAPLc / USDC",
                base_token_price_usd: "346.16",
                reserve_in_usd: "359520.8",
                volume_usd: { h24: "4330584.93" },
                fdv_usd: "2213557",
                price_change_percentage: { h24: "0.24" },
                transactions: { h24: { buys: 100, sells: 90, unique_traders: 80 } },
              },
              relationships: {
                base_token: { data: { id: `base_${aaplAddr}`, type: "token" } },
                dex: { data: { id: "aero-slipstream-base", type: "dex" } },
              },
            },
          ],
        });
      }) as typeof fetch;
      try {
        const res1 = await fetchTokenPools(aaplAddr, { symbol: "AAPLc" }, globalThis.fetch);
        expect(upstreamCount).toBe(1); // Corrupted edge entry ignored -> fetched upstream and overwrote edge cache
        expect(res1.pools).toHaveLength(1);
        expect(store.has(edgeKey)).toBe(true);

        clearGeckoCache(); // Clear in-memory Map so second call reads validated v3/base edge cache
        const res2 = await fetchTokenPools(aaplAddr, { symbol: "AAPLc" }, globalThis.fetch);
        expect(upstreamCount).toBe(1); // 0 additional upstream calls
        expect(res2.pools[0].tokenPriceUsd).toBe(346.16);

        // Poisoned edge entry with mismatched tokenAddress or non-base network is rejected
        clearGeckoCache();
        const validWritten = (await store.get(edgeKey)!.clone().json()) as Record<string, unknown>;
        store.set(
          edgeKey,
          new Response(
            JSON.stringify({ ...validWritten, tokenAddress: "0x000000000000000000000000000000000000beef" }),
            { headers: { "content-type": "application/json" } },
          ),
        );
        await fetchTokenPools(aaplAddr, { symbol: "AAPLc" }, globalThis.fetch);
        expect(upstreamCount).toBe(2);

        clearGeckoCache();
        store.set(
          edgeKey,
          new Response(JSON.stringify({ ...validWritten, network: "ethereum" }), {
            headers: { "content-type": "application/json" },
          }),
        );
        await fetchTokenPools(aaplAddr, { symbol: "AAPLc" }, globalThis.fetch);
        expect(upstreamCount).toBe(3);
      } finally {
        globalThis.fetch = prevFetch;
      }
    });
  });

  it("retries transient 429/403 on GeckoTerminal and DexScreener with User-Agent and serves in-memory stale-while-error cache", async () => {
    clearGeckoCache();
    const sndkAddr = "0xb200000000000000000000397293Cb8cda9a10c5";

    let geckoCalls = 0;
    const geckoRetryFetch = (async () => {
      geckoCalls++;
      if (geckoCalls === 1) return new Response("rate limited", { status: 429 });
      return Response.json({
        data: [
          {
            id: "base_0xsndk",
            type: "pool",
            attributes: {
              address: "0x2836e062a3fe75943a7F4A552E2365b98E414E75",
              name: "SNDKc / USDC",
              base_token_price_usd: "694.13",
              reserve_in_usd: "1097267.03",
              volume_usd: { h24: "14000000" },
              fdv_usd: "1959200",
              price_change_percentage: { h24: "2.1" },
              transactions: { h24: { buys: 400, sells: 380, unique_traders: 210 } },
            },
            relationships: {
              base_token: { data: { id: `base_${sndkAddr.toLowerCase()}`, type: "token" } },
              dex: { data: { id: "aero-slipstream-base", type: "dex" } },
            },
          },
        ],
      });
    }) as unknown as typeof fetch;

    const retryOk = await fetchTokenPools(sndkAddr, { symbol: "SNDKc" }, geckoRetryFetch);
    expect(retryOk.dataSource).toBe("live");
    expect(retryOk.provider).toBe("geckoterminal");
    expect(geckoCalls).toBe(2);
    expect(retryOk.pools[0].tokenPriceUsd).toBe(694.13);

    const downFetch = (async () => new Response("blocked", { status: 403 })) as unknown as typeof fetch;
    const staleServed = await fetchTokenPools(sndkAddr, { symbol: "SNDKc", bypassCache: true }, downFetch);
    expect(staleServed.dataSource).toBe("live");
    expect(staleServed.provider).toBe("geckoterminal");
    expect(staleServed.pools).toHaveLength(1);
    expect(staleServed.pools[0].reserveUsd).toBe(1097267.03);

    clearGeckoCache();
    let dsCalls = 0;
    let sawUserAgent = false;
    const dsRetryFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const u = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (u.includes("api.geckoterminal.com")) return new Response("rate limited", { status: 429 });
      if (u.startsWith(DEXSCREENER_TOKENS_PREFIX)) {
        dsCalls++;
        const ua = new Headers(init?.headers).get("user-agent");
        if (ua && ua.includes("base-stock-sentinel-mcp")) sawUserAgent = true;
        if (dsCalls === 1) return new Response("waf", { status: 403 });
        return Response.json({
          pairs: [
            {
              chainId: "base",
              dexId: "aero",
              pairAddress: "0x2836e062a3fe75943a7F4A552E2365b98E414E75",
              baseToken: { address: sndkAddr, symbol: "SNDKc" },
              quoteToken: { address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", symbol: "USDC" },
              priceUsd: "695.00",
              liquidity: { usd: 1_100_000 },
              volume: { h24: 12_000_000 },
            },
          ],
        });
      }
      return new Response("not found", { status: 404 });
    }) as unknown as typeof fetch;

    const dsRes = await fetchTokenPools(sndkAddr, { symbol: "SNDKc" }, dsRetryFetch);
    expect(dsRes.dataSource).toBe("live");
    expect(dsRes.provider).toBe("dexscreener");
    expect(sawUserAgent).toBe(true);
    expect(dsCalls).toBe(2);
    expect(dsRes.pools[0].tokenPriceUsd).toBe(695);
  });

  it("serves stale v3/base Edge Cache on dual outage and rejects expired (>15m) entries", async () => {
    const sndkAddr = "0xb200000000000000000000397293Cb8cda9a10c5";
    const sndkLower = sndkAddr.toLowerCase();
    const edgeKey = `https://cache.base-stock-sentinel.internal/pools/v3/base/${sndkLower}`;
    const samplePools: DexPool[] = [
      {
        address: "0x2836e062a3fe75943a7F4A552E2365b98E414E75",
        name: "SNDKc / USDC",
        dex: "aero-slipstream-base",
        tokenPriceUsd: 694.5,
        reserveUsd: 1_050_000,
        volume24hUsd: 11_000_000,
        fdvUsd: 1_960_000,
        priceChange24hPct: 1.5,
        buys24h: 300,
        sells24h: 280,
        uniqueTraders24h: 190,
        poolCreatedAt: "2026-09-10T00:00:00Z",
      },
    ];

    await withMockEdgeCache(async (store) => {
      const prevFetch = globalThis.fetch;
      globalThis.fetch = (async () => new Response("rate limited", { status: 429 })) as typeof fetch;
      try {
        clearGeckoCache();
        store.set(
          edgeKey,
          new Response(
            JSON.stringify({
              fetchedAt: Date.now() - 3 * 60 * 1000,
              network: "base",
              tokenAddress: sndkLower,
              provider: "geckoterminal",
              pools: samplePools,
            }),
            { headers: { "content-type": "application/json" } },
          ),
        );
        const edgeStale = await fetchTokenPools(sndkAddr, { symbol: "SNDKc" }, globalThis.fetch);
        expect(edgeStale.dataSource).toBe("live");
        expect(edgeStale.provider).toBe("geckoterminal");
        expect(edgeStale.pools).toHaveLength(1);
        expect(edgeStale.pools[0].tokenPriceUsd).toBe(694.5);

        clearGeckoCache();
        store.set(
          edgeKey,
          new Response(
            JSON.stringify({
              fetchedAt: Date.now() - 16 * 60 * 1000,
              network: "base",
              tokenAddress: sndkLower,
              provider: "geckoterminal",
              pools: samplePools,
            }),
            { headers: { "content-type": "application/json" } },
          ),
        );
        const expiredStale = await fetchTokenPools(sndkAddr, { symbol: "SNDKc" }, globalThis.fetch);
        expect(expiredStale.dataSource).toBe("fixture_fallback");
        expect(expiredStale.pools).toEqual([]);
      } finally {
        globalThis.fetch = prevFetch;
      }
    });
  });

  it("writes max-age=900 Edge Cache and preserves stale pools across empty or malformed 200 responses", async () => {
    const sndkAddr = "0xb200000000000000000000397293Cb8cda9a10c5";
    const sndkLower = sndkAddr.toLowerCase();
    const edgeKey = `https://cache.base-stock-sentinel.internal/pools/v3/base/${sndkLower}`;

    await withMockEdgeCache(async (store) => {
      const prevFetch = globalThis.fetch;
      let mode: "ok" | "empty" | "malformed" = "ok";
      globalThis.fetch = (async (input: string | URL | Request) => {
        const u = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (mode === "ok") {
          return Response.json({
            data: [
              {
                id: "base_0xsndk",
                type: "pool",
                attributes: {
                  address: "0x2836e062a3fe75943a7F4A552E2365b98E414E75",
                  name: "SNDKc / USDC",
                  base_token_price_usd: "696.00",
                  reserve_in_usd: "1080000",
                  volume_usd: { h24: "12000000" },
                },
                relationships: {
                  base_token: { data: { id: `base_${sndkLower}`, type: "token" } },
                  dex: { data: { id: "aero-slipstream-base", type: "dex" } },
                },
              },
            ],
          });
        }
        if (mode === "empty") {
          if (u.includes("api.geckoterminal.com")) return Response.json({ data: [] });
          return Response.json({ pairs: [] });
        }
        return Response.json({ unexpected: true });
      }) as typeof fetch;

      try {
        clearGeckoCache();
        await fetchTokenPools(sndkAddr, { symbol: "SNDKc" }, globalThis.fetch);
        expect(store.get(edgeKey)?.headers.get("cache-control")).toBe("public, max-age=900");

        mode = "empty";
        const emptyLive = await fetchTokenPools(sndkAddr, { symbol: "SNDKc", bypassCache: true }, globalThis.fetch);
        expect(emptyLive.dataSource).toBe("live");
        expect(emptyLive.pools).toHaveLength(1);
        expect(emptyLive.pools[0].tokenPriceUsd).toBe(696);

        mode = "malformed";
        const rescuedMalformed = await fetchTokenPools(sndkAddr, { symbol: "SNDKc", bypassCache: true }, globalThis.fetch);
        expect(rescuedMalformed.dataSource).toBe("live");
        expect(rescuedMalformed.pools).toHaveLength(1);
        expect(rescuedMalformed.pools[0].tokenPriceUsd).toBe(696);

        // GeckoTerminal 429 + DexScreener pairs:null does NOT overwrite or mask preserved stale pools
        const gecko429DsNull = (async (input: string | URL | Request) => {
          const u = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
          if (u.includes("api.geckoterminal.com")) return new Response("rate limited", { status: 429 });
          return Response.json({ schemaVersion: "1.0.0", pairs: null });
        }) as typeof fetch;
        const preserved = await fetchTokenPools(sndkAddr, { symbol: "SNDKc", bypassCache: true }, gecko429DsNull);
        expect(preserved.dataSource).toBe("live");
        expect(preserved.pools[0].tokenPriceUsd).toBe(696);

        // Without bypassCache: expired poolCache (only Edge Cache 3m stale exists) + empty 200 -> does NOT write empty poolCache
        clearGeckoCache();
        store.set(
          edgeKey,
          new Response(
            JSON.stringify({
              fetchedAt: Date.now() - 3 * 60 * 1000,
              network: "base",
              tokenAddress: sndkLower,
              provider: "geckoterminal",
              pools: rescuedMalformed.pools,
            }),
            { headers: { "content-type": "application/json" } },
          ),
        );
        mode = "empty";
        const emptyNoBypass = await fetchTokenPools(sndkAddr, { symbol: "SNDKc" }, globalThis.fetch);
        expect(emptyNoBypass.pools[0].tokenPriceUsd).toBe(696);
        globalThis.fetch = gecko429DsNull;
        const nextNoBypass = await fetchTokenPools(sndkAddr, { symbol: "SNDKc" }, globalThis.fetch);
        expect(nextNoBypass.pools[0].tokenPriceUsd).toBe(696);
      } finally {
        globalThis.fetch = prevFetch;
      }
    });
  });

  it("does not retry non-transient HTTP 400, non-network TypeError, caller AbortError, or TLS certificate errors", async () => {
    const sndkAddr = "0xb200000000000000000000397293Cb8cda9a10c5";

    let badReqCalls = 0;
    const badReqFetch = (async () => {
      badReqCalls++;
      return new Response("bad request", { status: 400 });
    }) as unknown as typeof fetch;
    expect((await fetchTokenPools(sndkAddr, { symbol: "SNDKc" }, badReqFetch)).dataSource).toBe("fixture_fallback");
    expect(badReqCalls).toBe(3);

    clearGeckoCache();
    let progErrCalls = 0;
    const progErrFetch = (async () => {
      progErrCalls++;
      throw new TypeError("Cannot read properties of undefined (reading 'x')");
    }) as unknown as typeof fetch;
    expect((await fetchTokenPools(sndkAddr, { symbol: "SNDKc" }, progErrFetch)).dataSource).toBe("fixture_fallback");
    expect(progErrCalls).toBe(3);

    clearGeckoCache();
    let msgMatchCalls = 0;
    const msgMatchFetch = (async () => {
      msgMatchCalls++;
      throw new Error("invalid network config parameter");
    }) as unknown as typeof fetch;
    expect((await fetchTokenPools(sndkAddr, { symbol: "SNDKc" }, msgMatchFetch)).dataSource).toBe("fixture_fallback");
    expect(msgMatchCalls).toBe(3);

    clearGeckoCache();
    let callerAbortCalls = 0;
    const callerAbortFetch = (async () => {
      callerAbortCalls++;
      const e = new Error("caller canceled");
      e.name = "AbortError";
      throw e;
    }) as unknown as typeof fetch;
    expect((await fetchTokenPools(sndkAddr, { symbol: "SNDKc" }, callerAbortFetch)).dataSource).toBe("fixture_fallback");
    expect(callerAbortCalls).toBe(3);

    clearGeckoCache();
    let tlsCalls = 0;
    const tlsFetch = (async () => {
      tlsCalls++;
      const e = new TypeError("fetch failed") as TypeError & { cause?: { code?: string } };
      e.cause = { code: "UNABLE_TO_VERIFY_LEAF_SIGNATURE" };
      throw e;
    }) as unknown as typeof fetch;
    await fetchTokenPools(sndkAddr, { symbol: "SNDKc" }, tlsFetch);
    expect(tlsCalls).toBe(3);

    // Direct SyntaxError thrown by fetcher itself (not JSON body parsing) does NOT retry
    clearGeckoCache();
    let fetcherSyntaxCalls = 0;
    const fetcherSyntaxErr = (async () => {
      fetcherSyntaxCalls++;
      throw new SyntaxError("buggy url builder");
    }) as unknown as typeof fetch;
    expect((await fetchTokenPools(sndkAddr, { symbol: "SNDKc" }, fetcherSyntaxErr)).dataSource).toBe("fixture_fallback");
    expect(fetcherSyntaxCalls).toBe(3);
  });

  it("retries transient ECONNRESET and truncated SyntaxError JSON on HTTP 200", async () => {
    const sndkAddr = "0xb200000000000000000000397293Cb8cda9a10c5";

    clearGeckoCache();
    let econnCalls = 0;
    const econnFetch = (async (input: string | URL | Request) => {
      const u = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (u.includes("api.geckoterminal.com")) {
        econnCalls++;
        if (econnCalls === 1) {
          const e = new TypeError("fetch failed") as TypeError & { cause?: { code?: string } };
          e.cause = { code: "ECONNRESET" };
          throw e;
        }
        return Response.json({ data: [] });
      }
      return Response.json({ pairs: [] });
    }) as unknown as typeof fetch;
    const econnRes = await fetchTokenPools(sndkAddr, { symbol: "SNDKc" }, econnFetch);
    expect(econnRes.dataSource).toBe("live");
    expect(econnCalls).toBe(2);

    clearGeckoCache();
    let syntaxCalls = 0;
    const syntaxRetryFetch = (async () => {
      syntaxCalls++;
      if (syntaxCalls === 1) {
        return new Response('{"data":[{"truncated":', {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return Response.json({
        data: [
          {
            id: "base_0xsndk",
            type: "pool",
            attributes: {
              address: "0x2836e062a3fe75943a7F4A552E2365b98E414E75",
              name: "SNDKc / USDC",
              base_token_price_usd: "701.25",
              reserve_in_usd: "1150000",
              volume_usd: { h24: "12500000" },
            },
            relationships: {
              base_token: { data: { id: `base_${sndkAddr.toLowerCase()}`, type: "token" } },
              dex: { data: { id: "aero-slipstream-base", type: "dex" } },
            },
          },
        ],
      });
    }) as unknown as typeof fetch;
    const syntaxRes = await fetchTokenPools(sndkAddr, { symbol: "SNDKc" }, syntaxRetryFetch);
    expect(syntaxRes.dataSource).toBe("live");
    expect(syntaxRes.provider).toBe("geckoterminal");
    expect(syntaxCalls).toBe(2);
    expect(syntaxRes.pools[0].tokenPriceUsd).toBe(701.25);
  });

  it("aborts hung fetchers/bodies/streams, enforces maxBytes on res.json() fallback, and bounds never-settling cancel()", async () => {
    const sndkAddr = "0xb200000000000000000000397293Cb8cda9a10c5";

    // 1. Fetcher ignoring AbortSignal hangs -> bounded by timeoutMs and retried cleanly
    let hungFetchCalls = 0;
    const neverResolvingFetch = (async () => {
      hungFetchCalls++;
      return new Promise<Response>(() => {});
    }) as unknown as typeof fetch;
    const hungFetchRes = await fetchJsonWithRetry("https://example.test/hang", {
      fetcher: neverResolvingFetch,
      timeoutMs: 25,
      maxRetries: 1,
      retryDelayMs: 10,
      label: "HungFetch",
    });
    expect(hungFetchRes).toEqual({ ok: false });
    expect(hungFetchCalls).toBe(2);

    // 2. Oversized JSON through res.json() fallback (no body.getReader, no res.text) and content-length header are rejected by maxBytes
    const bigJsonOnlyFetch = (async () => ({
      ok: true,
      status: 200,
      headers: new Headers(),
      body: { cancel: () => Promise.resolve() },
      json: async () => ({ payload: "x".repeat(200) }),
    })) as unknown as typeof fetch;
    const bigJsonRes = await fetchJsonWithRetry("https://example.test/big-json", {
      fetcher: bigJsonOnlyFetch,
      timeoutMs: 500,
      maxRetries: 0,
      retryDelayMs: 10,
      label: "BigJson",
      maxBytes: 64,
    });
    expect(bigJsonRes).toEqual({ ok: false });

    let clJsonCalled = false;
    const bigContentLengthFetch = (async () => ({
      ok: true,
      status: 200,
      headers: new Headers({ "content-length": "9999999" }),
      body: { cancel: () => Promise.resolve() },
      json: async () => {
        clJsonCalled = true;
        return { ok: true };
      },
    })) as unknown as typeof fetch;
    const clRes = await fetchJsonWithRetry("https://example.test/big-cl", {
      fetcher: bigContentLengthFetch,
      timeoutMs: 500,
      maxRetries: 0,
      retryDelayMs: 10,
      label: "BigCL",
      maxBytes: 64,
    });
    expect(clRes).toEqual({ ok: false });
    expect(clJsonCalled).toBe(false);

    // 3. Never-settling res.body.cancel() on error status does NOT hang retry/return
    let stuckCancelCalls = 0;
    const stuckCancelFetch = (async () => {
      stuckCancelCalls++;
      return {
        ok: false,
        status: 503,
        headers: new Headers(),
        body: {
          cancel: () => new Promise<void>(() => {}),
        },
      };
    }) as unknown as typeof fetch;
    const stuckCancelRes = await fetchJsonWithRetry("https://example.test/stuck-cancel", {
      fetcher: stuckCancelFetch,
      timeoutMs: 500,
      maxRetries: 1,
      retryDelayMs: 10,
      label: "StuckCancel",
    });
    expect(stuckCancelRes).toEqual({ ok: false });
    expect(stuckCancelCalls).toBe(2);

    // 4. Hung mock res.json() body read aborts on timeoutMs and safely handles undefined / throwing cancel()
    clearGeckoCache();
    let bodyCanceledCount = 0;
    const hungBodyFetch = (async () => {
      const idx = bodyCanceledCount;
      return {
        ok: true,
        status: 200,
        body: {
          cancel() {
            bodyCanceledCount++;
            if (idx === 0) return undefined;
            if (idx === 1) throw new Error("sync cancel failure");
            return Promise.reject(new Error("async cancel failure"));
          },
        },
        json: () => new Promise(() => {}),
      };
    }) as unknown as typeof fetch;
    const hungRes = await fetchTokenPools(sndkAddr, { symbol: "SNDKc", timeoutMs: 25 }, hungBodyFetch);
    expect(hungRes.dataSource).toBe("fixture_fallback");
    expect(bodyCanceledCount).toBeGreaterThanOrEqual(4);

    // 5. Hung real Response(ReadableStream) cancels cleanly via reader.cancel(), throws AbortError, and retries (6 calls)
    clearGeckoCache();
    let realStreamCanceled = 0;
    let realStreamCalls = 0;
    const realStreamFetch = (async () => {
      realStreamCalls++;
      return new Response(
        new ReadableStream({
          start() {},
          cancel() {
            realStreamCanceled++;
          },
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;
    const realHungRes = await fetchTokenPools(sndkAddr, { symbol: "SNDKc", timeoutMs: 25 }, realStreamFetch);
    expect(realHungRes.dataSource).toBe("fixture_fallback");
    expect(realStreamCalls).toBe(6);
    expect(realStreamCanceled).toBe(6);
  });

  it("handles malformed upstream payloads and preserves non-bypass stale rescue across TTL expiry", async () => {
    const sndkAddr = "0xb200000000000000000000397293Cb8cda9a10c5";

    const geckoMalformedDsLive = (async (input: string | URL | Request) => {
      const u = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (u.includes("api.geckoterminal.com")) return Response.json({ unexpected: true });
      if (u.startsWith(DEXSCREENER_TOKENS_PREFIX)) {
        return Response.json({
          pairs: [
            {
              chainId: "base",
              dexId: "aero",
              pairAddress: "0x2836e062a3fe75943a7F4A552E2365b98E414E75",
              baseToken: { address: sndkAddr, symbol: "SNDKc" },
              quoteToken: { address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", symbol: "USDC" },
              priceUsd: "697.00",
              liquidity: { usd: 1_100_000 },
              volume: { h24: 12_000_000 },
            },
          ],
        });
      }
      return Response.json({ pairs: [] });
    }) as typeof fetch;
    const malformedFallbackRes = await fetchTokenPools(sndkAddr, { symbol: "SNDKc" }, geckoMalformedDsLive);
    expect(malformedFallbackRes.dataSource).toBe("live");
    expect(malformedFallbackRes.provider).toBe("dexscreener");
    expect(malformedFallbackRes.pools[0].tokenPriceUsd).toBe(697);

    clearGeckoCache();
    const geckoNullArrayDsDown = (async (input: string | URL | Request) => {
      const u = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (u.includes("api.geckoterminal.com")) return Response.json({ data: [null] });
      return new Response("rate limited", { status: 429 });
    }) as typeof fetch;
    expect((await fetchTokenPools(sndkAddr, { symbol: "SNDKc" }, geckoNullArrayDsDown)).dataSource).toBe("fixture_fallback");

    clearGeckoCache();
    const dsPairsNullNoSchema = (async (input: string | URL | Request) => {
      const u = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (u.includes("api.geckoterminal.com")) return new Response("rate limited", { status: 429 });
      return Response.json({ pairs: null });
    }) as typeof fetch;
    expect((await fetchTokenPools(sndkAddr, { symbol: "SNDKc" }, dsPairsNullNoSchema)).dataSource).toBe("fixture_fallback");

    clearGeckoCache();
    const baseNow = Date.now();
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(baseNow);
    try {
      let mode: "ok" | "empty" = "ok";
      const ttlFetch = (async (input: string | URL | Request) => {
        const u = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (mode === "ok") {
          return Response.json({
            data: [
              {
                id: "base_0xsndk",
                type: "pool",
                attributes: {
                  address: "0x2836e062a3fe75943a7F4A552E2365b98E414E75",
                  name: "SNDKc / USDC",
                  base_token_price_usd: "696.00",
                  reserve_in_usd: "1080000",
                  volume_usd: { h24: "12000000" },
                },
                relationships: {
                  base_token: { data: { id: `base_${sndkAddr.toLowerCase()}`, type: "token" } },
                  dex: { data: { id: "aero-slipstream-base", type: "dex" } },
                },
              },
            ],
          });
        }
        if (u.includes("api.geckoterminal.com")) return Response.json({ data: [] });
        return Response.json({ pairs: [] });
      }) as typeof fetch;

      await fetchTokenPools(sndkAddr, { symbol: "SNDKc" }, ttlFetch);
      nowSpy.mockReturnValue(baseNow + 90_000); // >60s fresh TTL, <15m stale TTL
      mode = "empty";
      const afterTtlEmpty = await fetchTokenPools(sndkAddr, { symbol: "SNDKc" }, ttlFetch);
      expect(afterTtlEmpty.pools).toHaveLength(1);
      expect(afterTtlEmpty.pools[0].tokenPriceUsd).toBe(696);
      const followUpNoBypass = await fetchTokenPools(sndkAddr, { symbol: "SNDKc" }, ttlFetch);
      expect(followUpNoBypass.pools[0].tokenPriceUsd).toBe(696);

      const rateLimited = (async () => new Response("rate limited", { status: 429 })) as typeof fetch;
      const afterTtl429 = await fetchTokenPools(sndkAddr, { symbol: "SNDKc" }, rateLimited);
      expect(afterTtl429.pools[0].tokenPriceUsd).toBe(696);

      nowSpy.mockReturnValue(baseNow + 16 * 60_000);
      const afterStaleExpired = await fetchTokenPools(sndkAddr, { symbol: "SNDKc" }, rateLimited);
      expect(afterStaleExpired.dataSource).toBe("fixture_fallback");
      expect(afterStaleExpired.pools).toEqual([]);
    } finally {
      nowSpy.mockRestore();
    }

    // Gecko {data:[]} + DexScreener 429 does NOT cache empty [] in poolCache (subsequent call still reaches DexScreener)
    clearGeckoCache();
    let dsSawFollowUp = 0;
    const geckoEmptyDs429 = (async (input: string | URL | Request) => {
      const u = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (u.includes("api.geckoterminal.com")) return Response.json({ data: [] });
      dsSawFollowUp++;
      return new Response("rate limited", { status: 429 });
    }) as typeof fetch;
    const partialEmpty = await fetchTokenPools(sndkAddr, { symbol: "SNDKc" }, geckoEmptyDs429);
    expect(partialEmpty.pools).toEqual([]);
    const callsAfterFirst = dsSawFollowUp;
    expect(callsAfterFirst).toBeGreaterThan(0);
    await fetchTokenPools(sndkAddr, { symbol: "SNDKc" }, geckoEmptyDs429);
    expect(dsSawFollowUp).toBeGreaterThan(callsAfterFirst);

    // Never-settling caches.default.put() does NOT hang fetchTokenPools
    clearGeckoCache();
    const prevCaches = (globalThis as unknown as { caches?: unknown }).caches;
    const prevFetch = globalThis.fetch;
    (globalThis as unknown as { caches: unknown }).caches = {
      default: {
        match: async () => undefined,
        put: () => new Promise<void>(() => {}),
      },
    };
    globalThis.fetch = (async () =>
      Response.json({
        data: [
          {
            id: "base_0xsndk",
            type: "pool",
            attributes: {
              address: "0x2836e062a3fe75943a7F4A552E2365b98E414E75",
              name: "SNDKc / USDC",
              base_token_price_usd: "705.00",
              reserve_in_usd: "1200000",
              volume_usd: { h24: "13000000" },
            },
            relationships: {
              base_token: { data: { id: `base_${sndkAddr.toLowerCase()}`, type: "token" } },
              dex: { data: { id: "aero-slipstream-base", type: "dex" } },
            },
          },
        ],
      })) as typeof fetch;
    try {
      const hungPutRes = await fetchTokenPools(sndkAddr, { symbol: "SNDKc" }, globalThis.fetch);
      expect(hungPutRes.dataSource).toBe("live");
      expect(hungPutRes.pools[0].tokenPriceUsd).toBe(705);
    } finally {
      clearGeckoCache();
      globalThis.fetch = prevFetch;
      if (prevCaches === undefined) delete (globalThis as unknown as { caches?: unknown }).caches;
      else (globalThis as unknown as { caches: unknown }).caches = prevCaches;
    }
  });
});
