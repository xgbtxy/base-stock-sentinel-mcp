import { fetchDexScreenerBasePools } from "./dexscreener.js";
import { getFixturePools } from "./fixtures.js";
import { fetchJsonWithRetry, setBoundedCache } from "./httpRetry.js";
import type { DataSourceMode, DexPool } from "./types.js";

const GECKO_BASE_POOLS_PREFIX = "https://api.geckoterminal.com/api/v2/networks/base/tokens/";
const POOL_CACHE_TTL_MS = 60 * 1000;
const STALE_POOL_CACHE_TTL_MS = 15 * 60 * 1000;
const MAX_CACHE_ENTRIES = 256;
const POOL_EDGE_CACHE_PREFIX = "https://cache.base-stock-sentinel.internal/pools/v3/base/";
const FETCH_TIMEOUT_MS = 8_000;
const MAX_FETCH_TIMEOUT_MS = 30_000;
const EDGE_CACHE_WRITE_WAIT_MS = 250;
const MAX_GECKO_RETRIES = 1;
const GECKO_RETRY_DELAY_MS = 100;

export type PoolProvider = "geckoterminal" | "dexscreener" | "fixture";

interface PoolCacheEntry {
  fetchedAt: number;
  network: "base";
  tokenAddress: string;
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
    /^0x[0-9a-fA-F]{40,64}$/.test(p.address) &&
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
    p.volume24hUsd >= 0 &&
    typeof p.fdvUsd === "number" &&
    Number.isFinite(p.fdvUsd) &&
    p.fdvUsd >= 0 &&
    typeof p.priceChange24hPct === "number" &&
    Number.isFinite(p.priceChange24hPct) &&
    typeof p.buys24h === "number" &&
    Number.isFinite(p.buys24h) &&
    p.buys24h >= 0 &&
    typeof p.sells24h === "number" &&
    Number.isFinite(p.sells24h) &&
    p.sells24h >= 0 &&
    typeof p.uniqueTraders24h === "number" &&
    Number.isFinite(p.uniqueTraders24h) &&
    p.uniqueTraders24h >= 0 &&
    typeof p.poolCreatedAt === "string"
  );
}

interface EdgePoolCacheHit {
  entry: PoolCacheEntry;
  fresh: boolean;
}

async function readEdgePoolCache(addrLower: string): Promise<EdgePoolCacheHit | null> {
  const edge = getEdgeCache();
  if (!edge) return null;
  try {
    const hit = await edge.match(`${POOL_EDGE_CACHE_PREFIX}${addrLower}`);
    if (!hit) return null;
    const parsed = (await hit.json()) as Partial<PoolCacheEntry>;
    const age = typeof parsed?.fetchedAt === "number" ? Date.now() - parsed.fetchedAt : Number.POSITIVE_INFINITY;
    if (
      age >= 0 &&
      age < STALE_POOL_CACHE_TTL_MS &&
      parsed.network === "base" &&
      typeof parsed.tokenAddress === "string" &&
      parsed.tokenAddress.toLowerCase() === addrLower &&
      Array.isArray(parsed.pools) &&
      parsed.pools.length > 0 &&
      parsed.pools.every(isValidCachedPoolItem) &&
      (parsed.provider === "geckoterminal" || parsed.provider === "dexscreener")
    ) {
      return {
        entry: {
          fetchedAt: parsed.fetchedAt!,
          network: "base",
          tokenAddress: addrLower,
          pools: parsed.pools,
          provider: parsed.provider,
        },
        fresh: age < POOL_CACHE_TTL_MS,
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
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const ttlSec = Math.max(60, Math.floor(STALE_POOL_CACHE_TTL_MS / 1000));
    const putPromise = Promise.resolve(
      edge.put(
        `${POOL_EDGE_CACHE_PREFIX}${addrLower}`,
        new Response(JSON.stringify(entry), {
          headers: {
            "content-type": "application/json",
            "cache-control": `public, max-age=${ttlSec}`,
          },
        }),
      ),
    );
    void putPromise.catch(() => {});
    await Promise.race([
      putPromise,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, EDGE_CACHE_WRITE_WAIT_MS);
      }),
    ]);
  } catch {
    // Ignore edge cache write errors
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

const poolCache = new Map<string, PoolCacheEntry>();
const stalePoolCache = new Map<string, PoolCacheEntry>();

export function clearGeckoCache(): void {
  poolCache.clear();
  stalePoolCache.clear();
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
  options: { demo?: boolean; bypassCache?: boolean; symbol?: string; timeoutMs?: number } = {},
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
  const memStale = stalePoolCache.get(addrLower);
  const memAge = memStale ? now - memStale.fetchedAt : -1;
  const hasFreshStale = Boolean(memStale && memStale.pools.length > 0 && memAge >= 0 && memAge < STALE_POOL_CACHE_TTL_MS);
  if (memStale && !hasFreshStale) {
    stalePoolCache.delete(addrLower);
  }
  const freshAge = cached ? now - cached.fetchedAt : -1;
  if (
    !options.bypassCache &&
    cached &&
    freshAge >= 0 &&
    freshAge < POOL_CACHE_TTL_MS &&
    (cached.pools.length > 0 || !hasFreshStale)
  ) {
    setBoundedCache(poolCache, addrLower, cached, MAX_CACHE_ENTRIES);
    return {
      pools: cached.pools.map((p) => ({ ...p })),
      dataSource: "live",
      provider: cached.provider,
    };
  }

  let staleCandidate: PoolCacheEntry | null = hasFreshStale ? memStale! : null;

  if (useEdgeCache) {
    const edgeHit = await readEdgePoolCache(addrLower);
    if (edgeHit) {
      if (edgeHit.fresh) {
        setBoundedCache(poolCache, addrLower, edgeHit.entry, MAX_CACHE_ENTRIES);
        setBoundedCache(stalePoolCache, addrLower, edgeHit.entry, MAX_CACHE_ENTRIES);
        return {
          pools: edgeHit.entry.pools.map((p) => ({ ...p })),
          dataSource: "live",
          provider: edgeHit.entry.provider,
        };
      }
      if (!staleCandidate || edgeHit.entry.fetchedAt > staleCandidate.fetchedAt) {
        staleCandidate = edgeHit.entry;
        setBoundedCache(stalePoolCache, addrLower, edgeHit.entry, MAX_CACHE_ENTRIES);
      }
    }
  }

  const timeoutMs =
    typeof options.timeoutMs === "number" && Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
      ? Math.min(MAX_FETCH_TIMEOUT_MS, options.timeoutMs)
      : FETCH_TIMEOUT_MS;
  const deadlineMs = Date.now() + Math.min(MAX_FETCH_TIMEOUT_MS, timeoutMs * 8 + 1_000);
  const url = `${GECKO_BASE_POOLS_PREFIX}${addrLower}/pools`;
  let geckoOk = false;
  let geckoPools: DexPool[] = [];

  const geckoRes = await fetchJsonWithRetry<{ data?: unknown }>(url, {
    fetcher,
    timeoutMs,
    maxRetries: MAX_GECKO_RETRIES,
    retryDelayMs: GECKO_RETRY_DELAY_MS,
    label: "GeckoTerminal",
    deadlineMs,
  });
  if (geckoRes.ok) {
    const json = geckoRes.data;
    if (json && typeof json === "object" && Array.isArray(json.data)) {
      const rawItems = json.data as Record<string, unknown>[];
      geckoPools = rawItems
        .map((item) => (item && typeof item === "object" ? parseGeckoPool(item, addrLower) : null))
        .filter((p): p is DexPool => p !== null)
        .sort((a, b) => b.reserveUsd - a.reserveUsd);
      geckoOk = rawItems.length === 0 || geckoPools.length > 0;
    }
  }

  if (geckoOk && geckoPools.length > 0) {
    const entry: PoolCacheEntry = {
      fetchedAt: Date.now(),
      network: "base",
      tokenAddress: addrLower,
      pools: geckoPools,
      provider: "geckoterminal",
    };
    setBoundedCache(poolCache, addrLower, entry, MAX_CACHE_ENTRIES);
    setBoundedCache(stalePoolCache, addrLower, entry, MAX_CACHE_ENTRIES);
    if (useEdgeCache) await writeEdgePoolCache(addrLower, entry);
    return {
      pools: geckoPools.map((p) => ({ ...p })),
      dataSource: "live",
      provider: "geckoterminal",
    };
  }

  // Automatic fallback to DexScreener Base API when GeckoTerminal rate-limits (429), errors, or returns empty pools
  const ds = await fetchDexScreenerBasePools(addrLower, { symbol: options.symbol, timeoutMs, deadlineMs }, fetcher);
  if (ds.ok && ds.pools.length > 0) {
    const entry: PoolCacheEntry = {
      fetchedAt: Date.now(),
      network: "base",
      tokenAddress: addrLower,
      pools: ds.pools,
      provider: "dexscreener",
    };
    setBoundedCache(poolCache, addrLower, entry, MAX_CACHE_ENTRIES);
    setBoundedCache(stalePoolCache, addrLower, entry, MAX_CACHE_ENTRIES);
    if (useEdgeCache) await writeEdgePoolCache(addrLower, entry);
    return {
      pools: ds.pools.map((p) => ({ ...p })),
      dataSource: "live",
      provider: "dexscreener",
    };
  }

  // Never let transient errors or empty upstream responses suppress valid recent non-empty pools
  if (staleCandidate && staleCandidate.pools.length > 0) {
    return {
      pools: staleCandidate.pools.map((p) => ({ ...p })),
      dataSource: "live",
      provider: staleCandidate.provider,
    };
  }

  if (geckoOk || ds.ok) {
    const provider: PoolProvider = ds.ok ? "dexscreener" : "geckoterminal";
    // Only cache an empty [] result when BOTH upstreams succeeded cleanly and no staleCandidate exists
    if (geckoOk && ds.ok && !staleCandidate) {
      setBoundedCache(
        poolCache,
        addrLower,
        { fetchedAt: Date.now(), network: "base", tokenAddress: addrLower, pools: [], provider },
        MAX_CACHE_ENTRIES,
      );
    }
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
