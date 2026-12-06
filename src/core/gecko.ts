import { getFixturePools } from "./fixtures.js";
import type { DataSourceMode, DexPool } from "./types.js";

const GECKO_BASE_POOLS_PREFIX = "https://api.geckoterminal.com/api/v2/networks/base/tokens/";
const POOL_CACHE_TTL_MS = 60 * 1000;
const FETCH_TIMEOUT_MS = 8_000;
const USER_AGENT = "base-stock-sentinel-mcp/0.1.0 (+https://github.com/xgbtxy/base-stock-sentinel-mcp)";

interface PoolCacheEntry {
  fetchedAt: number;
  pools: DexPool[];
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
}

export async function fetchTokenPools(
  contractAddress: string,
  options: { demo?: boolean; bypassCache?: boolean } = {},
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
    };
  }

  const now = Date.now();
  const cached = poolCache.get(addrLower);
  if (!options.bypassCache && cached && now - cached.fetchedAt < POOL_CACHE_TTL_MS) {
    return {
      pools: cached.pools.map((p) => ({ ...p })),
      dataSource: "live",
    };
  }

  const url = `${GECKO_BASE_POOLS_PREFIX}${addrLower}/pools`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const res = await fetcher(url, {
      method: "GET",
      headers: { accept: "application/json", "user-agent": USER_AGENT },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`GeckoTerminal HTTP ${res.status}`);

    const json = (await res.json()) as { data?: unknown };
    const rawItems = Array.isArray(json?.data) ? (json.data as Record<string, unknown>[]) : [];
    const pools = rawItems
      .map((item) => (item && typeof item === "object" ? parseGeckoPool(item, addrLower) : null))
      .filter((p): p is DexPool => p !== null)
      .sort((a, b) => b.reserveUsd - a.reserveUsd);

    poolCache.set(addrLower, { fetchedAt: now, pools });
    return {
      pools: pools.map((p) => ({ ...p })),
      dataSource: "live",
    };
  } catch {
    const fallback = getFixturePools(addrLower).sort((a, b) => b.reserveUsd - a.reserveUsd);
    return {
      pools: fallback,
      dataSource: "fixture_fallback",
    };
  } finally {
    clearTimeout(timer);
  }
}
