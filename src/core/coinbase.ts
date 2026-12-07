import { BASE_CHAIN_FIXTURE, FIXTURE_TOKENS } from "./fixtures.js";
import type { B20ChainConfig, B20Token, DataSourceMode } from "./types.js";

export const COINBASE_B20_TOKENS_URL = "https://api.coinbase.com/v1/tokenized-stocks";
export const COINBASE_B20_CHAINS_URL = "https://api.coinbase.com/v1/tokenized-stocks/chains";
export const MAX_CATALOG_PAGES = 20;

const CACHE_TTL_MS = 5 * 60 * 1000;
const EDGE_CACHE_KEY = "https://cache.base-stock-sentinel.internal/coinbase-b20-catalog-v3";
const FETCH_TIMEOUT_MS = 8_000;
const USER_AGENT = "base-stock-sentinel-mcp/0.3.0 (+https://github.com/xgbtxy/base-stock-sentinel-mcp)";

export class TokenNotFoundError extends Error {
  readonly status = 404;

  constructor(message: string) {
    super(message);
    this.name = "TokenNotFoundError";
  }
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

async function readEdgeCatalogCache(): Promise<CatalogCacheEntry | null> {
  const edge = getEdgeCache();
  if (!edge) return null;
  try {
    const hit = await edge.match(EDGE_CACHE_KEY);
    if (!hit) return null;
    const parsed = (await hit.json()) as Partial<CatalogCacheEntry>;
    if (
      typeof parsed?.fetchedAt === "number" &&
      Date.now() - parsed.fetchedAt < CACHE_TTL_MS &&
      Array.isArray(parsed.tokens) &&
      parsed.tokens.length > 0 &&
      parsed.chain
    ) {
      return {
        fetchedAt: parsed.fetchedAt,
        tokens: parsed.tokens,
        chain: parsed.chain,
      };
    }
  } catch {
    // Ignore edge cache read failures
  }
  return null;
}

async function writeEdgeCatalogCache(entry: CatalogCacheEntry): Promise<void> {
  const edge = getEdgeCache();
  if (!edge) return;
  try {
    const ttlSec = Math.max(30, Math.floor(CACHE_TTL_MS / 1000));
    await edge.put(
      EDGE_CACHE_KEY,
      new Response(JSON.stringify(entry), {
        headers: {
          "content-type": "application/json",
          "cache-control": `public, max-age=${ttlSec}`,
        },
      }),
    );
  } catch {
    // Ignore edge cache write failures
  }
}

interface CatalogCacheEntry {
  fetchedAt: number;
  tokens: B20Token[];
  chain: B20ChainConfig;
}

let catalogCache: CatalogCacheEntry | null = null;

export function clearCoinbaseCache(): void {
  catalogCache = null;
}

function toFiniteNumber(val: unknown, fallback = 0): number {
  if (typeof val === "number") return Number.isFinite(val) ? val : fallback;
  if (typeof val === "string" && val.trim() !== "") {
    const n = Number(val);
    return Number.isFinite(n) ? n : fallback;
  }
  return fallback;
}

function normalizeToken(raw: Record<string, unknown>): B20Token | null {
  const addr = typeof raw.contract_address === "string" ? raw.contract_address.trim() : "";
  const symbol = typeof raw.symbol === "string" ? raw.symbol.trim() : "";
  if (!/^0x[0-9a-fA-F]{40}$/.test(addr) || !symbol) return null;

  const mult = toFiniteNumber(raw.multiplier, 1);
  return {
    contract_address: addr,
    symbol,
    name: typeof raw.name === "string" && raw.name.trim() ? raw.name.trim() : symbol,
    decimals: Math.max(0, Math.min(18, Math.trunc(toFiniteNumber(raw.decimals, 8)))),
    icon_url: typeof raw.icon_url === "string" ? raw.icon_url : "",
    total_supply: Math.max(0, toFiniteNumber(raw.total_supply, 0)),
    isin: typeof raw.isin === "string" ? raw.isin : "",
    multiplier: mult > 0 ? mult : 1,
    description: typeof raw.description === "string" ? raw.description : "",
    first_mint_date: typeof raw.first_mint_date === "string" ? raw.first_mint_date : "",
    adgm_isin: typeof raw.adgm_isin === "string" ? raw.adgm_isin : "",
  };
}

function normalizeChain(raw: unknown): B20ChainConfig {
  if (raw && typeof raw === "object") {
    const chains = (raw as { chains?: unknown }).chains;
    if (Array.isArray(chains)) {
      const base = chains.find(
        (c): c is Record<string, unknown> =>
          !!c && typeof c === "object" && (String((c as Record<string, unknown>).chain_id) === "8453" || String((c as Record<string, unknown>).chain).toLowerCase() === "base"),
      );
      if (base) {
        return {
          chain_id: String(base.chain_id ?? "8453"),
          chain: String(base.chain ?? "base"),
          policy_registry_address: typeof base.policy_registry_address === "string" ? base.policy_registry_address : BASE_CHAIN_FIXTURE.policy_registry_address,
          token_supply_manager_address: typeof base.token_supply_manager_address === "string" ? base.token_supply_manager_address : BASE_CHAIN_FIXTURE.token_supply_manager_address,
          token_factory_address: typeof base.token_factory_address === "string" ? base.token_factory_address : BASE_CHAIN_FIXTURE.token_factory_address,
        };
      }
    }
  }
  return { ...BASE_CHAIN_FIXTURE };
}

async function fetchJsonWithTimeout(url: string, fetcher: typeof fetch): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetcher(url, {
      method: "GET",
      headers: { accept: "application/json", "user-agent": USER_AGENT },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

export interface CatalogResult {
  tokens: B20Token[];
  chain: B20ChainConfig;
  dataSource: DataSourceMode;
}

async function fetchAllCoinbaseTokens(fetcher: typeof fetch): Promise<{ tokens: B20Token[]; complete: boolean }> {
  const byContract = new Map<string, B20Token>();
  const seenPageTokens = new Set<string>();
  let pageToken: string | null = null;
  let complete = true;

  for (let page = 0; page < MAX_CATALOG_PAGES; page++) {
    const url = pageToken
      ? `${COINBASE_B20_TOKENS_URL}?page_token=${encodeURIComponent(pageToken)}`
      : COINBASE_B20_TOKENS_URL;

    let payload: unknown;
    try {
      payload = await fetchJsonWithTimeout(url, fetcher);
    } catch (err) {
      if (page === 0) throw err;
      // Retry once on transient page 2+ errors before falling back to partial results
      try {
        payload = await fetchJsonWithTimeout(url, fetcher);
      } catch {
        complete = false;
        break;
      }
    }

    const obj = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : null;
    const rawList = obj && Array.isArray(obj.tokens) ? (obj.tokens as Record<string, unknown>[]) : [];

    for (const item of rawList) {
      if (!item || typeof item !== "object") continue;
      const tok = normalizeToken(item);
      if (tok) {
        byContract.set(tok.contract_address.toLowerCase(), tok);
      }
    }

    const nextRaw = typeof obj?.next_page_token === "string" ? obj.next_page_token.trim() : "";
    if (!nextRaw || seenPageTokens.has(nextRaw)) {
      break;
    }
    seenPageTokens.add(nextRaw);
    pageToken = nextRaw;

    if (page === MAX_CATALOG_PAGES - 1) {
      complete = false;
    }
  }

  return { tokens: Array.from(byContract.values()), complete };
}

export async function fetchB20Catalog(
  options: { demo?: boolean; bypassCache?: boolean } = {},
  fetcher: typeof fetch = fetch,
): Promise<CatalogResult> {
  if (options.demo) {
    return {
      tokens: FIXTURE_TOKENS.map((t) => ({ ...t })),
      chain: { ...BASE_CHAIN_FIXTURE },
      dataSource: "fixture_demo",
    };
  }

  const now = Date.now();
  const useEdgeCache = !options.bypassCache && fetcher === fetch;

  if (!options.bypassCache && catalogCache && now - catalogCache.fetchedAt < CACHE_TTL_MS) {
    return {
      tokens: catalogCache.tokens.map((t) => ({ ...t })),
      chain: { ...catalogCache.chain },
      dataSource: "live",
    };
  }

  if (useEdgeCache) {
    const edgeHit = await readEdgeCatalogCache();
    if (edgeHit) {
      catalogCache = edgeHit;
      return {
        tokens: edgeHit.tokens.map((t) => ({ ...t })),
        chain: { ...edgeHit.chain },
        dataSource: "live",
      };
    }
  }

  try {
    const [tokensRes, chainsRaw] = await Promise.all([
      fetchAllCoinbaseTokens(fetcher),
      fetchJsonWithTimeout(COINBASE_B20_CHAINS_URL, fetcher).catch(() => null),
    ]);

    if (tokensRes.tokens.length === 0) {
      throw new Error("empty tokenized-stocks payload");
    }

    const chain = normalizeChain(chainsRaw);
    if (tokensRes.complete) {
      const entry: CatalogCacheEntry = { fetchedAt: now, tokens: tokensRes.tokens, chain };
      catalogCache = entry;
      if (useEdgeCache) {
        await writeEdgeCatalogCache(entry);
      }
    }
    return {
      tokens: tokensRes.tokens.map((t) => ({ ...t })),
      chain: { ...chain },
      dataSource: "live",
    };
  } catch {
    if (catalogCache && catalogCache.tokens.length > 0) {
      return {
        tokens: catalogCache.tokens.map((t) => ({ ...t })),
        chain: { ...catalogCache.chain },
        dataSource: "live",
      };
    }
    return {
      tokens: FIXTURE_TOKENS.map((t) => ({ ...t })),
      chain: { ...BASE_CHAIN_FIXTURE },
      dataSource: "fixture_fallback",
    };
  }
}

/**
 * Strict input validation for B20 ticker symbols or EVM contract addresses.
 * Rejects URLs, path traversal, control chars, or SSRF payloads.
 */
export function validateStockQuery(raw: unknown): string {
  if (typeof raw !== "string") {
    throw new Error("query must be a non-empty B20 ticker (e.g. NVDAc, GOOGLc) or Base 0x contract address");
  }
  const q = raw.trim();
  if (!q || q.length > 64) {
    throw new Error("query must be between 1 and 64 characters");
  }
  if (/[:/?#\\@\s]|\.\./.test(q)) {
    throw new Error("invalid query: URLs, path segments, and control characters are not allowed");
  }
  if (/^0x[0-9a-fA-F]{40}$/.test(q)) {
    return q;
  }
  if (/^[A-Za-z][A-Za-z0-9._-]{0,15}$/.test(q)) {
    return q;
  }
  throw new Error("query must be a valid B20 ticker (e.g. NVDAc) or 42-char 0x Base contract address");
}

export function resolveToken(query: string, tokens: B20Token[], includeFixtures = true): B20Token | null {
  const clean = validateStockQuery(query);
  const lower = clean.toLowerCase();

  if (lower.startsWith("0x")) {
    const byAddr = tokens.find((t) => t.contract_address.toLowerCase() === lower);
    if (byAddr) return byAddr;
    if (includeFixtures) {
      const fromFixture = FIXTURE_TOKENS.find((t) => t.contract_address.toLowerCase() === lower);
      return fromFixture ? { ...fromFixture } : null;
    }
    return null;
  }

  const byExact = tokens.find((t) => t.symbol.toLowerCase() === lower);
  if (byExact) return byExact;

  // Allow querying base ticker without trailing "c" (e.g. "NVDA" -> "NVDAc", "BAC" -> "BACc")
  const withC = `${lower}c`;
  const byWithC = tokens.find((t) => t.symbol.toLowerCase() === withC);
  if (byWithC) return byWithC;

  if (includeFixtures) {
    const fromFixture = FIXTURE_TOKENS.find(
      (t) => t.symbol.toLowerCase() === lower || t.symbol.toLowerCase() === withC,
    );
    return fromFixture ? { ...fromFixture } : null;
  }
  return null;
}
