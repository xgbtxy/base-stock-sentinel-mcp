import { fetchJsonWithRetry } from "./httpRetry.js";
import type { DexPool } from "./types.js";

export const DEXSCREENER_TOKENS_PREFIX = "https://api.dexscreener.com/latest/dex/tokens/";
export const DEXSCREENER_SEARCH_PREFIX = "https://api.dexscreener.com/latest/dex/search?q=";

const FETCH_TIMEOUT_MS = 8_000;
const MAX_FETCH_TIMEOUT_MS = 30_000;
const MAX_RETRIES = 1;
const RETRY_DELAY_MS = 100;

function num(v: unknown, fallback = 0): number {
  if (typeof v === "number") return Number.isFinite(v) ? v : fallback;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  }
  return fallback;
}

function normalizeDexId(rawDex: unknown, rawLabels: unknown): string {
  const id = typeof rawDex === "string" ? rawDex.trim().toLowerCase() : "";
  const labels = Array.isArray(rawLabels)
    ? rawLabels.filter((l): l is string => typeof l === "string").map((l) => l.trim().toLowerCase())
    : [];

  if (!id) return "base-dex";
  if (id === "aero") return "aero-slipstream-base";
  if (id === "aerodrome") {
    if (labels.includes("v3") || labels.includes("slipstream")) return "aero-slipstream-base";
    return "aerodrome-base";
  }
  if (id === "uniswap") {
    if (labels.includes("v4")) return "uniswap-v4-base";
    if (labels.includes("v3")) return "uniswap-v3-base";
    if (labels.includes("v2")) return "uniswap-v2-base";
    return "uniswap-base";
  }
  return id.endsWith("-base") ? id : `${id}-base`;
}

/**
 * Parses a single DexScreener pair strictly for Base (`chainId === "base"`)
 * matching the exact B20 token contract address on either the base or quote side.
 */
export function parseDexScreenerPair(
  pair: Record<string, unknown>,
  tokenAddrLower: string,
): DexPool | null {
  const chainId = typeof pair.chainId === "string" ? pair.chainId.trim().toLowerCase() : "";
  if (chainId !== "base") return null;

  const baseToken = pair.baseToken as Record<string, unknown> | undefined;
  const quoteToken = pair.quoteToken as Record<string, unknown> | undefined;
  const baseAddr = typeof baseToken?.address === "string" ? baseToken.address.trim().toLowerCase() : "";
  const quoteAddr = typeof quoteToken?.address === "string" ? quoteToken.address.trim().toLowerCase() : "";

  const isBase = baseAddr === tokenAddrLower;
  const isQuote = quoteAddr === tokenAddrLower;
  if (!isBase && !isQuote) return null;

  const address = typeof pair.pairAddress === "string" ? pair.pairAddress.trim() : "";
  if (!address) return null;

  const baseSym = typeof baseToken?.symbol === "string" && baseToken.symbol.trim() ? baseToken.symbol.trim() : "BASE";
  const quoteSym = typeof quoteToken?.symbol === "string" && quoteToken.symbol.trim() ? quoteToken.symbol.trim() : "QUOTE";
  const labels = Array.isArray(pair.labels)
    ? pair.labels.filter((l): l is string => typeof l === "string" && l.trim().length > 0).map((l) => l.trim())
    : [];
  const labelSuffix = labels.length > 0 ? ` ${labels.join("/")}` : "";
  const name = `${baseSym} / ${quoteSym}${labelSuffix}`;

  const basePriceUsd = num(pair.priceUsd, 0);
  const priceNative = num(pair.priceNative, 0);
  const tokenPriceUsd = isBase
    ? basePriceUsd
    : basePriceUsd > 0 && priceNative > 0
      ? basePriceUsd / priceNative
      : 0;

  const liquidityObj = (pair.liquidity as Record<string, unknown> | undefined) ?? {};
  const volumeObj = (pair.volume as Record<string, unknown> | undefined) ?? {};
  const priceChangeObj = (pair.priceChange as Record<string, unknown> | undefined) ?? {};
  const txnsObj = (pair.txns as Record<string, unknown> | undefined) ?? {};
  const tx24 = (txnsObj.h24 as Record<string, unknown> | undefined) ?? {};

  const rawBuys = Math.max(0, Math.trunc(num(tx24.buys, 0)));
  const rawSells = Math.max(0, Math.trunc(num(tx24.sells, 0)));

  const createdMs = num(pair.pairCreatedAt, 0);
  const poolCreatedAt = createdMs > 0 ? new Date(createdMs).toISOString() : "";

  return {
    address,
    name,
    dex: normalizeDexId(pair.dexId, pair.labels),
    tokenPriceUsd: Math.max(0, tokenPriceUsd),
    reserveUsd: Math.max(0, num(liquidityObj.usd, 0)),
    volume24hUsd: Math.max(0, num(volumeObj.h24, 0)),
    fdvUsd: isBase ? Math.max(0, num(pair.fdv, 0)) : 0,
    priceChange24hPct: isBase ? num(priceChangeObj.h24, 0) : 0,
    buys24h: isBase ? rawBuys : rawSells,
    sells24h: isBase ? rawSells : rawBuys,
    uniqueTraders24h: 0,
    poolCreatedAt,
  };
}

function dedupeAndSortPools(pools: DexPool[]): DexPool[] {
  const byAddr = new Map<string, DexPool>();
  for (const pool of pools) {
    const key = pool.address.toLowerCase();
    const prev = byAddr.get(key);
    if (!prev || pool.reserveUsd > prev.reserveUsd) {
      byAddr.set(key, pool);
    }
  }
  return Array.from(byAddr.values()).sort((a, b) => b.reserveUsd - a.reserveUsd);
}

async function fetchDexScreenerUrl(
  url: string,
  tokenAddrLower: string,
  fetcher: typeof fetch,
  timeoutMs = FETCH_TIMEOUT_MS,
  deadlineMs?: number,
): Promise<{ ok: boolean; pools: DexPool[] }> {
  const res = await fetchJsonWithRetry<{ pairs?: unknown; schemaVersion?: unknown }>(url, {
    fetcher,
    timeoutMs,
    maxRetries: MAX_RETRIES,
    retryDelayMs: RETRY_DELAY_MS,
    label: "DexScreener",
    deadlineMs,
  });
  if (!res.ok) {
    return { ok: false, pools: [] };
  }
  const json = res.data;
  const hasValidPairsField =
    Boolean(json) &&
    typeof json === "object" &&
    (Array.isArray(json.pairs) || (json.pairs === null && typeof json.schemaVersion === "string"));
  if (!hasValidPairsField) {
    return { ok: false, pools: [] };
  }
  const rawPairs = Array.isArray(json.pairs) ? (json.pairs as Record<string, unknown>[]) : [];
  const parsed = rawPairs
    .map((item) => (item && typeof item === "object" ? parseDexScreenerPair(item, tokenAddrLower) : null))
    .filter((p): p is DexPool => p !== null);
  return { ok: true, pools: dedupeAndSortPools(parsed) };
}

export interface DexScreenerPoolsResult {
  ok: boolean;
  pools: DexPool[];
}

/**
 * Fetches live Base DEX pools from DexScreener (zero API key).
 * Primary: `/latest/dex/tokens/{address}`.
 * Fallback: `/latest/dex/search?q={symbol}` when symbol is supplied and primary returned 0 pools.
 * Both endpoints strictly enforce `chainId === "base"` and exact B20 contract address matching.
 */
export async function fetchDexScreenerBasePools(
  contractAddress: string,
  options: { symbol?: string; timeoutMs?: number; deadlineMs?: number } = {},
  fetcher: typeof fetch = fetch,
): Promise<DexScreenerPoolsResult> {
  const trimmed = contractAddress.trim();
  if (!/^0x[0-9a-fA-F]{40}$/.test(trimmed)) {
    throw new Error("contractAddress must be a valid 42-character Base 0x EVM address");
  }
  const addrLower = trimmed.toLowerCase();
  const timeoutMs =
    typeof options.timeoutMs === "number" && Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
      ? Math.min(MAX_FETCH_TIMEOUT_MS, options.timeoutMs)
      : FETCH_TIMEOUT_MS;
  const deadlineMs =
    typeof options.deadlineMs === "number" && Number.isFinite(options.deadlineMs)
      ? options.deadlineMs
      : Date.now() + Math.min(MAX_FETCH_TIMEOUT_MS, timeoutMs * 4 + 1_000);

  const primary = await fetchDexScreenerUrl(
    `${DEXSCREENER_TOKENS_PREFIX}${addrLower}`,
    addrLower,
    fetcher,
    timeoutMs,
    deadlineMs,
  );
  if (primary.pools.length > 0) {
    return primary;
  }

  const rawSymbol = typeof options.symbol === "string" ? options.symbol.trim() : "";
  if (rawSymbol && /^[A-Za-z][A-Za-z0-9._-]{0,15}$/.test(rawSymbol)) {
    const search = await fetchDexScreenerUrl(
      `${DEXSCREENER_SEARCH_PREFIX}${encodeURIComponent(rawSymbol)}`,
      addrLower,
      fetcher,
      timeoutMs,
      deadlineMs,
    );
    if (search.pools.length > 0) {
      return search;
    }
    return { ok: primary.ok || search.ok, pools: [] };
  }

  return primary;
}
