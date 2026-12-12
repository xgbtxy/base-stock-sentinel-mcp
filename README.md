# Base Stock Sentinel MCP (`base-stock-sentinel-mcp` · `v0.3.0`)

[![xgbtxy/base-stock-sentinel-mcp MCP server](https://glama.ai/mcp/servers/xgbtxy/base-stock-sentinel-mcp/badges/score.svg)](https://glama.ai/mcp/servers/xgbtxy/base-stock-sentinel-mcp)

Autonomous **Base B20 tokenized-stock due diligence**, **corporate-action multiplier drift radar**, and **KKT optimal multi-pool DEX execution split & TWAP planner** — built for AI agents over **Streamable HTTP MCP** and **x402 v2 Base-USDC** micropayments on Cloudflare Workers.

> **Compliance & Scope Notice**: 100% read-only onchain analytics and liquidity routing signals. Holds **zero private keys**, executes **zero trades**, does not custody funds or offer US securities brokerage/solicitation. **Not investment advice.**

## Live Terminal Screenshots & Demo Video
- **Interactive Demo Video (32s MP4):** [base-stock-sentinel-demo.mp4](https://github.com/xgbtxy/base-stock-sentinel-mcp/releases/download/v0.2.0/base-stock-sentinel-demo.mp4)

![Base B20 Stock Sentinel Terminal & Multiplier Drift](./docs/screenshots/multiplier-and-slippage.png)
![KKT Multi-Pool Split & TWAP Execution Simulator](./docs/screenshots/twap-execution-plan.png)

## Why Base Stock Sentinel?

Onchain tokenized equities on Base (**Coinbase B20 Tokenized Stocks**) introduce two structural pitfalls that break naive crypto research & routing agents:

1. **Corporate-Action Multiplier Drift (`multiplier != 1`)**: B20 tokens adjust their share-to-token ratio (`multiplier`) for reinvested dividends, stock splits, and corporate actions (e.g., `GOOGLc` at `1.000377...`, `SANc` at `1.01057...`, `SNDKc` at `8.0`). Comparing raw DEX token price directly against an underlying stock quote misprices the asset unless normalized by `dexPrice / multiplier`.
2. **Fragmented Base DEX Liquidity, Exotic V4 Hooks & Single-Pool Slippage**: Liquidity splits across **Aerodrome Slipstream** and **Uniswap V3/V4** pools on Base with varying fee tiers, spreads, and one-sided depth $R_i = \text{reserveUsd}_i / 2$, alongside permissionless meme-paired or dormant `$0`-volume ghost-TVL hooks (e.g., `MEAT / METAc v4`, `DGUY / AMZNc v3`) that poison naive price/routing aggregators. Sentinel quarantines non-settlement counterparty pairs and dormant ghost-TVL hooks, then applies KKT concavity optimization under constant-product impact $\text{impact}_i(dx_i) = dx_i / (R_i + dx_i)$ to prove and allocate $dx_i \propto R_i$ ($w_i = R_i / \sum_j R_j$) across verified Base settlement pools (`USDC`, `WETH`, `cbBTC`, etc., $\ge \$500$ TVL) — strictly beating naive single-pool routing whenever $K \ge 2$ pools exist and slicing oversized clips into **TWAP tranches** whenever single-shot impact exceeds `max_slippage_bps`.

**Base Stock Sentinel** combines the full paginated public Coinbase B20 catalog (`490+` Base equities across `next_page_token`) with live GeckoTerminal Base DEX pool telemetry and automatic zero-key **DexScreener Base API** fallback to deliver deterministic, SHA-256 attested due-diligence and execution-planning reports in one MCP or REST call.

## Public Zero-Key Data Sources

- **Coinbase B20 Tokenized Stocks API**: `GET https://api.coinbase.com/v1/tokenized-stocks` (full multi-page `next_page_token` aggregation with Cloudflare Edge + TTL caching, indexing **490+ B20 equities** including `NVDAc`, `AAPLc`, `GOOGLc`, `SNDKc`, `PMc`, `INFYc`, `TSLAc`) & `GET https://api.coinbase.com/v1/tokenized-stocks/chains` (Base `8453` protocol contracts)
- **GeckoTerminal Base DEX API + DexScreener Base Fallback**: Primary `GET https://api.geckoterminal.com/api/v2/networks/base/tokens/{address}/pools`, automatically falling back to `GET https://api.dexscreener.com/latest/dex/tokens/{address}` (and `/search?q={symbol}` strictly filtered by `chainId === "base"` and exact B20 contract address) on HTTP 429, upstream error, or empty pools (Aerodrome / Uniswap V3 & V4 reserves, 24h volume, buys/sells, FDV, price changes)
- **Deterministic Offline Fixtures (`?demo=1` / `sample: true`)**: 5 calibrated Base B20 fixtures (`NVDAc`, `GOOGLc`, `MSTRc`, `AAPLc` at on-chain `0xb200000000000000000000C2e324d24d7eEcd1fb`, and `THINc` ultra-thin liquidity trap) for zero-network verification, while `?sample=true` resolves any of the 490+ live catalog tickers (e.g., `SNDKc`, `TSLAc`, `SANc`) directly and returns explicit HTTP `404` on unknown symbols instead of silent substitution.

## Endpoints & Pricing (Base `eip155:8453` USDC via x402 v2)

| Route / MCP Tool | Price (USDC) | Description |
| --- | --- | --- |
| `GET /` | Free (`$0`) | Browser `Accept: text/html` serves the zero-CDN **Interactive Base B20 Stock Sentinel Terminal** (including the **Execution Split & TWAP Simulator**); JSON clients receive compact status |
| `GET /api/catalog` | Free (`$0`) | Full Base B20 catalog + `multiplier != 1` highlights + Base 8453 protocol contracts (`?demo=1`, `?only_adjusted=true`, `?search=...`) |
| `POST /api/stock-inspect` / `stock_inspect` | `$0.01` | Deep single-stock due diligence: multiplier-adjusted equivalent price, cross-pool spread, 3-tier (`$1k / $10k / $50k`) exit slippage curve, `maxSafeTradeUsd` (`<= 1.5%`), 0–100 risk score + tags + SHA-256 `decisionDigest` |
| `POST /api/stock-compare` / `stock_compare` | `$0.02` | Side-by-side comparison of 2–5 Base B20 stocks ranked by composite safety & executable depth, with `NO SAFE PICK` guard + SHA-256 `comparisonDigest` |
| `POST /api/multiplier-radar` / `multiplier_radar` | `$0.01` | Full-catalog scan for corporate-action multiplier drift (`DIVIDEND_REINVEST` vs `SPLIT_OR_MAJOR_ADJUSTMENT`) and supply leaders |
| `POST /api/stock-execution-plan` / `stock_execution_plan` | `$0.01` | Read-only KKT optimal multi-pool split (`dx_i ∝ R_i`) + TWAP tranching planner (`clip_usd` `100..500000`, `max_slippage_bps` `10..1000`): Naive Single-Pool vs Optimal Split vs TWAP bps/USD savings, B20 multiplier advisory & SHA-256 `planDigest` |
| `POST /mcp` | Streamable HTTP | Dual-transport x402 MCP tools (`stock_inspect`, `stock_compare`, `multiplier_radar`, `stock_execution_plan`, plus free `sample_tools`) supporting both **AWS Bedrock AgentCore `CRYPTO_X402`** (`PAYMENT-SIGNATURE` / `PAYMENT-REQUIRED` HTTP headers) and **`@x402/mcp` JSON-RPC `_meta["x402/payment"]`** + **Bazaar v2** discovery |
| `GET /.well-known/x402`, `/openapi.json`, `/llms.txt`, `/health` | Free (`$0`) | x402 v2 discovery manifest (`resources` + `endpoints` + `tools`), strict OpenAPI 3.1 + `x-payment-info` (`x402scan` / `PayAPI Market` / `HIVE402` compliant), AI agent discovery |

Append `?sample=true` to any `POST /api/*` route or pass `{"sample": true}` in MCP `tools/call` for a free deterministic offline sample response.

## Quick Start

```bash
npm install
npx tsc --noEmit
npm test
npm run dev
```

### Example Requests

```bash
# 1. Free B20 catalog (live or offline ?demo=1)
curl -sS "http://localhost:8787/api/catalog?demo=1"

# 2. Free offline sample inspection (zero outbound fetch)
curl -sS -X POST "http://localhost:8787/api/stock-inspect?sample=true" \
  -H "Content-Type: application/json" \
  -d '{"query":"GOOGLc"}'

# 3. Free offline sample KKT multi-pool execution split + TWAP plan ($25k clip, 150 bps budget)
curl -sS -X POST "http://localhost:8787/api/stock-execution-plan?sample=true" \
  -H "Content-Type: application/json" \
  -d '{"query":"GOOGLc","clip_usd":25000,"max_slippage_bps":150}'

# 4. Inspect live x402 v2 HTTP 402 Base-USDC payment challenge
curl -i -sS -X POST "http://localhost:8787/api/stock-execution-plan" \
  -H "Content-Type: application/json" \
  -d '{"query":"NVDAc","clip_usd":25000}'
```

### Connect Claude Desktop / Cursor (Streamable HTTP MCP)

```json
{
  "mcpServers": {
    "base-stock-sentinel-mcp": {
      "type": "http",
      "url": "https://base-stock-sentinel-mcp.yan8925298.workers.dev/mcp"
    }
  }
}
```

- **Glama MCP Connector**: [io.github.xgbtxy/base-stock-sentinel-mcp](https://glama.ai/mcp/connectors/io.github.xgbtxy/base-stock-sentinel-mcp)
- **Glama MCP Server**: [xgbtxy/base-stock-sentinel-mcp](https://glama.ai/mcp/servers/xgbtxy/base-stock-sentinel-mcp) [![Glama MCP Score](https://glama.ai/mcp/servers/xgbtxy/base-stock-sentinel-mcp/badges/score.svg)](https://glama.ai/mcp/servers/xgbtxy/base-stock-sentinel-mcp)
- **Demo Walkthrough & Build-in-Public Script**: see [DEMO_SCRIPT.md](./DEMO_SCRIPT.md)
- **Base Builder Grants Pack**: see [BASE_BUILDER_GRANT.md](./BASE_BUILDER_GRANT.md)

### Base Builder Code (ERC-8021 / x402 `builder-code`)

Supports optional Base on-chain transaction attribution per [ERC-8021](https://eip.tools/eip/8021) and the official x402 v2 [`builder-code` extension](https://github.com/x402-foundation/x402/blob/main/specs/extensions/builder_code.md). Set your code from [base.org/builders](https://base.org/builders) via `npx wrangler secret put BASE_BUILDER_CODE` (matches `^[a-z0-9_]{1,32}$`) to advertise `extensions["builder-code"]` in HTTP `402` (`PAYMENT-REQUIRED`) and `/.well-known/x402`, enforce resource-server `extension_echo_mismatch` checks, and expose ERC-8021 Schema 0 & Schema 2 (CBOR) `dataSuffix` telemetry on `/health`. When unset, all endpoints remain 100% backward compatible.

## License

MIT — see [LICENSE](./LICENSE).
