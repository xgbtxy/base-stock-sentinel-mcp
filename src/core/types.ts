export const READ_ONLY_DISCLAIMER =
  "Read-only onchain analytics and liquidity routing signal for Base B20 tokenized stocks. Zero private keys, no trade execution, no brokerage or US securities solicitation. Not investment advice.";

export type DataSourceMode = "live" | "fixture_demo" | "fixture_fallback";

export interface B20Token {
  contract_address: string;
  symbol: string;
  name: string;
  decimals: number;
  icon_url: string;
  total_supply: number;
  isin: string;
  multiplier: number;
  description: string;
  first_mint_date: string;
  adgm_isin: string;
}

export interface B20ChainConfig {
  chain_id: string;
  chain: string;
  policy_registry_address: string;
  token_supply_manager_address: string;
  token_factory_address: string;
}

export interface DexPool {
  address: string;
  name: string;
  dex: string;
  tokenPriceUsd: number;
  reserveUsd: number;
  volume24hUsd: number;
  fdvUsd: number;
  priceChange24hPct: number;
  buys24h: number;
  sells24h: number;
  uniqueTraders24h: number;
  poolCreatedAt: string;
}

export interface SlippageTier {
  tradeSizeUsd: number;
  slippageBps: number;
  slippagePct: number;
  estimatedOutputUsd: number;
  effectivePriceUsd: number;
  safe: boolean;
}

export type RiskLevel = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";

export type RiskTag =
  | "MULTIPLIER_DRIFT"
  | "THIN_LIQUIDITY"
  | "CROSS_POOL_DISPERSION"
  | "HIGH_TURNOVER"
  | "SINGLE_POOL_CONCENTRATION"
  | "SUPPLY_MISMATCH";

export interface StockInspectReport {
  schemaVersion: string;
  generatedAt: string;
  dataSource: DataSourceMode;
  token: {
    symbol: string;
    name: string;
    contractAddress: string;
    decimals: number;
    totalSupply: number;
    isin: string;
    adgmIsin: string;
    firstMintDate: string;
    iconUrl: string;
  };
  protocol: B20ChainConfig;
  pricing: {
    dexPriceUsd: number;
    primaryPoolPriceUsd: number;
    multiplier: number;
    underlyingEquivalentUsd: number;
    multiplierDriftBps: number;
    multiplierDriftPct: number;
    isMultiplierAdjusted: boolean;
    priceChange24hPct: number;
  };
  liquidity: {
    poolCount: number;
    quarantinedPoolCount?: number;
    totalLiquidityUsd: number;
    totalVolume24hUsd: number;
    primaryPoolAddress: string | null;
    primaryPoolName: string | null;
    primaryPoolDex: string | null;
    primaryPoolReserveUsd: number;
    primaryPoolSharePct: number;
    crossPoolSpreadBps: number;
    volToLiq: number;
    buys24h: number;
    sells24h: number;
    uniqueTraders24h: number;
    buySellImbalance: number;
    impliedMarketCapUsd: number;
    reportedFdvUsd: number;
    supplyMismatchPct: number;
  };
  slippage: {
    model: "constant_product_one_sided_primary";
    safeThresholdPct: number;
    maxSafeTradeUsd: number;
    tiers: SlippageTier[];
  };
  risk: {
    score: number;
    level: RiskLevel;
    tags: RiskTag[];
    reasons: string[];
  };
  routing: {
    bestPoolAddress: string | null;
    bestPoolName: string | null;
    bestDex: string | null;
    safeExecutionCapUsd: number;
    note: string;
  };
  pools: DexPool[];
  decisionDigest: string;
  disclaimer: string;
}

export interface StockCompareEntry {
  rank: number;
  symbol: string;
  contractAddress: string;
  dexPriceUsd: number;
  multiplier: number;
  underlyingEquivalentUsd: number;
  multiplierDriftBps: number;
  totalLiquidityUsd: number;
  totalVolume24hUsd: number;
  crossPoolSpreadBps: number;
  maxSafeTradeUsd: number;
  slippage10kPct: number;
  riskScore: number;
  riskLevel: RiskLevel;
  riskTags: RiskTag[];
  bestPoolName: string | null;
  decisionDigest: string;
}

export interface StockCompareReport {
  schemaVersion: string;
  generatedAt: string;
  dataSource: DataSourceMode;
  count: number;
  ranked: StockCompareEntry[];
  recommendedRoute: {
    symbol: string;
    contractAddress: string;
    bestPoolName: string | null;
    maxSafeTradeUsd: number;
    riskScore: number;
    riskLevel: RiskLevel;
    rationale: string;
  } | null;
  noSafePick: boolean;
  highestRiskWarning: {
    symbol: string;
    riskScore: number;
    riskLevel: RiskLevel;
    tags: RiskTag[];
    summary: string;
  };
  comparisonDigest: string;
  disclaimer: string;
}

export interface MultiplierRadarItem {
  symbol: string;
  name: string;
  contractAddress: string;
  isin: string;
  adgmIsin: string;
  totalSupply: number;
  multiplier: number;
  multiplierDriftBps: number;
  multiplierDriftPct: number;
  isAdjusted: boolean;
  corporateActionClass: "NONE" | "DIVIDEND_REINVEST" | "SPLIT_OR_MAJOR_ADJUSTMENT";
  firstMintDate: string;
}

export interface MultiplierRadarReport {
  schemaVersion: string;
  generatedAt: string;
  dataSource: DataSourceMode;
  protocol: B20ChainConfig;
  summary: {
    totalCatalogTokens: number;
    matchedCount: number;
    adjustedCount: number;
    majorSplitCount: number;
    dividendDriftCount: number;
    maxDriftBps: number;
    topAdjustedSymbol: string | null;
  };
  items: MultiplierRadarItem[];
  topSupplyLeaders: MultiplierRadarItem[];
  disclaimer: string;
}

export type ExecutionRegime = "SINGLE_CLIP_OPTIMAL" | "TWAP_REQUIRED" | "NO_LIQUIDITY";

export interface PoolSplitAllocation {
  poolAddress: string;
  poolName: string;
  dex: string;
  reserveUsd: number;
  oneSidedDepthUsd: number;
  tokenPriceUsd: number;
  weight: number;
  weightPct: number;
  allocationUsd: number;
  trancheAllocationUsd: number;
  poolSlippageBps: number;
  tranchePoolSlippageBps: number;
}

export interface ExecutionStrategyComparison {
  naiveSinglePool: {
    poolAddress: string | null;
    poolName: string | null;
    dex: string | null;
    oneSidedDepthUsd: number;
    slippageBps: number;
    slippagePct: number;
    estimatedSlippageUsd: number;
    estimatedOutputUsd: number;
    withinBudget: boolean;
  };
  optimalMultiPoolSplit: {
    eligiblePoolCount: number;
    totalOneSidedDepthUsd: number;
    equalizedMarginalRatio: number;
    slippageBps: number;
    slippagePct: number;
    estimatedSlippageUsd: number;
    estimatedOutputUsd: number;
    withinBudget: boolean;
  };
  twapPlan: {
    recommended: boolean;
    trancheCount: number;
    trancheClipUsd: number;
    recommendedIntervalSeconds: number;
    estimatedDurationMinutes: number;
    maxSingleClipWithinBudgetUsd: number;
    perTrancheSlippageBps: number;
    perTrancheSlippagePct: number;
    estimatedTotalSlippageUsd: number;
    estimatedTotalOutputUsd: number;
    withinBudget: boolean;
    replenishmentAssumption: string;
  };
  savings: {
    splitVsNaiveBps: number;
    splitVsNaiveReductionPct: number;
    splitVsNaiveUsd: number;
    twapVsNaiveBps: number;
    twapVsNaiveReductionPct: number;
    twapVsNaiveUsd: number;
    twapVsSplitBps: number;
    twapVsSplitUsd: number;
  };
}

export interface StockExecutionPlanReport {
  schemaVersion: string;
  generatedAt: string;
  dataSource: DataSourceMode;
  executable: boolean;
  executionRegime: ExecutionRegime;
  token: {
    symbol: string;
    name: string;
    contractAddress: string;
    decimals: number;
    isin: string;
    adgmIsin: string;
  };
  protocol: B20ChainConfig;
  orderParams: {
    clipUsd: number;
    maxSlippageBps: number;
    maxSlippagePct: number;
    minRoutablePoolUsd: number;
  };
  liquidityFilter: {
    observedPoolCount: number;
    eligiblePoolCount: number;
    filteredDustPoolCount: number;
    filteredExoticOrGhostPoolCount?: number;
    totalEligibleLiquidityUsd: number;
    totalOneSidedDepthUsd: number;
    crossPoolSpreadBps: number;
  };
  mathProofSummary: {
    model: "constant_product_one_sided_kkt_equal_ratio";
    optimalityCondition: string;
    equalizedDepthRatio: number;
  };
  allocations: PoolSplitAllocation[];
  strategies: ExecutionStrategyComparison;
  multiplierAdvisory: {
    multiplier: number;
    isAdjusted: boolean;
    multiplierDriftBps: number;
    multiplierDriftPct: number;
    dexPriceUsd: number;
    underlyingEquivalentUsd: number;
    estimatedTokensBeforeSlippage: number;
    impliedUnderlyingShares: number;
    advisory: string;
  };
  summary: string;
  planDigest: string;
  disclaimer: string;
}
