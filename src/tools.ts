import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  analyzeStock,
  buildExecutionPlan,
  buildMultiplierRadar,
  compareStocks,
  MAX_EXECUTION_CLIP_USD,
  MAX_MAX_SLIPPAGE_BPS,
  MIN_EXECUTION_CLIP_USD,
  MIN_MAX_SLIPPAGE_BPS,
} from "./core/analytics.js";
import { fetchB20Catalog, resolveToken, validateStockQuery } from "./core/coinbase.js";
import { fetchTokenPools } from "./core/gecko.js";
import type { B20Token, StockInspectReport } from "./core/types.js";

export const SERVICE_VERSION = "0.2.0";

export const PRICES = {
  stock_inspect: "0.01",
  stock_compare: "0.02",
  multiplier_radar: "0.01",
  stock_execution_plan: "0.01",
} as const;

export type PaidTool = keyof typeof PRICES;

export const PAID_TOOL_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
} as const;

export const TOOL_DESCRIPTIONS: Record<PaidTool, string> = {
  stock_inspect:
    "Inspect a Base B20 tokenized stock by ticker or 0x contract address. Returns JSON with corporate-action multiplier adjusted price, Base DEX pool spread, 1k/10k/50k USD slippage curve, 0-100 risk score, and SHA-256 decisionDigest. Errors on unknown ticker or invalid address.",
  stock_compare:
    "Compare 2 to 5 distinct Base B20 tokenized stocks side by side across liquidity depth, cross-pool spread, multiplier drift, and composite risk. Returns JSON with ranked candidates, recommendedRoute, noSafePick guard, highestRiskWarning, and SHA-256 comparisonDigest. Errors if fewer than 2 distinct valid stocks are provided.",
  multiplier_radar:
    "Scan the Coinbase Base B20 catalog of roughly 100 tokenized stocks to detect corporate-action multiplier drift from reinvested dividends or stock splits. Returns JSON with summary counts, drift-ranked items, corporateActionClass, and topSupplyLeaders. Returns an empty items array when no token matches the filter.",
  stock_execution_plan:
    "Compute a read-only KKT optimal multi-pool Base DEX split and TWAP schedule for a B20 tokenized stock order. Returns JSON with executionRegime, pool allocations, Naive vs Split vs TWAP bps and USD savings, multiplierAdvisory, and SHA-256 planDigest. Errors on invalid query or out-of-range clip_usd or max_slippage_bps.",
};

export const isPaidTool = (n: unknown): n is PaidTool => typeof n === "string" && n in PRICES;

const text = (o: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(o, null, 2) }] });

function syntheticTokenForAddress(address: string): B20Token {
  return {
    contract_address: address,
    symbol: `B20_${address.slice(2, 6).toUpperCase()}`,
    name: `Base Token ${address.slice(0, 10)}...`,
    decimals: 8,
    icon_url: "",
    total_supply: 0,
    isin: "",
    multiplier: 1,
    description: "Unlisted Base EVM contract inspected directly via GeckoTerminal DEX pools.",
    first_mint_date: "",
    adgm_isin: "",
  };
}

async function inspectOne(
  rawQuery: string,
  demo: boolean,
  fetcher: typeof fetch,
  catalogCache?: Awaited<ReturnType<typeof fetchB20Catalog>>,
): Promise<StockInspectReport> {
  const cleanQuery = validateStockQuery(rawQuery);
  const catalog = catalogCache ?? (await fetchB20Catalog({ demo }, fetcher));
  let token = resolveToken(cleanQuery, catalog.tokens);

  if (!token) {
    if (/^0x[0-9a-fA-F]{40}$/.test(cleanQuery)) {
      token = syntheticTokenForAddress(cleanQuery);
    } else {
      throw new Error(`Base B20 token "${cleanQuery}" not found in catalog (try NVDAc, GOOGLc, MSTRc, AAPLc, or a 0x contract address)`);
    }
  }

  const poolsRes = await fetchTokenPools(token.contract_address, { demo }, fetcher);
  const effectiveSource =
    demo
      ? "fixture_demo"
      : catalog.dataSource === "live" && poolsRes.dataSource === "live"
        ? "live"
        : "fixture_fallback";

  return analyzeStock(token, poolsRes.pools, catalog.chain, effectiveSource);
}

export async function runPaidTool(
  tool: PaidTool,
  args: Record<string, unknown>,
  fetcher: typeof fetch = fetch,
): Promise<unknown> {
  const isSample = args.sample === true;
  const demo = isSample || args.demo === true;

  if (tool === "stock_inspect") {
    const rawQuery =
      typeof args.query === "string" && args.query.trim()
        ? args.query.trim()
        : isSample
          ? "GOOGLc"
          : "";
    if (!rawQuery) {
      throw new Error("query is required (e.g. NVDAc, GOOGLc, MSTRc, or a Base 0x B20 contract address)");
    }
    const clean = validateStockQuery(rawQuery);
    if (isSample) {
      const cat = await fetchB20Catalog({ demo: true }, fetcher);
      const matched = resolveToken(clean, cat.tokens);
      return inspectOne(matched ? matched.symbol : "GOOGLc", true, fetcher, cat);
    }
    return inspectOne(clean, demo, fetcher);
  }

  if (tool === "stock_compare") {
    const rawQueries = Array.isArray(args.queries)
      ? args.queries.filter((q): q is string => typeof q === "string" && q.trim().length > 0)
      : isSample
        ? ["NVDAc", "GOOGLc", "MSTRc", "THINc"]
        : [];

    if (rawQueries.length < 2 || rawQueries.length > 5) {
      throw new Error("queries must be an array of 2 to 5 Base B20 tickers or 0x contract addresses");
    }

    const validated = rawQueries.map((q) => validateStockQuery(q));
    const uniqueKeys = new Set(validated.map((q) => q.toLowerCase()));
    if (uniqueKeys.size < 2) {
      throw new Error("queries must contain at least 2 distinct Base B20 stocks");
    }

    const catalog = await fetchB20Catalog({ demo }, fetcher);
    const reports: StockInspectReport[] = [];
    for (const q of validated) {
      const target = isSample && !resolveToken(q, catalog.tokens) ? "GOOGLc" : q;
      reports.push(await inspectOne(target, demo, fetcher, catalog));
    }
    return compareStocks(reports);
  }

  if (tool === "stock_execution_plan") {
    const rawQuery =
      typeof args.query === "string" && args.query.trim()
        ? args.query.trim()
        : isSample
          ? "GOOGLc"
          : "";
    if (!rawQuery) {
      throw new Error("query is required (e.g. NVDAc, GOOGLc, MSTRc, or a Base 0x B20 contract address)");
    }
    const clean = validateStockQuery(rawQuery);

    let clipUsd: number | undefined;
    if (args.clip_usd !== undefined) {
      if (
        typeof args.clip_usd !== "number" ||
        !Number.isFinite(args.clip_usd) ||
        args.clip_usd < MIN_EXECUTION_CLIP_USD ||
        args.clip_usd > MAX_EXECUTION_CLIP_USD
      ) {
        throw new Error(
          `clip_usd must be a finite number between ${MIN_EXECUTION_CLIP_USD} and ${MAX_EXECUTION_CLIP_USD}`,
        );
      }
      clipUsd = args.clip_usd;
    }

    let maxSlippageBps: number | undefined;
    if (args.max_slippage_bps !== undefined) {
      if (
        typeof args.max_slippage_bps !== "number" ||
        !Number.isFinite(args.max_slippage_bps) ||
        args.max_slippage_bps < MIN_MAX_SLIPPAGE_BPS ||
        args.max_slippage_bps > MAX_MAX_SLIPPAGE_BPS
      ) {
        throw new Error(
          `max_slippage_bps must be a finite number between ${MIN_MAX_SLIPPAGE_BPS} and ${MAX_MAX_SLIPPAGE_BPS}`,
        );
      }
      maxSlippageBps = args.max_slippage_bps;
    }

    if (isSample) {
      const cat = await fetchB20Catalog({ demo: true }, fetcher);
      const matched = resolveToken(clean, cat.tokens);
      const targetToken = matched ?? resolveToken("GOOGLc", cat.tokens)!;
      const poolsRes = await fetchTokenPools(targetToken.contract_address, { demo: true }, fetcher);
      return buildExecutionPlan(targetToken, poolsRes.pools, cat.chain, "fixture_demo", {
        clipUsd,
        maxSlippageBps,
      });
    }

    const catalog = await fetchB20Catalog({ demo }, fetcher);
    let token = resolveToken(clean, catalog.tokens);
    if (!token) {
      if (/^0x[0-9a-fA-F]{40}$/.test(clean)) {
        token = syntheticTokenForAddress(clean);
      } else {
        throw new Error(
          `Base B20 token "${clean}" not found in catalog (try NVDAc, GOOGLc, MSTRc, AAPLc, or a 0x contract address)`,
        );
      }
    }
    const poolsRes = await fetchTokenPools(token.contract_address, { demo }, fetcher);
    const effectiveSource =
      demo
        ? "fixture_demo"
        : catalog.dataSource === "live" && poolsRes.dataSource === "live"
          ? "live"
          : "fixture_fallback";

    return buildExecutionPlan(token, poolsRes.pools, catalog.chain, effectiveSource, {
      clipUsd,
      maxSlippageBps,
    });
  }

  // multiplier_radar
  const catalog = await fetchB20Catalog({ demo }, fetcher);
  const onlyAdjusted = typeof args.only_adjusted === "boolean" ? args.only_adjusted : false;
  const minDriftBps = typeof args.min_drift_bps === "number" ? args.min_drift_bps : 0;
  const limit = typeof args.limit === "number" ? args.limit : 25;
  const search = typeof args.search === "string" ? args.search : "";

  return buildMultiplierRadar(catalog.tokens, catalog.chain, catalog.dataSource, {
    onlyAdjusted,
    minDriftBps,
    limit,
    search,
  });
}

export function buildServer(fetcher: typeof fetch = fetch): McpServer {
  const s = new McpServer({ name: "base-stock-sentinel-mcp", version: SERVICE_VERSION });
  const sample = z
    .boolean()
    .optional()
    .describe("Set true to return a free deterministic offline sample report with zero payment and zero outbound network calls.");
  const demo = z
    .boolean()
    .optional()
    .describe("Set true to evaluate against the built-in 5-stock Base B20 deterministic fixture dataset.");

  s.registerTool(
    "stock_inspect",
    {
      title: "Base B20 Stock Due-Diligence Inspector",
      description: `${TOOL_DESCRIPTIONS.stock_inspect} Priced at $${PRICES.stock_inspect} Base USDC via x402 v2, or free when sample is true.`,
      inputSchema: {
        query: z
          .string()
          .min(1)
          .max(64)
          .optional()
          .describe("Base B20 tokenized stock ticker such as NVDAc, GOOGLc, or MSTRc, or a 42-character 0x Base contract address. Required unless sample is true."),
        demo,
        sample,
      },
      annotations: PAID_TOOL_ANNOTATIONS,
    },
    async (args) => text(await runPaidTool("stock_inspect", args, fetcher)),
  );

  s.registerTool(
    "stock_compare",
    {
      title: "Base B20 Side-by-Side Stock Comparison",
      description: `${TOOL_DESCRIPTIONS.stock_compare} Priced at $${PRICES.stock_compare} Base USDC via x402 v2, or free when sample is true.`,
      inputSchema: {
        queries: z
          .array(z.string().min(1).max(64))
          .min(2)
          .max(5)
          .optional()
          .describe("Array of 2 to 5 distinct Base B20 tickers or 0x contract addresses to compare. Required unless sample is true."),
        demo,
        sample,
      },
      annotations: PAID_TOOL_ANNOTATIONS,
    },
    async (args) => text(await runPaidTool("stock_compare", args, fetcher)),
  );

  s.registerTool(
    "multiplier_radar",
    {
      title: "Base B20 Corporate-Action Multiplier Drift Radar",
      description: `${TOOL_DESCRIPTIONS.multiplier_radar} Priced at $${PRICES.multiplier_radar} Base USDC via x402 v2, or free when sample is true.`,
      inputSchema: {
        only_adjusted: z
          .boolean()
          .optional()
          .describe("Set true to return only Base B20 tokens whose corporate-action multiplier differs from 1."),
        min_drift_bps: z
          .number()
          .min(0)
          .max(1_000_000)
          .optional()
          .describe("Minimum corporate-action multiplier drift threshold in basis points from 0 to 1000000. Defaults to 0."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(100)
          .optional()
          .describe("Maximum number of catalog items to return from 1 to 100. Defaults to 25."),
        search: z
          .string()
          .max(64)
          .optional()
          .describe("Case-insensitive substring filter matching ticker symbol, issuer name, or ISIN."),
        demo,
        sample,
      },
      annotations: PAID_TOOL_ANNOTATIONS,
    },
    async (args) => text(await runPaidTool("multiplier_radar", args, fetcher)),
  );

  s.registerTool(
    "stock_execution_plan",
    {
      title: "Base B20 Optimal Execution Split & TWAP Planner",
      description: `${TOOL_DESCRIPTIONS.stock_execution_plan} Priced at $${PRICES.stock_execution_plan} Base USDC via x402 v2, or free when sample is true.`,
      inputSchema: {
        query: z
          .string()
          .min(1)
          .max(64)
          .optional()
          .describe("Base B20 tokenized stock ticker such as NVDAc, GOOGLc, or MSTRc, or a 42-character 0x Base contract address. Required unless sample is true."),
        clip_usd: z
          .number()
          .min(MIN_EXECUTION_CLIP_USD)
          .max(MAX_EXECUTION_CLIP_USD)
          .optional()
          .describe("Target USD notional order size to split across routable Base DEX pools from 100 to 500000. Defaults to 25000."),
        max_slippage_bps: z
          .number()
          .min(MIN_MAX_SLIPPAGE_BPS)
          .max(MAX_MAX_SLIPPAGE_BPS)
          .optional()
          .describe("Maximum tolerated per-tranche slippage budget in basis points from 10 to 1000, where 150 equals 1.50 percent. Defaults to 150."),
        demo,
        sample,
      },
      annotations: PAID_TOOL_ANNOTATIONS,
    },
    async (args) => text(await runPaidTool("stock_execution_plan", args, fetcher)),
  );

  s.registerTool(
    "sample_tools",
    {
      title: "List Paid Tools & Free Sample Previews",
      description:
        "List all Base Stock Sentinel MCP tools with Base USDC prices and free sample request payloads. Free read-only discovery tool that returns service version, tool pricing, and x402 v2 payment instructions without network calls.",
      inputSchema: {},
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async () =>
      text({
        service: "base-stock-sentinel-mcp",
        version: SERVICE_VERSION,
        tools: Object.entries(PRICES).map(([name, usd]) => ({
          name,
          price_usdc: usd,
          free_preview: { name, arguments: { sample: true } },
        })),
        payment: "x402 v2, USDC on Base (eip155:8453); unpaid calls receive HTTP 402 with PAYMENT-REQUIRED header",
      }),
  );

  return s;
}
