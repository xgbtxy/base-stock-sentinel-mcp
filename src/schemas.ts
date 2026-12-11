import type { PaidTool } from "./tools.js";

export interface ToolSchemaPair {
  req: Record<string, unknown>;
  res: Record<string, unknown>;
}

export interface ToolBazaarExample {
  input: Record<string, unknown>;
  output: Record<string, unknown>;
}

export const API_SCHEMAS: Record<PaidTool, ToolSchemaPair> = {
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

export const TOOL_BAZAAR_EXAMPLES: Record<PaidTool, ToolBazaarExample> = {
  stock_inspect: {
    input: { query: "NVDAc", demo: true },
    output: {
      token: { symbol: "NVDAc" },
      pricing: { dexPriceUsd: 128.5, multiplier: 1.0005 },
      liquidity: { totalLiquidityUsd: 2630000 },
      slippage: { maxSafeTradeUsd: 39000 },
      risk: { score: 8, level: "LOW" },
      routing: { bestDex: "aero-slipstream-base" },
      decisionDigest: "a1b2c3d4",
    },
  },
  stock_compare: {
    input: { queries: ["NVDAc", "GOOGLc"], demo: true },
    output: {
      count: 2,
      ranked: [{ rank: 1, symbol: "NVDAc", riskLevel: "LOW" }],
      recommendedRoute: { symbol: "NVDAc" },
      noSafePick: false,
      highestRiskWarning: { symbol: "GOOGLc", riskLevel: "MEDIUM" },
      comparisonDigest: "b2c3d4e5",
    },
  },
  multiplier_radar: {
    input: { only_adjusted: true, limit: 10, demo: true },
    output: {
      summary: { totalCatalogTokens: 5, adjustedCount: 3, maxDriftBps: 1000 },
      items: [{ symbol: "GOOGLc", multiplier: 1.001, multiplierDriftBps: 10 }],
      topSupplyLeaders: [{ symbol: "NVDAc", totalSupply: 80000 }],
    },
  },
  stock_execution_plan: {
    input: { query: "GOOGLc", clip_usd: 25000, max_slippage_bps: 150, demo: true },
    output: {
      executable: true,
      executionRegime: "TWAP_REQUIRED",
      token: { symbol: "GOOGLc" },
      orderParams: { clipUsd: 25000, maxSlippageBps: 150 },
      liquidityFilter: { eligiblePoolCount: 2 },
      allocations: [{ dex: "aero-slipstream-base", weightPct: 72.1 }],
      strategies: { twapPlan: { trancheCount: 3 } },
      multiplierAdvisory: { driftBps: 10 },
      summary: "TWAP 3 tranches across 2 Base DEX pools",
      planDigest: "c3d4e5f6",
    },
  },
};
