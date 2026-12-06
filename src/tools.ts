import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { analyzeStock, buildMultiplierRadar, compareStocks } from "./core/analytics.js";
import { fetchB20Catalog, resolveToken, validateStockQuery } from "./core/coinbase.js";
import { fetchTokenPools } from "./core/gecko.js";
import type { B20Token, StockInspectReport } from "./core/types.js";

export const SERVICE_VERSION = "0.1.0";

export const PRICES = {
  stock_inspect: "0.01",
  stock_compare: "0.02",
  multiplier_radar: "0.01",
} as const;

export type PaidTool = keyof typeof PRICES;

export const TOOL_DESCRIPTIONS: Record<PaidTool, string> = {
  stock_inspect:
    "Deep due diligence on a Base B20 tokenized stock: corporate-action multiplier adjusted price, Base DEX pool spread, 3-tier ($1k/$10k/$50k) slippage curve, 0-100 risk score & SHA-256 digest.",
  stock_compare:
    "Compare 2-5 Base B20 tokenized stocks side-by-side by liquidity depth, cross-pool spread, multiplier drift, and composite risk to rank executable routes.",
  multiplier_radar:
    "Scan the Coinbase Base B20 catalog (~100 tokenized stocks) to surface multiplier != 1 corporate-action drift (reinvested dividends, stock splits) and supply leaders.",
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
  const sample = z.boolean().optional().describe("true = free deterministic offline sample output (no payment, zero outbound fetch)");
  const demo = z.boolean().optional().describe("true = run against built-in 5-stock Base B20 fixture dataset");

  s.registerTool(
    "stock_inspect",
    {
      description: `Paid $${PRICES.stock_inspect} USDC. ${TOOL_DESCRIPTIONS.stock_inspect}`,
      inputSchema: {
        query: z.string().max(64).optional().describe("Base B20 ticker (e.g. NVDAc, GOOGLc, MSTRc) or 0x contract address"),
        demo,
        sample,
      },
    },
    async (args) => text(await runPaidTool("stock_inspect", args, fetcher)),
  );

  s.registerTool(
    "stock_compare",
    {
      description: `Paid $${PRICES.stock_compare} USDC. ${TOOL_DESCRIPTIONS.stock_compare}`,
      inputSchema: {
        queries: z
          .array(z.string().max(64))
          .min(2)
          .max(5)
          .optional()
          .describe("2 to 5 Base B20 tickers or 0x contract addresses to compare"),
        demo,
        sample,
      },
    },
    async (args) => text(await runPaidTool("stock_compare", args, fetcher)),
  );

  s.registerTool(
    "multiplier_radar",
    {
      description: `Paid $${PRICES.multiplier_radar} USDC. ${TOOL_DESCRIPTIONS.multiplier_radar}`,
      inputSchema: {
        only_adjusted: z.boolean().optional().describe("If true, return only B20 tokens where multiplier != 1"),
        min_drift_bps: z.number().min(0).max(1_000_000).optional().describe("Minimum corporate-action multiplier drift in basis points"),
        limit: z.number().int().min(1).max(100).optional().describe("Max tokens to return (default 25)"),
        search: z.string().max(64).optional().describe("Case-insensitive ticker, name, or ISIN filter"),
        demo,
        sample,
      },
    },
    async (args) => text(await runPaidTool("multiplier_radar", args, fetcher)),
  );

  s.registerTool(
    "sample_tools",
    {
      description: "Free. Lists Base Stock Sentinel paid MCP tools, Base-USDC prices, and zero-cost sample payloads.",
      inputSchema: {},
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
