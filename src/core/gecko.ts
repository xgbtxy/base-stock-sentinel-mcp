import { fetchDexScreenerBasePools } from "./dexscreener.js";
import { getFixturePools } from "./fixtures.js";
import type { DataSourceMode, DexPool } from "./types.js";

const GECKO_BASE_POOLS_PREFIX = "https://api.geckoterminal.com/api/v2/networks/base/tokens/";
const POOL_CACHE_TTL_MS = 60 * 1000;
const POOL_EDGE_CACHE_PREFIX = "https://cache.base-stock-sentinel.internal/pools/v2/base/";
const FETCH_TIMEOUT_MS = 8_000;
const USER_AGENT = "base-stock-sentinel-mcp/0.3.0 (+https://github.com/xgbtxy/base-stock-sentinel-mcp)";

export type PoolProvider = "geckoterminal" | "dexscreener" | "fixture";

interface PoolCacheEntry {
  fetchedAt: number;
  pools: DexPool[];
  provider: PoolProvider;
}

interface CfEdgeCache {
  match(request: Request | string): Promise<Response | undefined>;
  put(request: Request | string, response: Response): Promise<void>;
}

function getEdgeCache(): CfEdgeCache | null {
  try {
    const g = globalThis as unknown as { caches?: { default?: CfEdgeCache } };
    const def = g.caches?.default;
    if (def && typeof def.match === "function" && typeof def.put === "function") {
      return def;
    }
  } catch {
    // Non-Workers runtime
  }
  return null;
}

function isValidCachedPoolItem(item: unknown): item is DexPool {
  if (!item || typeof item !== "object") return false;
  const p = item as Record<string, unknown>;
  return (
    typeof p.address === "string" &&
    p.address.length > 0 &&
    typeof p.name === "string" &&
    p.name.length > 0 &&
    typeof p.dex === "string" &&
    p.dex.length > 0 &&
    typeof p.tokenPriceUsd === "number" &&
    Number.isFinite(p.tokenPriceUsd) &&
    p.tokenPriceUsd >= 0 &&
    typeof p.reserveUsd === "number" &&
    Number.isFinite(p.reserveUsd) &&
    p.reserveUsd >= 0 &&
    typeof p.volume24hUsd === "number" &&
    Number.isFinite(p.volume24hUsd) &&
    p.volume24hUsd >= 0
  );
}

async function readEdgePoolCache(addrLower: string): Promise<PoolCacheEntry | null> {
  const edge = getEdgeCache();
  if (!edge) return null;
  try {
    const hit = await edge.match(`${POOL_EDGE_CACHE_PREFIX}${addrLower}`);
    if (!hit) return null;
    const parsed = (await hit.json()) as Partial<PoolCacheEntry>;
    if (
      typeof parsed?.fetchedAt === "number" &&
      Date.now() - parsed.fetchedAt < POOL_CACHE_TTL_MS &&
      Array.isArray(parsed.pools) &&
      parsed.pools.length > 0 &&
      parsed.pools.every(isValidCachedPoolItem) &&
      (parsed.provider === "geckoterminal" || parsed.provider === "dexscreener")
    ) {
      return {
        fetchedAt: parsed.fetchedAt,
        pools: parsed.pools,
        provider: parsed.provider,
      };
    }
  } catch {
    // Ignore edge cache read errors
  }
  return null;
}

async function writeEdgePoolCache(addrLower: string, entry: PoolCacheEntry): Promise<void> {
  const edge = getEdgeCache();
  if (!edge) return;
  try {
    const ttlSec = Math.max(15, Math.floor(POOL_CACHE_TTL_MS / 1000));
    await edge.put(
      `${POOL_EDGE_CACHE_PREFIX}${addrLower}`,
      new Response(JSON.stringify(entry), {
        headers: {
          "content-type": "application/json",
          "cache-control": `public, max-age=${ttlSec}`,
        },
      }),
    );
  } catch {
    // Ignore edge cache write errors
  }
}

const poolCache = new Map<string, PoolCacheEntry>();

export function clearGeckoCache(): void {
  poolCache.clear();
}

function num(v: unknown, fallback = 0): number {
  if (typeof v === "number") return Number.isFinite(v) ? v : fallback;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  }
  return fallback;
}

export function isEvmAddress(address: string): boolean {
  return /^0x[0-9a-fA-F]{40}$/.test(address);
}

function parseGeckoPool(item: Record<string, unknown>, tokenAddrLower: string): DexPool | null {
  const attrs = item.attributes as Record<string, unknown> | undefined;
  if (!attrs || typeof attrs !== "object") return null;

  const address = typeof attrs.address === "string" ? attrs.address.trim() : "";
  const name = typeof attrs.name === "string" ? attrs.name.trim() : "";
  if (!address || !name) return null;

  const rels = (item.relationships as Record<string, unknown> | undefined) ?? {};
  const dexData = (rels.dex as { data?: { id?: unknown } } | undefined)?.data;
  const dex = typeof dexData?.id === "string" && dexData.id ? dexData.id : "base-dex";

  const baseTokenId = String(
    (rels.base_token as { data?: { id?: unknown } } | undefined)?.data?.id ?? "",
  ).toLowerCase();
  const isBaseToken = !baseTokenId || baseTokenId === `base_${tokenAddrLower}`;

  // Pick the queried B20 token's USD price whether it sits on the base or quote side of the pool.
  const tokenPriceUsd = isBaseToken
    ? num(attrs.base_token_price_usd, num(attrs.token_price_usd, 0))
    : num(attrs.quote_token_price_usd, num(attrs.token_price_usd, 0));

  const volumeObj = (attrs.volume_usd as Record<string, unknown> | undefined) ?? {};
  const priceChangeObj = (attrs.price_change_percentage as Record<string, unknown> | undefined) ?? {};
  const txObj = (attrs.transactions as Record<string, unknown> | undefined) ?? {};
  const tx24 = (txObj.h24 as Record<string, unknown> | undefined) ?? {};

  return {
    address,
    name,
    dex,
    tokenPriceUsd: Math.max(0, tokenPriceUsd),
    reserveUsd: Math.max(0, num(attrs.reserve_in_usd, 0)),
    volume24hUsd: Math.max(0, num(volumeObj.h24, 0)),
    fdvUsd: Math.max(0, num(attrs.fdv_usd, 0)),
    priceChange24hPct: num(priceChangeObj.h24, 0),
    buys24h: Math.max(0, Math.trunc(num(tx24.buys, 0))),
    sells24h: Math.max(0, Math.trunc(num(tx24.sells, 0))),
    uniqueTraders24h: Math.max(0, Math.trunc(num(tx24.unique_traders, 0))),
    poolCreatedAt: typeof attrs.pool_created_at === "string" ? attrs.pool_created_at : "",
  };
}

export interface TokenPoolsResult {
  pools: DexPool[];
  dataSource: DataSourceMode;
  provider?: PoolProvider;
}

export async function fetchTokenPools(
  contractAddress: string,
  options: { demo?: boolean; bypassCache?: boolean; symbol?: string } = {},
  fetcher: typeof fetch = fetch,
): Promise<TokenPoolsResult> {
  const trimmed = contractAddress.trim();
  if (!isEvmAddress(trimmed)) {
    throw new Error("contractAddress must be a valid 42-character Base 0x EVM address");
  }
  const addrLower = trimmed.toLowerCase();

  if (options.demo) {
    return {
      pools: getFixturePools(addrLower).sort((a, b) => b.reserveUsd - a.reserveUsd),
      dataSource: "fixture_demo",
      provider: "fixture",
    };
  }

  const now = Date.now();
  const useEdgeCache = !options.bypassCache && fetcher === fetch;
  const cached = poolCache.get(addrLower);
  if (!options.bypassCache && cached && now - cached.fetchedAt < POOL_CACHE_TTL_MS) {
    return {
      pools: cached.pools.map((p) => ({ ...p })),
      dataSource: "live",
      provider: cached.provider,
    };
  }

  if (useEdgeCache) {
    const edgeHit = await readEdgePoolCache(addrLower);
    if (edgeHit) {
      poolCache.set(addrLower, edgeHit);
      return {
        pools: edgeHit.pools.map((p) => ({ ...p })),
        dataSource: "live",
        provider: edgeHit.provider,
      };
    }
  }

  const url = `${GECKO_BASE_POOLS_PREFIX}${addrLower}/pools`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  let geckoOk = false;
  let geckoPools: DexPool[] = [];

  try {
    const res = await fetcher(url, {
      method: "GET",
      headers: { accept: "application/json", "user-agent": USER_AGENT },
      signal: controller.signal,
    });
    if (res.ok) {
      const json = (await res.json()) as { data?: unknown };
      const rawItems = Array.isArray(json?.data) ? (json.data as Record<string, unknown>[]) : [];
      geckoPools = rawItems
        .map((item) => (item && typeof item === "object" ? parseGeckoPool(item, addrLower) : null))
        .filter((p): p is DexPool => p !== null)
        .sort((a, b) => b.reserveUsd - a.reserveUsd);
      geckoOk = true;
    }
  } catch {
    geckoOk = false;
  } finally {
    clearTimeout(timer);
  }

  if (geckoOk && geckoPools.length > 0) {
    const entry: PoolCacheEntry = { fetchedAt: now, pools: geckoPools, provider: "geckoterminal" };
    poolCache.set(addrLower, entry);
    if (useEdgeCache) await writeEdgePoolCache(addrLower, entry);
    return {
      pools: geckoPools.map((p) => ({ ...p })),
      dataSource: "live",
      provider: "geckoterminal",
    };
  }

  // Automatic fallback to DexScreener Base API when GeckoTerminal rate-limits (429), errors, or returns empty pools
  const ds = await fetchDexScreenerBasePools(addrLower, { symbol: options.symbol }, fetcher);
  if (ds.ok && ds.pools.length > 0) {
    const entry: PoolCacheEntry = { fetchedAt: now, pools: ds.pools, provider: "dexscreener" };
    poolCache.set(addrLower, entry);
    if (useEdgeCache) await writeEdgePoolCache(addrLower, entry);
    return {
      pools: ds.pools.map((p) => ({ ...p })),
      dataSource: "live",
      provider: "dexscreener",
    };
  }

  if (geckoOk || ds.ok) {
    const provider: PoolProvider = ds.ok ? "dexscreener" : "geckoterminal";
    poolCache.set(addrLower, { fetchedAt: now, pools: [], provider });
    return {
      pools: [],
      dataSource: "live",
      provider,
    };
  }

  const fallback = getFixturePools(addrLower).sort((a, b) => b.reserveUsd - a.reserveUsd);
  return {
    pools: fallback,
    dataSource: "fixture_fallback",
    provider: "fixture",
  };
}
