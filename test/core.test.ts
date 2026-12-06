import { beforeEach, describe, expect, it } from "vitest";
import {
  ANALYTICS_SCHEMA_VERSION,
  analyzeStock,
  buildExecutionPlan,
  buildMultiplierRadar,
  compareStocks,
  computeSlippageCurve,
  MIN_ROUTABLE_POOL_USD,
  SAFE_SLIPPAGE_PCT,
} from "../src/core/analytics";
import {
  clearCoinbaseCache,
  fetchB20Catalog,
  resolveToken,
  validateStockQuery,
} from "../src/core/coinbase";
import {
  BASE_CHAIN_FIXTURE,
  createFixtureFetch,
  FIXTURE_POOLS,
  FIXTURE_TOKENS,
  getFixturePools,
} from "../src/core/fixtures";
import { clearGeckoCache, fetchTokenPools } from "../src/core/gecko";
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

  it("verifies fixture pool keys match all 5 fixture tokens", () => {
    for (const t of FIXTURE_TOKENS) {
      const pools: DexPool[] = FIXTURE_POOLS[t.contract_address.toLowerCase()];
      expect(pools.length, t.symbol).toBeGreaterThanOrEqual(1);
    }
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
});
