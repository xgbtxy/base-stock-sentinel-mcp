import {
  READ_ONLY_DISCLAIMER,
  type B20ChainConfig,
  type B20Token,
  type DataSourceMode,
  type DexPool,
  type ExecutionRegime,
  type MultiplierRadarItem,
  type MultiplierRadarReport,
  type PoolSplitAllocation,
  type RiskLevel,
  type RiskTag,
  type SlippageTier,
  type StockCompareEntry,
  type StockCompareReport,
  type StockExecutionPlanReport,
  type StockInspectReport,
} from "./types.js";

export const ANALYTICS_SCHEMA_VERSION = "0.3.0";
export const SLIPPAGE_TIERS_USD = [1_000, 10_000, 50_000] as const;
export const SAFE_SLIPPAGE_PCT = 1.5;
export const MIN_ROUTABLE_POOL_USD = 500;
export const DEFAULT_EXECUTION_CLIP_USD = 25_000;
export const MIN_EXECUTION_CLIP_USD = 100;
export const MAX_EXECUTION_CLIP_USD = 500_000;
export const DEFAULT_MAX_SLIPPAGE_BPS = 150;
export const MIN_MAX_SLIPPAGE_BPS = 10;
export const MAX_MAX_SLIPPAGE_BPS = 1_000;
export const GHOST_POOL_MIN_RESERVE_USD = 5_000;
export const GHOST_POOL_MIN_VOL24H_USD = 10;

/**
 * Institutional & canonical Base DEX settlement quote assets eligible for direct equity order routing.
 * Excludes arbitrary third-party meme/exotic tokens paired against B20 contracts on permissionless V3/V4 hooks.
 */
export const STANDARD_SETTLEMENT_QUOTES = new Set([
  "USDC",
  "USDBC",
  "USDT",
  "USDT0",
  "USD₮0",
  "DAI",
  "USDS",
  "EURC",
  "WETH",
  "ETH",
  "CBBTC",
  "WBTC",
  "CBETH",
  "WSTETH",
]);

export function extractCounterpartySymbol(poolName: string, tokenSymbol: string): string {
  if (typeof poolName !== "string" || typeof tokenSymbol !== "string") return "";
  const parts = poolName.split("/");
  if (parts.length < 2) return "";
  const left = (parts[0]?.trim().split(/\s+/)[0] ?? "").trim();
  const right = (parts[1]?.trim().split(/\s+/)[0] ?? "").trim();
  if (!left || !right) return "";
  const symLower = tokenSymbol.trim().toLowerCase();
  if (!symLower) return "";
  if (left.toLowerCase() === symLower) return right;
  if (right.toLowerCase() === symLower) return left;
  // For synthetic unlisted 0x contract queries (symbol "B20_XXXX"), allow matching if exactly one side is a known settlement quote
  if (symLower.startsWith("b20_")) {
    if (STANDARD_SETTLEMENT_QUOTES.has(right.toUpperCase())) return right;
    if (STANDARD_SETTLEMENT_QUOTES.has(left.toUpperCase())) return left;
  }
  return "";
}

/** Fail-closed check: unrecognized or missing counterparty symbols are NEVER treated as standard settlement pools. */
export function isStandardSettlementPool(pool: DexPool, tokenSymbol: string): boolean {
  if (!pool || typeof pool.name !== "string") return false;
  const counterparty = extractCounterpartySymbol(pool.name, tokenSymbol);
  if (!counterparty) return false;
  return STANDARD_SETTLEMENT_QUOTES.has(counterparty.toUpperCase());
}

export function isDormantGhostPool(pool: DexPool): boolean {
  return (
    Number.isFinite(pool.reserveUsd) &&
    pool.reserveUsd >= GHOST_POOL_MIN_RESERVE_USD &&
    (!Number.isFinite(pool.volume24hUsd) || pool.volume24hUsd < GHOST_POOL_MIN_VOL24H_USD)
  );
}

/**
 * Unified fail-closed settlement pool filter used identically across `stock_inspect` and `stock_execution_plan`:
 * - Excludes sub-$500 TVL dust pools (`filteredDustCount`),
 * - Excludes non-standard/unrecognized counterparty hooks (e.g. MEAT/METAc, DGUY/AMZNc, malformed names)
 *   and dormant zero-volume ghost-TVL hooks (`>= $5,000` TVL with `< $10` 24h volume) (`filteredExoticOrGhostCount`).
 * - Never fails open to exotic or dormant ghost pools when no clean active settlement pool exists.
 */
export function selectCleanSettlementPools(
  rawPools: DexPool[],
  tokenSymbol: string,
): {
  cleanPools: DexPool[];
  filteredDustCount: number;
  filteredExoticOrGhostCount: number;
  quarantinedCount: number;
} {
  const observedCount = rawPools.length;
  if (observedCount === 0) {
    return { cleanPools: [], filteredDustCount: 0, filteredExoticOrGhostCount: 0, quarantinedCount: 0 };
  }

  const aboveDust = rawPools.filter(
    (p) => p && typeof p.name === "string" && Number.isFinite(p.reserveUsd) && p.reserveUsd >= MIN_ROUTABLE_POOL_USD,
  );
  const filteredDustCount = observedCount - aboveDust.length;
  const cleanPools = aboveDust.filter(
    (p) => isStandardSettlementPool(p, tokenSymbol) && !isDormantGhostPool(p),
  );
  const filteredExoticOrGhostCount = aboveDust.length - cleanPools.length;

  return {
    cleanPools,
    filteredDustCount,
    filteredExoticOrGhostCount,
    quarantinedCount: observedCount - cleanPools.length,
  };
}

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

function safeReserveWeight(reserveUsd: number): number {
  return Number.isFinite(reserveUsd) ? Math.max(reserveUsd, 1) : 1;
}

export async function analyzeStock(
  token: B20Token,
  rawPools: DexPool[],
  protocol: B20ChainConfig,
  dataSource: DataSourceMode,
): Promise<StockInspectReport> {
  const { cleanPools, quarantinedCount } = selectCleanSettlementPools(rawPools, token.symbol);
  const pools = [...cleanPools].sort((a, b) => b.reserveUsd - a.reserveUsd);
  const primaryPool = pools[0] ?? null;

  const totalLiquidityUsd = round(pools.reduce((s, p) => s + p.reserveUsd, 0), 2);
  const totalVolume24hUsd = round(pools.reduce((s, p) => s + p.volume24hUsd, 0), 2);
  const primaryReserveUsd = primaryPool ? round(primaryPool.reserveUsd, 2) : 0;
  const primaryPoolSharePct = totalLiquidityUsd > 0 ? round((primaryReserveUsd / totalLiquidityUsd) * 100, 2) : 0;

  // Liquidity-weighted average price across pools with valid prices
  const pricedPools = pools.filter((p) => p && Number.isFinite(p.tokenPriceUsd) && p.tokenPriceUsd > 0);
  const weightedPriceSum = pricedPools.reduce((s, p) => s + p.tokenPriceUsd * safeReserveWeight(p.reserveUsd), 0);
  const weightedReserveSum = pricedPools.reduce((s, p) => s + safeReserveWeight(p.reserveUsd), 0);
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
    reasons.push(
      quarantinedCount > 0
        ? `No routable Base DEX settlement pools (>= $${MIN_ROUTABLE_POOL_USD} TVL, verified quote asset, active volume); quarantined ${quarantinedCount} dust, exotic, or dormant-ghost pool(s).`
        : "No active Base DEX liquidity pools detected for this B20 contract.",
    );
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
      quarantinedPoolCount: quarantinedCount,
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
    ? Math.max(1, Math.min(500, Math.trunc(options.limit)))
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

export interface ExecutionPlanOptions {
  clipUsd?: number;
  maxSlippageBps?: number;
}

/**
 * Pure read-only KKT optimal multi-pool constant-product execution split + TWAP planner.
 *
 * Mathematical proof of multi-pool split optimality:
 * For pool i with one-sided depth R_i = reserveUsd_i / 2 and allocated trade size dx_i >= 0,
 * constant-product price impact is impact_i(dx_i) = dx_i / (R_i + dx_i), and net output is
 * out_i(dx_i) = dx_i * (1 - impact_i) = R_i * dx_i / (R_i + dx_i), which is strictly concave
 * since d²(out_i)/d(dx_i)² = -2 * R_i² / (R_i + dx_i)³ < 0.
 *
 * Maximizing sum_i out_i(dx_i) subject to sum_i dx_i = D (D = clipUsd > 0) yields KKT stationarity:
 * d(out_i)/d(dx_i) = (R_i / (R_i + dx_i))² = lambda  =>  dx_i / R_i = D / R_total  (for all i),
 * where R_total = sum_i R_i. Thus optimal weights are w_i = R_i / R_total, equalizing every pool's
 * impact to D / (R_total + D) < D / (R_1 + D) whenever K >= 2 eligible pools exist (R_total > R_1).
 */
export async function buildExecutionPlan(
  token: B20Token,
  rawPools: DexPool[],
  protocol: B20ChainConfig,
  dataSource: DataSourceMode,
  options: ExecutionPlanOptions = {},
): Promise<StockExecutionPlanReport> {
  const clipUsd = options.clipUsd ?? DEFAULT_EXECUTION_CLIP_USD;
  if (typeof clipUsd !== "number" || !Number.isFinite(clipUsd) || clipUsd < MIN_EXECUTION_CLIP_USD || clipUsd > MAX_EXECUTION_CLIP_USD) {
    throw new Error(`clip_usd must be a finite number between ${MIN_EXECUTION_CLIP_USD} and ${MAX_EXECUTION_CLIP_USD}`);
  }

  const maxSlippageBps = options.maxSlippageBps ?? DEFAULT_MAX_SLIPPAGE_BPS;
  if (
    typeof maxSlippageBps !== "number" ||
    !Number.isFinite(maxSlippageBps) ||
    maxSlippageBps < MIN_MAX_SLIPPAGE_BPS ||
    maxSlippageBps > MAX_MAX_SLIPPAGE_BPS
  ) {
    throw new Error(`max_slippage_bps must be a finite number between ${MIN_MAX_SLIPPAGE_BPS} and ${MAX_MAX_SLIPPAGE_BPS}`);
  }

  const observedPoolCount = rawPools.length;
  const {
    cleanPools: filteredCleanPools,
    filteredDustCount: filteredDustPoolCount,
    filteredExoticOrGhostCount: filteredExoticOrGhostPoolCount,
  } = selectCleanSettlementPools(rawPools, token.symbol);

  const eligiblePools = [...filteredCleanPools].sort(
    (a, b) => b.reserveUsd - a.reserveUsd || a.address.toLowerCase().localeCompare(b.address.toLowerCase()),
  );

  const eligiblePoolCount = eligiblePools.length;

  // Liquidity-weighted reference price across eligible pools (for NO_LIQUIDITY advisory, only use standard non-ghost quotes if present)
  const stdNonGhostRaw = rawPools.filter(
    (p) => p && isStandardSettlementPool(p, token.symbol) && !isDormantGhostPool(p),
  );
  const priceSourcePools = (eligiblePools.length > 0 ? eligiblePools : stdNonGhostRaw).filter(
    (p) => p && Number.isFinite(p.tokenPriceUsd) && p.tokenPriceUsd > 0,
  );
  const weightedPriceSum = priceSourcePools.reduce((s, p) => s + p.tokenPriceUsd * safeReserveWeight(p.reserveUsd), 0);
  const weightedReserveSum = priceSourcePools.reduce((s, p) => s + safeReserveWeight(p.reserveUsd), 0);
  const dexPriceUsd = weightedReserveSum > 0 ? round(weightedPriceSum / weightedReserveSum, 4) : 0;

  const multiplier = token.multiplier > 0 ? token.multiplier : 1;
  const underlyingEquivalentUsd = dexPriceUsd > 0 ? round(dexPriceUsd / multiplier, 4) : 0;
  const multiplierDriftBps = Math.round(Math.abs(multiplier - 1) * 10_000);
  const multiplierDriftPct = round((multiplier - 1) * 100, 4);
  const isAdjusted = Math.abs(multiplier - 1) > 1e-6;
  const estimatedTokensBeforeSlippage = dexPriceUsd > 0 ? round(clipUsd / dexPriceUsd, 6) : 0;
  const impliedUnderlyingShares = underlyingEquivalentUsd > 0 ? round(clipUsd / underlyingEquivalentUsd, 6) : 0;

  const advisory = isAdjusted
    ? `Active B20 corporate-action multiplier (${multiplier.toFixed(6)}, ${multiplierDriftBps} bps drift): 1 ${token.symbol} token represents ${multiplier.toFixed(6)} underlying shares. Benchmark execution against multiplier-adjusted share equivalent ($${underlyingEquivalentUsd.toFixed(4)} = dexPrice / multiplier), never raw 1:1 offchain equity quotes.`
    : `Multiplier is ${multiplier.toFixed(6)} (0 bps drift): 1 ${token.symbol} token currently maps 1:1 to 1 underlying share; re-verify multiplier around dividend ex-dates or stock splits.`;

  const pricedEligible = eligiblePools.filter((p) => p.tokenPriceUsd > 0);
  let crossPoolSpreadBps = 0;
  if (pricedEligible.length >= 2) {
    const prices = pricedEligible.map((p) => p.tokenPriceUsd);
    const minP = Math.min(...prices);
    const maxP = Math.max(...prices);
    if (minP > 0) crossPoolSpreadBps = Math.round(((maxP - minP) / minP) * 10_000);
  }

  const maxSlippagePct = round(maxSlippageBps / 100, 2);
  const maxImpact = maxSlippageBps / 10_000;

  if (eligiblePoolCount === 0) {
    const executionRegime: ExecutionRegime = "NO_LIQUIDITY";
    const clipRounded = round(clipUsd, 2);
    const exclParts: string[] = [];
    if (filteredDustPoolCount > 0) exclParts.push(`${filteredDustPoolCount} sub-$${MIN_ROUTABLE_POOL_USD} dust pool(s)`);
    if (filteredExoticOrGhostPoolCount > 0) exclParts.push(`${filteredExoticOrGhostPoolCount} exotic/ghost counterparty pool(s)`);
    const summary = `No routable Base DEX settlement pools (>= $${MIN_ROUTABLE_POOL_USD} TVL) found for ${token.symbol}; ${exclParts.length > 0 ? `${exclParts.join(" and ")} excluded. ` : ""}Do not submit market or TWAP orders.`;

    const digestPayload = {
      schemaVersion: ANALYTICS_SCHEMA_VERSION,
      symbol: token.symbol,
      contractAddress: token.contract_address.toLowerCase(),
      clipUsd: clipRounded,
      maxSlippageBps,
      executionRegime,
      eligiblePoolCount: 0,
      naiveSlippageBps: 10_000,
      splitSlippageBps: 10_000,
      twapTrancheCount: 0,
      twapSlippageBps: 10_000,
      multiplier,
      allocations: [],
    };
    const planDigest = await sha256Hex(digestPayload);

    return {
      schemaVersion: ANALYTICS_SCHEMA_VERSION,
      generatedAt: new Date().toISOString(),
      dataSource,
      executable: false,
      executionRegime,
      token: {
        symbol: token.symbol,
        name: token.name,
        contractAddress: token.contract_address,
        decimals: token.decimals,
        isin: token.isin,
        adgmIsin: token.adgm_isin,
      },
      protocol,
      orderParams: {
        clipUsd: clipRounded,
        maxSlippageBps,
        maxSlippagePct,
        minRoutablePoolUsd: MIN_ROUTABLE_POOL_USD,
      },
      liquidityFilter: {
        observedPoolCount,
        eligiblePoolCount: 0,
        filteredDustPoolCount,
        filteredExoticOrGhostPoolCount,
        totalEligibleLiquidityUsd: 0,
        totalOneSidedDepthUsd: 0,
        crossPoolSpreadBps: 0,
      },
      mathProofSummary: {
        model: "constant_product_one_sided_kkt_equal_ratio",
        optimalityCondition: "No eligible pools (R_total = 0); KKT simplex allocation undefined.",
        equalizedDepthRatio: 0,
      },
      allocations: [],
      strategies: {
        naiveSinglePool: {
          poolAddress: null,
          poolName: null,
          dex: null,
          oneSidedDepthUsd: 0,
          slippageBps: 10_000,
          slippagePct: 100,
          estimatedSlippageUsd: clipRounded,
          estimatedOutputUsd: 0,
          withinBudget: false,
        },
        optimalMultiPoolSplit: {
          eligiblePoolCount: 0,
          totalOneSidedDepthUsd: 0,
          equalizedMarginalRatio: 0,
          slippageBps: 10_000,
          slippagePct: 100,
          estimatedSlippageUsd: clipRounded,
          estimatedOutputUsd: 0,
          withinBudget: false,
        },
        twapPlan: {
          recommended: false,
          trancheCount: 0,
          trancheClipUsd: 0,
          recommendedIntervalSeconds: 0,
          estimatedDurationMinutes: 0,
          maxSingleClipWithinBudgetUsd: 0,
          perTrancheSlippageBps: 10_000,
          perTrancheSlippagePct: 100,
          estimatedTotalSlippageUsd: clipRounded,
          estimatedTotalOutputUsd: 0,
          withinBudget: false,
          replenishmentAssumption:
            "No routable Base DEX liquidity (>= $500 TVL); TWAP scheduling cannot mitigate zero resting depth.",
        },
        savings: {
          splitVsNaiveBps: 0,
          splitVsNaiveReductionPct: 0,
          splitVsNaiveUsd: 0,
          twapVsNaiveBps: 0,
          twapVsNaiveReductionPct: 0,
          twapVsNaiveUsd: 0,
          twapVsSplitBps: 0,
          twapVsSplitUsd: 0,
        },
      },
      multiplierAdvisory: {
        multiplier,
        isAdjusted,
        multiplierDriftBps,
        multiplierDriftPct,
        dexPriceUsd,
        underlyingEquivalentUsd,
        estimatedTokensBeforeSlippage,
        impliedUnderlyingShares,
        advisory,
      },
      summary,
      planDigest,
      disclaimer: READ_ONLY_DISCLAIMER,
    };
  }

  const primaryPool = eligiblePools[0];
  const primaryDepth = primaryPool.reserveUsd / 2;
  const rawTotalLiquidity = eligiblePools.reduce((s, p) => s + p.reserveUsd, 0);
  const totalDepth = rawTotalLiquidity / 2;

  // 1. Naive single-pool impact (100% of clipUsd routed to deepest primary pool R_1)
  const naiveImpact = clipUsd / (primaryDepth + clipUsd);
  const naiveBps = round(naiveImpact * 10_000, 2);
  const naivePct = round(naiveImpact * 100, 4);
  const naiveSlippageUsd = round(clipUsd * naiveImpact, 2);
  const naiveOutputUsd = round(clipUsd * (1 - naiveImpact), 2);
  const naiveWithinBudget = naiveImpact <= maxImpact + 1e-12;

  // 2. KKT Optimal Multi-Pool Split (dx_i = clipUsd * (R_i / R_total) => equalized impact D / (R_total + D))
  const splitImpact = clipUsd / (totalDepth + clipUsd);
  const splitBps = round(splitImpact * 10_000, 2);
  const splitPct = round(splitImpact * 100, 4);
  const splitSlippageUsd = round(clipUsd * splitImpact, 2);
  const splitOutputUsd = round(clipUsd * (1 - splitImpact), 2);
  const splitWithinBudget = splitImpact <= maxImpact + 1e-12;
  const equalizedDepthRatio = round(clipUsd / totalDepth, 6);

  // 3. TWAP Sizing against aggregate optimal split depth R_total
  const rawMaxSingleClip = totalDepth * (maxImpact / (1 - maxImpact));
  const maxSingleClipWithinBudgetUsd = round(rawMaxSingleClip, 2);

  let executionRegime: ExecutionRegime;
  let twapRecommended: boolean;
  let trancheCount: number;
  let rawTrancheClip: number;

  if (splitWithinBudget) {
    executionRegime = "SINGLE_CLIP_OPTIMAL";
    twapRecommended = false;
    trancheCount = 1;
    rawTrancheClip = clipUsd;
  } else {
    executionRegime = "TWAP_REQUIRED";
    twapRecommended = true;
    trancheCount = Math.max(2, Math.ceil(clipUsd / rawMaxSingleClip));
    while ((clipUsd / trancheCount) / (totalDepth + clipUsd / trancheCount) > maxImpact + 1e-12) {
      trancheCount++;
    }
    rawTrancheClip = clipUsd / trancheCount;
  }

  const trancheImpact = rawTrancheClip / (totalDepth + rawTrancheClip);
  const twapBps = round(trancheImpact * 10_000, 2);
  const twapPct = round(trancheImpact * 100, 4);
  const twapTotalSlippageUsd = round(clipUsd * trancheImpact, 2);
  const twapTotalOutputUsd = round(clipUsd * (1 - trancheImpact), 2);
  const recommendedIntervalSeconds = twapRecommended ? 300 : 0;
  const estimatedDurationMinutes = twapRecommended ? round(((trancheCount - 1) * recommendedIntervalSeconds) / 60, 1) : 0;

  const allocations: PoolSplitAllocation[] = eligiblePools.map((p) => {
    const r_i = p.reserveUsd / 2;
    const w_i = r_i / totalDepth;
    const allocUsd = clipUsd * w_i;
    const trancheAllocUsd = rawTrancheClip * w_i;
    return {
      poolAddress: p.address,
      poolName: p.name,
      dex: p.dex,
      reserveUsd: round(p.reserveUsd, 2),
      oneSidedDepthUsd: round(r_i, 2),
      tokenPriceUsd: round(p.tokenPriceUsd, 4),
      weight: round(w_i, 6),
      weightPct: round(w_i * 100, 2),
      allocationUsd: round(allocUsd, 2),
      trancheAllocationUsd: round(trancheAllocUsd, 2),
      poolSlippageBps: splitBps,
      tranchePoolSlippageBps: twapBps,
    };
  });

  const splitVsNaiveImpact = Math.max(0, naiveImpact - splitImpact);
  const twapVsNaiveImpact = Math.max(0, naiveImpact - trancheImpact);
  const twapVsSplitImpact = Math.max(0, splitImpact - trancheImpact);

  const savings = {
    splitVsNaiveBps: round(splitVsNaiveImpact * 10_000, 2),
    splitVsNaiveReductionPct: naiveImpact > 0 ? round((splitVsNaiveImpact / naiveImpact) * 100, 2) : 0,
    splitVsNaiveUsd: round(clipUsd * splitVsNaiveImpact, 2),
    twapVsNaiveBps: round(twapVsNaiveImpact * 10_000, 2),
    twapVsNaiveReductionPct: naiveImpact > 0 ? round((twapVsNaiveImpact / naiveImpact) * 100, 2) : 0,
    twapVsNaiveUsd: round(clipUsd * twapVsNaiveImpact, 2),
    twapVsSplitBps: round(twapVsSplitImpact * 10_000, 2),
    twapVsSplitUsd: round(clipUsd * twapVsSplitImpact, 2),
  };

  const clipRounded = round(clipUsd, 2);
  const summary = twapRecommended
    ? `Split $${clipRounded.toLocaleString()} across ${eligiblePoolCount} Base DEX pool(s) in ${trancheCount} TWAP tranches ($${round(rawTrancheClip, 2).toLocaleString()}/tranche every 5m) to cap slippage at ${twapBps} bps <= ${maxSlippageBps} bps budget (saving ${savings.twapVsNaiveBps} bps / $${savings.twapVsNaiveUsd.toLocaleString()} vs naive single-pool).`
    : `Single-clip optimal split of $${clipRounded.toLocaleString()} across ${eligiblePoolCount} Base DEX pool(s) achieves ${splitBps} bps <= ${maxSlippageBps} bps budget without TWAP${eligiblePoolCount > 1 ? ` (saving ${savings.splitVsNaiveBps} bps / $${savings.splitVsNaiveUsd.toLocaleString()} vs naive single-pool)` : ""}.`;

  const digestPayload = {
    schemaVersion: ANALYTICS_SCHEMA_VERSION,
    symbol: token.symbol,
    contractAddress: token.contract_address.toLowerCase(),
    clipUsd: clipRounded,
    maxSlippageBps,
    executionRegime,
    eligiblePoolCount,
    naiveSlippageBps: naiveBps,
    splitSlippageBps: splitBps,
    twapTrancheCount: trancheCount,
    twapSlippageBps: twapBps,
    multiplier,
    allocations: allocations.map((a) => ({
      poolAddress: a.poolAddress.toLowerCase(),
      weight: a.weight,
    })),
  };
  const planDigest = await sha256Hex(digestPayload);

  return {
    schemaVersion: ANALYTICS_SCHEMA_VERSION,
    generatedAt: new Date().toISOString(),
    dataSource,
    executable: true,
    executionRegime,
    token: {
      symbol: token.symbol,
      name: token.name,
      contractAddress: token.contract_address,
      decimals: token.decimals,
      isin: token.isin,
      adgmIsin: token.adgm_isin,
    },
    protocol,
    orderParams: {
      clipUsd: clipRounded,
      maxSlippageBps,
      maxSlippagePct,
      minRoutablePoolUsd: MIN_ROUTABLE_POOL_USD,
    },
    liquidityFilter: {
      observedPoolCount,
      eligiblePoolCount,
      filteredDustPoolCount,
      filteredExoticOrGhostPoolCount,
      totalEligibleLiquidityUsd: round(rawTotalLiquidity, 2),
      totalOneSidedDepthUsd: round(totalDepth, 2),
      crossPoolSpreadBps,
    },
    mathProofSummary: {
      model: "constant_product_one_sided_kkt_equal_ratio",
      optimalityCondition:
        "KKT concavity optimum: dx_i / R_i = D / R_total across all eligible pools equalizes marginal output (R_total / (R_total + D))^2 and average slippage D / (R_total + D).",
      equalizedDepthRatio,
    },
    allocations,
    strategies: {
      naiveSinglePool: {
        poolAddress: primaryPool.address,
        poolName: primaryPool.name,
        dex: primaryPool.dex,
        oneSidedDepthUsd: round(primaryDepth, 2),
        slippageBps: naiveBps,
        slippagePct: naivePct,
        estimatedSlippageUsd: naiveSlippageUsd,
        estimatedOutputUsd: naiveOutputUsd,
        withinBudget: naiveWithinBudget,
      },
      optimalMultiPoolSplit: {
        eligiblePoolCount,
        totalOneSidedDepthUsd: round(totalDepth, 2),
        equalizedMarginalRatio: equalizedDepthRatio,
        slippageBps: splitBps,
        slippagePct: splitPct,
        estimatedSlippageUsd: splitSlippageUsd,
        estimatedOutputUsd: splitOutputUsd,
        withinBudget: splitWithinBudget,
      },
      twapPlan: {
        recommended: twapRecommended,
        trancheCount,
        trancheClipUsd: round(rawTrancheClip, 2),
        recommendedIntervalSeconds,
        estimatedDurationMinutes,
        maxSingleClipWithinBudgetUsd,
        perTrancheSlippageBps: twapBps,
        perTrancheSlippagePct: twapPct,
        estimatedTotalSlippageUsd: twapTotalSlippageUsd,
        estimatedTotalOutputUsd: twapTotalOutputUsd,
        withinBudget: true,
        replenishmentAssumption: twapRecommended
          ? "Assumes arbitrageurs replenish pool reserves toward equilibrium depth between 5-minute TWAP intervals."
          : "Single-clip optimal split already satisfies max_slippage_bps budget; TWAP slicing unnecessary.",
      },
      savings,
    },
    multiplierAdvisory: {
      multiplier,
      isAdjusted,
      multiplierDriftBps,
      multiplierDriftPct,
      dexPriceUsd,
      underlyingEquivalentUsd,
      estimatedTokensBeforeSlippage,
      impliedUnderlyingShares,
      advisory,
    },
    summary,
    planDigest,
    disclaimer: READ_ONLY_DISCLAIMER,
  };
}
