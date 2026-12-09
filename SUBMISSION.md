# Submission: Base Stock Sentinel MCP (`v0.3.0`)

**Competition:** Base Stocks Maxxing Season — **Agentic Stock Finance** Track (`base.org/stocksmaxxing`)  
**Built:** December 2026 (built cleanly from scratch for Base B20 Tokenized Stocks)  
**Compliance Statement:** 100% read-only onchain analytics, corporate-action multiplier telemetry, and DEX liquidity split/TWAP simulation signals. Holds **zero private keys**, performs **no trade execution or brokerage**, does not solicit US securities transactions, and is **not investment advice**.

---

## Quick-Paste Submission Form (`base.org/stocksmaxxing`)

| Form Field | Ready-to-Paste Value |
| :--- | :--- |
| **Project Name** | `Base Stock Sentinel MCP` |
| **Track** | `Agentic Stock Finance` |
| **One-liner** | `Autonomous, non-custodial Base B20 tokenized-stock due-diligence & KKT optimal multi-pool DEX split/TWAP execution planner MCP server settled per call in Base USDC via x402 v2.` |
| **Live URL** | `https://base-stock-sentinel-mcp.yan8925298.workers.dev` |
| **MCP Endpoint (Streamable HTTP)** | `https://base-stock-sentinel-mcp.yan8925298.workers.dev/mcp` |
| **GitHub URL** | `https://github.com/xgbtxy/base-stock-sentinel-mcp` |
| **Demo Video URL** | `https://github.com/xgbtxy/base-stock-sentinel-mcp/releases/download/v0.2.0/base-stock-sentinel-demo.mp4` |
| **Official MCP Registry / Glama** | `io.github.xgbtxy/base-stock-sentinel-mcp` (`v0.3.0`) · `https://glama.ai/mcp/servers/xgbtxy/base-stock-sentinel-mcp` |
| **Contact** | `xgbtxy@users.noreply.github.com` (`https://github.com/xgbtxy`) |
| **Base Public Wallet Address (`payTo`)** | `0xdd816c84e34e1a4d28480ddd751224abc19be6c9` *(public recipient address only; zero private keys)* |

**Onchain / Base Integration (copy-paste paragraph):**
> Consumes the live paginated public Coinbase Base B20 Tokenized Stocks API (`api.coinbase.com/v1/tokenized-stocks` indexing 470+ Base chain `8453` equities + `/chains` protocol contracts: `policy_registry_address`, `token_supply_manager_address`, `token_factory_address`) paired with live Base DEX liquidity pools on Aerodrome Slipstream and Uniswap V3/V4 via GeckoTerminal with automatic zero-key DexScreener Base fallback. Normalizes corporate-action multiplier drift (`dexPrice / multiplier`), scores 0–100 structural liquidity/dispersion risk with a `NO SAFE PICK` guard, and computes provably optimal KKT multi-pool split weights (`dx_i ∝ R_i`) + TWAP tranching with SHA-256 digests. 100% read-only analytics with zero private keys and zero trade execution.

**x402 Payment Details (copy-paste paragraph):**
> Native **x402 v2** pay-per-call settlement on **Base mainnet (`eip155:8453`)** in official Circle USDC (`0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`) to public address `0xdd816c84e34e1a4d28480ddd751224abc19be6c9` via `https://x402.org/facilitator`. Paid routes return strict HTTP `402` + Base64 `PAYMENT-REQUIRED` headers before input validation: `POST /api/stock-inspect` (`$0.01`), `POST /api/stock-compare` (`$0.02`), `POST /api/multiplier-radar` (`$0.01`), and `POST /api/stock-execution-plan` (`$0.01`), with `?sample=true` for free deterministic evaluation. Full machine discovery at `/.well-known/x402`, `/openapi.json` (OpenAPI 3.1 + `x-payment-info`), `/llms.txt`, and `/mcp`.

---

## One-Liner

An autonomous, non-custodial **Base B20 tokenized-stock due-diligence & KKT multi-pool execution planner MCP server** that normalizes **corporate-action multiplier drift (`dexPrice / multiplier`)**, computes **provably optimal multi-pool Base DEX split weights (`dx_i ∝ R_i`) + TWAP tranching**, ranks equities with **SHA-256 digests**, and settles per-call usage in **Base USDC via x402 v2**.

---

## Alignment with Judging Criteria

### 1. Onchain Traction & Real Base B20 Ecosystem Utility
- **Native Base B20 Integration**: Consumes live public Coinbase Base B20 endpoints (`api.coinbase.com/v1/tokenized-stocks` with full `next_page_token` pagination + Cloudflare Edge/TTL caching surfacing all **470+ B20 equities** plus `/chains` Base `8453` protocol contracts: `policy_registry_address`, `token_supply_manager_address`, `token_factory_address`) paired with live Base DEX liquidity pools on **Aerodrome Slipstream** & **Uniswap V3/V4** via GeckoTerminal with automatic zero-key **DexScreener Base API** fallback.
- **4 Native Base USDC Agentic Tools (`x402 v2`)**: Every analytical endpoint (`POST /api/stock-inspect` `$0.01`, `POST /api/stock-compare` `$0.02`, `POST /api/multiplier-radar` `$0.01`, `POST /api/stock-execution-plan` `$0.01`) and `POST /mcp` settles directly in **Base USDC (`0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`)** on `eip155:8453` with zero API keys, zero accounts, and zero Stripe lock-in.
- **100% Ecosystem Directory Compliance**:
  - `/.well-known/x402` exposes dynamic `resources` (all 4 full paid URLs), `endpoints` (free + paid map), and `tools` — simultaneously compatible with **x402scan**, **gold-402**, and **x402.new**.
  - `/openapi.json` ships strict OpenAPI 3.1 schemas, `x-payment-info` (`$0.010000` / `$0.020000`), and `402`-before-validation across all 4 routes.
  - All MCP tools declare standard MCP `annotations` (`readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true`) for **Glama A-Grade** inspection, paired with Official MCP Registry `server.json` (`v0.3.0`) and homepage Glama connector backlink.

### 2. Product Quality & Deterministic Financial Engineering
- **KKT Optimal Multi-Pool Split, Settlement-Quote Quarantine & TWAP Planner (`stock_execution_plan` in `src/core/analytics.ts`)**:
  - Automatically quarantines exotic meme-counterparty pairs (e.g., permissionless `MEAT / METAc v4` or `DGUY / AMZNc v3` hooks) and dormant zero-volume ghost-TVL hooks (`>= $5,000` paper TVL with `< $10` 24h volume), restricting pricing, spread dispersion, and execution splits strictly to verified Base settlement quote rails (`USDC`, `USDbC`, `WETH`, `cbBTC`, `DAI`, `USDT`, `EURC`, $\ge \$500$ TVL).
  - Applies KKT concavity optimization ($\max \sum_i \frac{R_i dx_i}{R_i + dx_i}$ s.t. $\sum_i dx_i = D$) to allocate $dx_i^* = D \cdot \frac{R_i}{R_{\text{total}}}$, equalizing every pool's impact to $\frac{D}{R_{\text{total}} + D} < \frac{D}{R_1 + D}$.
  - Automatically derives minimum **TWAP tranche count & per-tranche clip** whenever single-shot optimal split exceeds `max_slippage_bps`, reporting exact **bps & USD savings** across **Naive Single-Pool vs Optimal Multi-Pool Split vs Split + TWAP**, with B20 multiplier drift advisories and a canonical **SHA-256 `planDigest`**.
- **B20 Corporate-Action Multiplier Adjustment**: Computes `underlyingEquivalentUsd = dexPriceUsd / multiplier`, flags `MULTIPLIER_DRIFT` in basis points, and classifies corporate actions into `DIVIDEND_REINVEST` vs `SPLIT_OR_MAJOR_ADJUSTMENT` (catching all live adjusted B20 tokens across the 470+ universe including `SNDKc 8x`, `PMc 1.5588x`, `INFYc 1.0216x`, `SANc 1.0106x`, `NVDAc`, `AAPLc`, `GOOGLc`).
- **Composite 0–100 Risk Engine + `NO SAFE PICK` Guard**: Detects `MULTIPLIER_DRIFT`, `THIN_LIQUIDITY`, `CROSS_POOL_DISPERSION`, `HIGH_TURNOVER`, `SINGLE_POOL_CONCENTRATION`, and `SUPPLY_MISMATCH`, refusing to recommend a route in `stock_compare` when all candidates are `HIGH` or `CRITICAL`.
- **Zero-CDN Dark Interactive Terminal (`GET /`)**: Features 1-click ticker chips (`NVDAc`, `GOOGLc`, `MSTRc`, `AAPLc`, `SNDKc (8x)`, `THINc`), **Execution Split & TWAP Simulator** (`$10k / $25k / $50k` presets + pure inline SVG 3-strategy comparison chart), **3-Tier Slippage SVG**, **Live Catalog & Multiplier Radar** (470+ tokens), **1-Click Compare Matrix**, **Inspect Live 402**, and copyable **Claude/Cursor MCP configs**.
- **Security & Reliability**: Strict query & numeric range validation blocks SSRF/path traversal before any upstream fetch; unknown tickers return explicit HTTP `404` instead of silent substitution; payment settlement is never triggered on `400`/`404` errors; automatic GeckoTerminal -> DexScreener Base fallback plus calibrated offline fixtures guarantee resilient operation.

### 3. Build-in-Public & Reproducible Verification
```bash
npm install
npx tsc --noEmit
npm test
npm run dev
```

See [DEMO_SCRIPT.md](./DEMO_SCRIPT.md) for the 2.5-minute Loom walkthrough script and `@buildonbase` Build-in-Public post copy.

---

## Architecture Overview

```text
AI Agent (Claude / Cursor / x402 Client) or Browser
   │
   ├── GET  /                          -> Content-negotiated Dark Interactive Terminal (HTML) or Status JSON
   ├── GET  /api/catalog               -> Free Coinbase Base B20 Catalog + Multiplier Drift Highlights
   ├── GET  /.well-known/x402          -> x402 v2 Discovery (resources + endpoints + tools)
   ├── GET  /openapi.json              -> OpenAPI 3.1 + x-payment-info (x402scan / gold-402 compliant)
   ├── GET  /llms.txt                  -> LLM / Agent Discovery Index
   ├── POST /api/stock-inspect         -> $0.01 Base USDC (or ?sample=true $0)
   ├── POST /api/stock-compare         -> $0.02 Base USDC (or ?sample=true $0)
   ├── POST /api/multiplier-radar      -> $0.01 Base USDC (or ?sample=true $0)
   ├── POST /api/stock-execution-plan  -> $0.01 Base USDC (or ?sample=true $0)
   └── POST /mcp                       -> Streamable HTTP MCP (4 annotated paid tools + free sample_tools)
         │
         ├── Coinbase B20 Public API (api.coinbase.com/v1/tokenized-stocks paginated + /chains)
         ├── GeckoTerminal Base DEX API (api.geckoterminal.com/api/v2/networks/base/tokens/{addr}/pools)
         └── DexScreener Base Fallback (api.dexscreener.com/latest/dex/tokens/{addr} + /search)
```
