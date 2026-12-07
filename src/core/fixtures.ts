import type { B20ChainConfig, B20Token, DexPool } from "./types.js";

export const BASE_CHAIN_FIXTURE: B20ChainConfig = {
  chain_id: "8453",
  chain: "base",
  policy_registry_address: "0x8453000000000000000000000000000000000002",
  token_supply_manager_address: "0xD1Ca4dAcdf3231011D175351f1f02D15C7c5664C",
  token_factory_address: "0x4bA3E29E254F25E94E61C4c9d67b37027331534D",
};

export const FIXTURE_TOKENS: B20Token[] = [
  {
    contract_address: "0xb20000000000000000000078ee7ce2fE4908108C",
    symbol: "NVDAc",
    name: "NVIDIA Corporation",
    decimals: 8,
    icon_url: "https://metadata.coinbase.com/equity_icons/nvda.png",
    total_supply: 79904.125,
    isin: "US67066G1040",
    multiplier: 1,
    description: "NVIDIA Corporation (Coinbase B20 Tokenized Stock on Base).",
    first_mint_date: "2026-08-12T12:40:59Z",
    adgm_isin: "AE000A4AV8A0",
  },
  {
    contract_address: "0xb2000000000000000000002D0BA3164cc74f58B7",
    symbol: "GOOGLc",
    name: "Alphabet Inc.",
    decimals: 8,
    icon_url: "https://metadata.coinbase.com/equity_icons/googl.png",
    total_supply: 37631.15785438,
    isin: "US02079K3059",
    multiplier: 1.0003771186767842,
    description: "Alphabet Inc. (Coinbase B20 Tokenized Stock on Base with dividend-adjusted multiplier).",
    first_mint_date: "2026-08-12T12:55:49Z",
    adgm_isin: "AE000A4AV8D4",
  },
  {
    contract_address: "0xb2000000000000000000004884b426556b92883d",
    symbol: "MSTRc",
    name: "Strategy Inc.",
    decimals: 8,
    icon_url: "https://metadata.coinbase.com/equity_icons/mstr.png",
    total_supply: 27167.97804302,
    isin: "US5949724083",
    multiplier: 1,
    description: "Strategy Inc. (Coinbase B20 Tokenized Stock on Base).",
    first_mint_date: "2026-09-03T18:11:53Z",
    adgm_isin: "AE000A4AWGY7",
  },
  {
    contract_address: "0xb200000000000000000000C2e324d24d7eEcd1fb",
    symbol: "AAPLc",
    name: "Apple Inc.",
    decimals: 8,
    icon_url: "https://metadata.coinbase.com/equity_icons/aapl.png",
    total_supply: 6409.96754038,
    isin: "US0378331005",
    multiplier: 1.0005003893019802,
    description: "Apple Inc. (Coinbase B20 Tokenized Stock on Base with reinvested dividend multiplier).",
    first_mint_date: "2026-08-12T12:54:19Z",
    adgm_isin: "AE000A4AV8C6",
  },
  {
    contract_address: "0xb200000000000000000000dead00000000007419",
    symbol: "THINc",
    name: "ThinCap Micro Equity (Fixture Trap)",
    decimals: 8,
    icon_url: "https://metadata.coinbase.com/equity_icons/thin.png",
    total_supply: 150000,
    isin: "US000000THIN",
    multiplier: 1.0285,
    description: "Deterministic ultra-thin Base B20 liquidity trap fixture for risk-scoring verification.",
    first_mint_date: "2026-11-28T09:15:00Z",
    adgm_isin: "AE000A4THIN0",
  },
];

export const FIXTURE_POOLS: Record<string, DexPool[]> = {
  "0xb20000000000000000000078ee7ce2fe4908108c": [
    {
      address: "0xf668e21993f0acd7ab00bb1cfbaed0df28a3c8ec",
      name: "NVDAc / USDC 0.044%",
      dex: "aero-slipstream-base",
      tokenPriceUsd: 134.55,
      reserveUsd: 1_862_840.19,
      volume24hUsd: 8_920_410.5,
      fdvUsd: 10_751_241.79,
      priceChange24hPct: 1.19,
      buys24h: 3420,
      sells24h: 3310,
      uniqueTraders24h: 1747,
      poolCreatedAt: "2026-10-22T02:50:49Z",
    },
    {
      address: "0xce56168c09f4b7fca30523822c48008705c01156",
      name: "NVDAc / WETH 0.088%",
      dex: "uniswap-v3-base",
      tokenPriceUsd: 134.81,
      reserveUsd: 1_240_500.0,
      volume24hUsd: 4_180_220.0,
      fdvUsd: 10_771_875.0,
      priceChange24hPct: 1.1,
      buys24h: 1850,
      sells24h: 1790,
      uniqueTraders24h: 980,
      poolCreatedAt: "2026-10-22T02:57:23Z",
    },
  ],
  "0xb2000000000000000000002d0ba3164cc74f58b7": [
    {
      address: "0x1111222233334444555566667777888899990001",
      name: "GOOGLc / USDC 0.05%",
      dex: "aero-slipstream-base",
      tokenPriceUsd: 182.42,
      reserveUsd: 940_000.0,
      volume24hUsd: 2_850_000.0,
      fdvUsd: 6_864_676.0,
      priceChange24hPct: 0.64,
      buys24h: 920,
      sells24h: 870,
      uniqueTraders24h: 610,
      poolCreatedAt: "2026-08-15T10:12:00Z",
    },
    {
      address: "0x1111222233334444555566667777888899990002",
      name: "GOOGLc / WETH 0.30%",
      dex: "uniswap-v3-base",
      tokenPriceUsd: 183.15,
      reserveUsd: 310_000.0,
      volume24hUsd: 780_000.0,
      fdvUsd: 6_892_146.0,
      priceChange24hPct: 0.72,
      buys24h: 340,
      sells24h: 300,
      uniqueTraders24h: 220,
      poolCreatedAt: "2026-08-20T16:30:00Z",
    },
  ],
  "0xb2000000000000000000004884b426556b92883d": [
    {
      address: "0x2222333344445555666677778888999900000001",
      name: "MSTRc / USDC 0.05%",
      dex: "aero-slipstream-base",
      tokenPriceUsd: 388.2,
      reserveUsd: 420_000.0,
      volume24hUsd: 5_950_000.0,
      fdvUsd: 10_546_609.0,
      priceChange24hPct: 4.85,
      buys24h: 2950,
      sells24h: 1920,
      uniqueTraders24h: 1120,
      poolCreatedAt: "2026-09-05T11:00:00Z",
    },
    {
      address: "0x2222333344445555666677778888999900000002",
      name: "MSTRc / WETH 0.30%",
      dex: "uniswap-v3-base",
      tokenPriceUsd: 391.45,
      reserveUsd: 115_000.0,
      volume24hUsd: 1_120_000.0,
      fdvUsd: 10_634_905.0,
      priceChange24hPct: 5.12,
      buys24h: 640,
      sells24h: 410,
      uniqueTraders24h: 310,
      poolCreatedAt: "2026-09-07T08:45:00Z",
    },
  ],
  "0xb200000000000000000000c2e324d24d7eecd1fb": [
    {
      address: "0xf5fcb9cdafce67d50afef298f88e709d2b946ba6",
      name: "AAPLc / USDC 0.05%",
      dex: "aero-slipstream-base",
      tokenPriceUsd: 346.16,
      reserveUsd: 359_520.8,
      volume24hUsd: 4_330_584.93,
      fdvUsd: 2_213_557.0,
      priceChange24hPct: 0.24,
      buys24h: 2378,
      sells24h: 2630,
      uniqueTraders24h: 1120,
      poolCreatedAt: "2026-08-21T13:15:00Z",
    },
    {
      address: "0xa3b1e3f9747065e2073722ff4c9027d3ea4994f0",
      name: "AAPLc / USDC 0.30%",
      dex: "aerodrome-base",
      tokenPriceUsd: 346.27,
      reserveUsd: 55_318.97,
      volume24hUsd: 2_597.69,
      fdvUsd: 2_214_284.0,
      priceChange24hPct: 0.24,
      buys24h: 171,
      sells24h: 225,
      uniqueTraders24h: 145,
      poolCreatedAt: "2026-08-22T09:10:00Z",
    },
  ],
  "0xb200000000000000000000dead00000000007419": [
    {
      address: "0x4444555566667777888899990000111122220001",
      name: "THINc / USDC 1.00%",
      dex: "uniswap-v3-base",
      tokenPriceUsd: 18.4,
      reserveUsd: 9_200.0,
      volume24hUsd: 312_000.0,
      fdvUsd: 4_650_000.0,
      priceChange24hPct: -14.2,
      buys24h: 41,
      sells24h: 215,
      uniqueTraders24h: 34,
      poolCreatedAt: "2026-11-29T18:05:00Z",
    },
  ],
};

export function getFixturePools(contractAddress: string): DexPool[] {
  const key = contractAddress.toLowerCase();
  const list = FIXTURE_POOLS[key];
  return list ? list.map((p) => ({ ...p })) : [];
}

/**
 * Deterministic mock fetch speaking the exact Coinbase B20 + GeckoTerminal JSON schemas.
 * Useful for zero-network tests and offline verification.
 */
export function createFixtureFetch(): typeof fetch {
  return (async (input: string | URL | Request) => {
    const urlStr = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (urlStr === "https://api.coinbase.com/v1/tokenized-stocks") {
      return Response.json({ tokens: FIXTURE_TOKENS });
    }
    if (urlStr === "https://api.coinbase.com/v1/tokenized-stocks/chains") {
      return Response.json({ chains: [BASE_CHAIN_FIXTURE] });
    }
    const poolMatch = urlStr.match(/^https:\/\/api\.geckoterminal\.com\/api\/v2\/networks\/base\/tokens\/(0x[0-9a-f]{40})\/pools$/);
    if (poolMatch) {
      const addr = poolMatch[1];
      const pools = getFixturePools(addr);
      return Response.json({
        data: pools.map((p) => ({
          id: `base_${p.address}`,
          type: "pool",
          attributes: {
            address: p.address,
            name: p.name,
            base_token_price_usd: String(p.tokenPriceUsd),
            token_price_usd: String(p.tokenPriceUsd),
            reserve_in_usd: String(p.reserveUsd),
            volume_usd: { h24: String(p.volume24hUsd) },
            fdv_usd: String(p.fdvUsd),
            price_change_percentage: { h24: String(p.priceChange24hPct) },
            transactions: {
              h24: {
                buys: p.buys24h,
                sells: p.sells24h,
                unique_traders: p.uniqueTraders24h,
              },
            },
            pool_created_at: p.poolCreatedAt,
          },
          relationships: {
            base_token: { data: { id: `base_${addr}`, type: "token" } },
            dex: { data: { id: p.dex, type: "dex" } },
          },
        })),
      });
    }
    return new Response("not found", { status: 404 });
  }) as unknown as typeof fetch;
}
