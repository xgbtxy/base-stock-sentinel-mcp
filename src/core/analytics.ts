import {
  READ_ONLY_DISCLAIMER,
  type B20ChainConfig,
  type B20Token,
  type DataSourceMode,
  type DexPool,
  type MultiplierRadarItem,
  type MultiplierRadarReport,
  type RiskLevel,
  type RiskTag,
  type SlippageTier,
  type StockCompareEntry,
  type StockCompareReport,
  type StockInspectReport,
} from "./types.js";

export const ANALYTICS_SCHEMA_VERSION = "0.1.0";
export const SLIPPAGE_TIERS_USD = [1_000, 10_000, 50_000] as const;
export const SAFE_SLIPPAGE_PCT = 1.5;

function round(n: number, digits = 2): number {
  if (!Number.isFinite(n)) return 0;
  const factor = 10 ** digits;
  return Math.round(n * factor) / factor;
}

/** Deterministic SHA-256 hex digest using Web Crypto (Workers + Node 22). */
export async function sha256Hex(payload: unknown): Promise<string> {
  const canonical = canonicalJson(payload);
  const bytes = new TextEncoder().encode(canonical);
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function canonicalJson(val: unknown): string {
  if (val === null || typeof val !== "object") return JSON.stringify(val);
  if (Array.isArray(val)) return `[${val.map(canonicalJson).join(",")}]`;
  const obj = val as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(",")}}`;
}

/**
 * Constant-product one-sided depth exit slippage model:
 * Given total pool reserveUsd (50/50 quote + base), one-sided depth R = reserveUsd / 2.
 * For a trade of size dx, price impact = dx / (R + dx).
 */
export function computeSlippageCurve(
  primaryReserveUsd: number,
  referencePriceUsd: number,
): { tiers: SlippageTier[]; maxSafeTradeUsd: number } {
  const oneSidedDepth = Math.max(0, primaryReserveUsd / 2);
  const safeImpact = SAFE_SLIPPAGE_PCT / 100; // 0.015
  const maxSafeTradeUsd = oneSidedDepth > 0
    ? Math.floor(oneSidedDepth * (safeImpact / (1 - safeImpact)))
    : 0;

  const tiers: SlippageTier[] = SLIPPAGE_TIERS_USD.map((tradeSizeUsd) => {
    const impact = oneSidedDepth > 0 ? tradeSizeUsd / (oneSidedDepth + tradeSizeUsd) : 1;
    const slippagePct = round(impact * 100, 2);
    const slippageBps = Math.round(impact * 10_000);
    const estimatedOutputUsd = round(tradeSizeUsd * (1 - impact), 2);
    const effectivePriceUsd = referencePriceUsd > 0 ? round(referencePriceUsd * (1 - impact), 4) : 0;
    return {
      tradeSizeUsd,
      slippageBps,
      slippagePct,
      estimatedOutputUsd,
      effectivePriceUsd,
      safe: slippagePct <= SAFE_SLIPPAGE_PCT,
    };
  });

  return { tiers, maxSafeTradeUsd };
}

function classifyRiskLevel(score: number): RiskLevel {
  if (score >= 75) return "CRITICAL";
  if (score >= 50) return "HIGH";
  if (score >= 25) return "MEDIUM";
  return "LOW";
}

export async function analyzeStock(
  token: B20Token,
  rawPools: DexPool[],
  protocol: B20ChainConfig,
  dataSource: DataSourceMode,
): Promise<StockInspectReport> {
  const pools = [...rawPools].sort((a, b) => b.reserveUsd - a.reserveUsd);
  const primaryPool = pools[0] ?? null;

  const totalLiquidityUsd = round(pools.reduce((s, p) => s + p.reserveUsd, 0), 2);
  const totalVolume24hUsd = round(pools.reduce((s, p) => s + p.volume24hUsd, 0), 2);
  const primaryReserveUsd = primaryPool ? round(primaryPool.reserveUsd, 2) : 0;
  const primaryPoolSharePct = totalLiquidityUsd > 0 ? round((primaryReserveUsd / totalLiquidityUsd) * 100, 2) : 0;

  // Liquidity-weighted average price across pools with valid prices
  const pricedPools = pools.filter((p) => p.tokenPriceUsd > 0);
  const weightedPriceSum = pricedPools.reduce((s, p) => s + p.tokenPriceUsd * Math.max(p.reserveUsd, 1), 0);
  const weightedReserveSum = pricedPools.reduce((s, p) => s + Math.max(p.reserveUsd, 1), 0);
  const dexPriceUsd = weightedReserveSum > 0 ? round(weightedPriceSum / weightedReserveSum, 4) : 0;
  const primaryPoolPriceUsd = primaryPool ? round(primaryPool.tokenPriceUsd, 4) : 0;

  // B20 corporate-action multiplier adjustment:
  // B20 tokens accumulate reinvested dividends / splits via `multiplier` (underlying share-to-token ratio).
  // Dividing DEX token price by `multiplier` yields the equivalent per-underlying-share reference price.
  const multiplier = token.multiplier > 0 ? token.multiplier : 1;
  const underlyingEquivalentUsd = dexPriceUsd > 0 ? round(dexPriceUsd / multiplier, 4) : 0;
  const multiplierDriftBps = Math.round(Math.abs(multiplier - 1) * 10_000);
  const multiplierDriftPct = round((multiplier - 1) * 100, 4);
  const isMultiplierAdjusted = Math.abs(multiplier - 1) > 1e-6;

  // Cross-pool dispersion (only across pools with >= $1,000 liquidity when available)
  const significantPriced = pricedPools.filter((p) => p.reserveUsd >= 1_000);
  const spreadUniverse = significantPriced.length >= 2 ? significantPriced : pricedPools;
  let crossPoolSpreadBps = 0;
  if (spreadUniverse.length >= 2) {
    const prices = spreadUniverse.map((p) => p.tokenPriceUsd);
    const minP = Math.min(...prices);
    const maxP = Math.max(...prices);
    if (minP > 0) crossPoolSpreadBps = Math.round(((maxP - minP) / minP) * 10_000);
  }

  const volToLiq = totalLiquidityUsd > 0 ? round(totalVolume24hUsd / totalLiquidityUsd, 2) : 0;
  const buys24h = pools.reduce((s, p) => s + p.buys24h, 0);
  const sells24h = pools.reduce((s, p) => s + p.sells24h, 0);
  const uniqueTraders24h = pools.reduce((s, p) => s + p.uniqueTraders24h, 0);
  const totalTx = buys24h + sells24h;
  const buySellImbalance = totalTx > 0 ? round((buys24h - sells24h) / totalTx, 3) : 0;

  const impliedMarketCapUsd = round(token.total_supply * dexPriceUsd, 2);
  const reportedFdvUsd = primaryPool ? round(primaryPool.fdvUsd, 2) : 0;
  const supplyMismatchPct =
    impliedMarketCapUsd > 0 && reportedFdvUsd > 0
      ? round((Math.abs(reportedFdvUsd - impliedMarketCapUsd) / impliedMarketCapUsd) * 100, 2)
      : 0;

  const { tiers, maxSafeTradeUsd } = computeSlippageCurve(primaryReserveUsd, dexPriceUsd);

  // Composite 0-100 liquidity & structural risk scoring
  let score = 0;
  const tags: RiskTag[] = [];
  const reasons: string[] = [];

  if (pools.length === 0 || totalLiquidityUsd === 0) {
    score += 55;
    tags.push("THIN_LIQUIDITY");
    reasons.push("No active Base DEX liquidity pools detected for this B20 contract.");
  } else if (totalLiquidityUsd < 25_000) {
    score += 42;
    tags.push("THIN_LIQUIDITY");
    reasons.push(`Ultra-thin Base DEX depth ($${totalLiquidityUsd.toLocaleString()} total TVL; $10k exit slippage ${tiers[1].slippagePct}%).`);
  } else if (totalLiquidityUsd < 100_000) {
    score += 24;
    tags.push("THIN_LIQUIDITY");
    reasons.push(`Shallow Base DEX depth ($${totalLiquidityUsd.toLocaleString()} total TVL; max <=1.5% trade cap $${maxSafeTradeUsd.toLocaleString()}).`);
  } else if (totalLiquidityUsd < 300_000) {
    score += 10;
    reasons.push(`Moderate Base DEX liquidity ($${totalLiquidityUsd.toLocaleString()} total TVL).`);
  }

  if (pools.length === 1 || primaryPoolSharePct >= 90) {
    score += pools.length <= 1 ? 18 : 10;
    tags.push("SINGLE_POOL_CONCENTRATION");
    reasons.push(
      pools.length <= 1
        ? "100% of observed liquidity is concentrated in a single Base DEX pool (no cross-venue fallback)."
        : `Primary pool holds ${primaryPoolSharePct}% of total Base DEX liquidity.`,
    );
  }

  if (crossPoolSpreadBps >= 150) {
    score += 20;
    tags.push("CROSS_POOL_DISPERSION");
    reasons.push(`Wide cross-pool price dispersion (${crossPoolSpreadBps} bps across Base venues).`);
  } else if (crossPoolSpreadBps >= 50) {
    score += 10;
    tags.push("CROSS_POOL_DISPERSION");
    reasons.push(`Elevated cross-pool spread (${crossPoolSpreadBps} bps across Base DEX pools).`);
  }

  if (volToLiq >= 25) {
    score += 18;
    tags.push("HIGH_TURNOVER");
    reasons.push(`Extreme 24h volume/liquidity turnover (${volToLiq}x), signaling thin resting depth or choppy flow.`);
  } else if (volToLiq >= 10) {
    score += 10;
    tags.push("HIGH_TURNOVER");
    reasons.push(`High 24h volume/liquidity turnover (${volToLiq}x).`);
  }

  if (multiplierDriftBps >= 100) {
    score += 14;
    tags.push("MULTIPLIER_DRIFT");
    reasons.push(
      `Significant B20 corporate-action multiplier (${multiplier.toFixed(6)}, ${multiplierDriftBps} bps drift): DEX token price ($${dexPriceUsd}) diverges from underlying per-share equivalent ($${underlyingEquivalentUsd}).`,
    );
  } else if (multiplierDriftBps >= 3) {
    score += 5;
    tags.push("MULTIPLIER_DRIFT");
    reasons.push(
      `Active B20 multiplier adjustment (${multiplier.toFixed(6)}, ${multiplierDriftBps} bps drift from reinvested dividends/corporate actions).`,
    );
  }

  if (supplyMismatchPct >= 25) {
    score += 14;
    tags.push("SUPPLY_MISMATCH");
    reasons.push(
      `Coinbase B20 supply-implied cap ($${impliedMarketCapUsd.toLocaleString()}) diverges ${supplyMismatchPct}% from DEX-reported FDV ($${reportedFdvUsd.toLocaleString()}).`,
    );
  }

  if (Math.abs(buySellImbalance) >= 0.5 && totalTx >= 25) {
    score += 8;
    reasons.push(
      `Skewed 24h order flow (buy/sell imbalance ${(buySellImbalance * 100).toFixed(1)}% across ${totalTx} trades).`,
    );
  }

  score = Math.max(0, Math.min(100, Math.round(score)));
  const level = classifyRiskLevel(score);

  const routingNote = !primaryPool
    ? "No executable Base DEX route found; avoid blind market orders."
    : level === "CRITICAL" || level === "HIGH"
      ? `Caution (${level}): primary venue ${primaryPool.name} supports only $${maxSafeTradeUsd.toLocaleString()} within 1.5% impact; split orders or wait for deeper quotes.`
      : `Route via ${primaryPool.name} (${primaryPool.dex}); supports up to $${maxSafeTradeUsd.toLocaleString()} single-clip at <=1.5% estimated impact.`;

  const digestPayload = {
    schemaVersion: ANALYTICS_SCHEMA_VERSION,
    symbol: token.symbol,
    contractAddress: token.contract_address.toLowerCase(),
    dexPriceUsd,
    multiplier,
    underlyingEquivalentUsd,
    totalLiquidityUsd,
    crossPoolSpreadBps,
    maxSafeTradeUsd,
    riskScore: score,
    riskLevel: level,
    tags,
  };
  const decisionDigest = await sha256Hex(digestPayload);

  return {
    schemaVersion: ANALYTICS_SCHEMA_VERSION,
    generatedAt: new Date().toISOString(),
    dataSource,
    token: {
      symbol: token.symbol,
      name: token.name,
      contractAddress: token.contract_address,
      decimals: token.decimals,
      totalSupply: token.total_supply,
      isin: token.isin,
      adgmIsin: token.adgm_isin,
      firstMintDate: token.first_mint_date,
      iconUrl: token.icon_url,
    },
    protocol,
    pricing: {
      dexPriceUsd,
      primaryPoolPriceUsd,
      multiplier,
      underlyingEquivalentUsd,
      multiplierDriftBps,
      multiplierDriftPct,
      isMultiplierAdjusted,
      priceChange24hPct: primaryPool ? round(primaryPool.priceChange24hPct, 2) : 0,
    },
    liquidity: {
      poolCount: pools.length,
      totalLiquidityUsd,
      totalVolume24hUsd,
      primaryPoolAddress: primaryPool?.address ?? null,
      primaryPoolName: primaryPool?.name ?? null,
      primaryPoolDex: primaryPool?.dex ?? null,
      primaryPoolReserveUsd: primaryReserveUsd,
      primaryPoolSharePct,
      crossPoolSpreadBps,
      volToLiq,
      buys24h,
      sells24h,
      uniqueTraders24h,
      buySellImbalance,
      impliedMarketCapUsd,
      reportedFdvUsd,
      supplyMismatchPct,
    },
    slippage: {
      model: "constant_product_one_sided_primary",
      safeThresholdPct: SAFE_SLIPPAGE_PCT,
      maxSafeTradeUsd,
      tiers,
    },
    risk: {
      score,
      level,
      tags,
      reasons,
    },
    routing: {
      bestPoolAddress: primaryPool?.address ?? null,
      bestPoolName: primaryPool?.name ?? null,
      bestDex: primaryPool?.dex ?? null,
      safeExecutionCapUsd: maxSafeTradeUsd,
      note: routingNote,
    },
    pools,
    decisionDigest,
    disclaimer: READ_ONLY_DISCLAIMER,
  };
}

export async function compareStocks(reports: StockInspectReport[]): Promise<StockCompareReport> {
  if (reports.length < 2 || reports.length > 5) {
    throw new Error("stock_compare requires between 2 and 5 distinct Base B20 stocks");
  }

  const sorted = [...reports].sort((a, b) => {
    if (a.risk.score !== b.risk.score) return a.risk.score - b.risk.score;
    if (b.slippage.maxSafeTradeUsd !== a.slippage.maxSafeTradeUsd) {
      return b.slippage.maxSafeTradeUsd - a.slippage.maxSafeTradeUsd;
    }
    return a.liquidity.crossPoolSpreadBps - b.liquidity.crossPoolSpreadBps;
  });

  const ranked: StockCompareEntry[] = sorted.map((r, idx) => ({
    rank: idx + 1,
    symbol: r.token.symbol,
    contractAddress: r.token.contractAddress,
    dexPriceUsd: r.pricing.dexPriceUsd,
    multiplier: r.pricing.multiplier,
    underlyingEquivalentUsd: r.pricing.underlyingEquivalentUsd,
    multiplierDriftBps: r.pricing.multiplierDriftBps,
    totalLiquidityUsd: r.liquidity.totalLiquidityUsd,
    totalVolume24hUsd: r.liquidity.totalVolume24hUsd,
    crossPoolSpreadBps: r.liquidity.crossPoolSpreadBps,
    maxSafeTradeUsd: r.slippage.maxSafeTradeUsd,
    slippage10kPct: r.slippage.tiers[1]?.slippagePct ?? 100,
    riskScore: r.risk.score,
    riskLevel: r.risk.level,
    riskTags: r.risk.tags,
    bestPoolName: r.routing.bestPoolName,
    decisionDigest: r.decisionDigest,
  }));

  const best = sorted[0];
  const worst = sorted[sorted.length - 1];
  const safeCandidate = sorted.find((r) => r.risk.level === "LOW" || r.risk.level === "MEDIUM") ?? null;

  const dataSource: DataSourceMode = reports.every((r) => r.dataSource === "live")
    ? "live"
    : reports.every((r) => r.dataSource === "fixture_demo")
      ? "fixture_demo"
      : "fixture_fallback";

  const comparisonDigest = await sha256Hex(
    ranked.map((e) => ({ symbol: e.symbol, rank: e.rank, riskScore: e.riskScore, digest: e.decisionDigest })),
  );

  return {
    schemaVersion: ANALYTICS_SCHEMA_VERSION,
    generatedAt: new Date().toISOString(),
    dataSource,
    count: ranked.length,
    ranked,
    recommendedRoute: safeCandidate
      ? {
          symbol: safeCandidate.token.symbol,
          contractAddress: safeCandidate.token.contractAddress,
          bestPoolName: safeCandidate.routing.bestPoolName,
          maxSafeTradeUsd: safeCandidate.slippage.maxSafeTradeUsd,
          riskScore: safeCandidate.risk.score,
          riskLevel: safeCandidate.risk.level,
          rationale: `Lowest structural risk (${safeCandidate.risk.score}/100 ${safeCandidate.risk.level}) with $${safeCandidate.slippage.maxSafeTradeUsd.toLocaleString()} <=1.5% trade depth via ${safeCandidate.routing.bestPoolName ?? "primary pool"}.`,
        }
      : null,
    noSafePick: !safeCandidate,
    highestRiskWarning: {
      symbol: worst.token.symbol,
      riskScore: worst.risk.score,
      riskLevel: worst.risk.level,
      tags: worst.risk.tags,
      summary:
        worst.risk.reasons[0] ??
        `${worst.token.symbol} scored ${worst.risk.score}/100 (${worst.risk.level}) vs top candidate ${best.token.symbol} (${best.risk.score}/100).`,
    },
    comparisonDigest,
    disclaimer: READ_ONLY_DISCLAIMER,
  };
}

export interface MultiplierRadarOptions {
  onlyAdjusted?: boolean;
  minDriftBps?: number;
  limit?: number;
  search?: string;
}

export function buildMultiplierRadar(
  tokens: B20Token[],
  protocol: B20ChainConfig,
  dataSource: DataSourceMode,
  options: MultiplierRadarOptions = {},
): MultiplierRadarReport {
  const onlyAdjusted = options.onlyAdjusted === true;
  const minDriftBps = typeof options.minDriftBps === "number" && Number.isFinite(options.minDriftBps)
    ? Math.max(0, options.minDriftBps)
    : 0;
  const limit = typeof options.limit === "number" && Number.isFinite(options.limit)
    ? Math.max(1, Math.min(100, Math.trunc(options.limit)))
    : 25;
  const search = typeof options.search === "string" ? options.search.trim().toLowerCase() : "";

  const mapped: MultiplierRadarItem[] = tokens.map((t) => {
    const mult = t.multiplier > 0 ? t.multiplier : 1;
    const driftBps = Math.round(Math.abs(mult - 1) * 10_000);
    const isAdjusted = Math.abs(mult - 1) > 1e-6;
    const corporateActionClass: MultiplierRadarItem["corporateActionClass"] = !isAdjusted
      ? "NONE"
      : driftBps >= 500
        ? "SPLIT_OR_MAJOR_ADJUSTMENT"
        : "DIVIDEND_REINVEST";
    return {
      symbol: t.symbol,
      name: t.name,
      contractAddress: t.contract_address,
      isin: t.isin,
      adgmIsin: t.adgm_isin,
      totalSupply: t.total_supply,
      multiplier: mult,
      multiplierDriftBps: driftBps,
      multiplierDriftPct: round((mult - 1) * 100, 4),
      isAdjusted,
      corporateActionClass,
      firstMintDate: t.first_mint_date,
    };
  });

  const adjustedAll = mapped.filter((m) => m.isAdjusted).sort((a, b) => b.multiplierDriftBps - a.multiplierDriftBps);

  const filtered = mapped
    .filter((m) => {
      if (onlyAdjusted && !m.isAdjusted) return false;
      if (m.multiplierDriftBps < minDriftBps) return false;
      if (search && !m.symbol.toLowerCase().includes(search) && !m.name.toLowerCase().includes(search) && !m.isin.toLowerCase().includes(search)) {
        return false;
      }
      return true;
    })
    .sort((a, b) => {
      if (b.multiplierDriftBps !== a.multiplierDriftBps) return b.multiplierDriftBps - a.multiplierDriftBps;
      return b.totalSupply - a.totalSupply;
    });

  const topSupplyLeaders = [...mapped]
    .sort((a, b) => b.totalSupply - a.totalSupply)
    .slice(0, 5);

  return {
    schemaVersion: ANALYTICS_SCHEMA_VERSION,
    generatedAt: new Date().toISOString(),
    dataSource,
    protocol,
    summary: {
      totalCatalogTokens: tokens.length,
      matchedCount: filtered.length,
      adjustedCount: adjustedAll.length,
      majorSplitCount: adjustedAll.filter((m) => m.corporateActionClass === "SPLIT_OR_MAJOR_ADJUSTMENT").length,
      dividendDriftCount: adjustedAll.filter((m) => m.corporateActionClass === "DIVIDEND_REINVEST").length,
      maxDriftBps: adjustedAll[0]?.multiplierDriftBps ?? 0,
      topAdjustedSymbol: adjustedAll[0]?.symbol ?? null,
    },
    items: filtered.slice(0, limit),
    topSupplyLeaders,
    disclaimer: READ_ONLY_DISCLAIMER,
  };
}
