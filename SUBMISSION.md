# Submission: Base Stock Sentinel MCP (`v0.1.0`)

**Competition:** Base Stocks Maxxing Season — **Agentic Stock Finance** Track  
**Built:** December 2026 (built cleanly from scratch for Base B20 Tokenized Stocks)  
**Compliance Statement:** 100% read-only onchain analytics, corporate-action multiplier telemetry, and DEX liquidity routing signals. Holds **zero private keys**, performs **no trade execution or brokerage**, and is **not investment advice**.

---

## One-Liner

An autonomous, non-custodial **Base B20 tokenized-stock due-diligence & liquidity-routing MCP server** that exposes **corporate-action multiplier drift (`dexPrice / multiplier`)**, simulates a **3-tier Base DEX exit slippage curve (`$1k / $10k / $50k`)**, ranks stocks side-by-side with deterministic **SHA-256 decision digests**, and settles per-call usage in **Base USDC via x402 v2**.

---

## Alignment with Judging Criteria

### 1. Onchain Traction & Real Base B20 Ecosystem Utility
- **Native Base B20 Integration**: Consumes live public Coinbase Base B20 endpoints (`api.coinbase.com/v1/tokenized-stocks` + `/chains`, surfacing all ~100 B20 equities and Base `8453` protocol contracts: `policy_registry_address`, `token_supply_manager_address`, `token_factory_address`) paired with live Base DEX liquidity pools on **Aerodrome Slipstream** & **Uniswap V3** via GeckoTerminal.
- **Native Base USDC Agentic Monetization (`x402 v2`)**: Every analytical endpoint (`POST /api/stock-inspect` `$0.01`, `POST /api/stock-compare` `$0.02`, `POST /api/multiplier-radar` `$0.01`) and `POST /mcp` settles directly in **Base USDC (`0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`)** on `eip155:8453` with zero API keys, zero accounts, and zero Stripe lock-in.
- **Zero-Friction Distribution**: Ships ready for **x402scan** (strict OpenAPI 3.1 + `x-payment-info` + `402`-before-validation), **Official MCP Registry** (`server.json` + GitHub OIDC `publish-mcp.yml`), and **`/llms.txt`** discovery for autonomous AI agents.

### 2. Product Quality & Deterministic Financial Engineering
- **B20 Corporate-Action Multiplier Adjustment (`src/core/analytics.ts`)**: Computes `underlyingEquivalentUsd = dexPriceUsd / multiplier`, flags `MULTIPLIER_DRIFT` in basis points, and classifies corporate actions into `DIVIDEND_REINVEST` vs `SPLIT_OR_MAJOR_ADJUSTMENT` (catching real live B20 tokens like `GOOGLc`, `SANc`, `NOKc`, `SNDKc`).
- **3-Tier Constant-Product Slippage Curve (`$1,000 / $10,000 / $50,000`)**: Estimates exact price impact (`dx / (R + dx)`) against one-sided primary pool depth and derives `maxSafeTradeUsd` (maximum clip size at `<= 1.5%` impact).
- **Composite 0–100 Risk Engine + 6 Explicit Tags**: Detects `MULTIPLIER_DRIFT`, `THIN_LIQUIDITY`, `CROSS_POOL_DISPERSION`, `HIGH_TURNOVER`, `SINGLE_POOL_CONCENTRATION`, and `SUPPLY_MISMATCH`, outputting a canonical **SHA-256 `decisionDigest`** for auditable agent reasoning.
- **Side-by-Side Comparison (`stock_compare`) with `NO SAFE PICK` Guard**: Ranks 2–5 B20 stocks by composite safety and executable depth while refusing to recommend a route when all candidates are `HIGH` or `CRITICAL`.
- **Zero-CDN Dark Interactive Terminal (`GET /`)**: Judges and developers can click directly through **Live Catalog Scan**, **Multiplier Drift Radar**, ticker chips (`NVDAc`, `GOOGLc`, `MSTRc`, `AAPLc`, `THINc`), pure inline **SVG 3-Tier Slippage Bar Chart**, **1-Click Compare Matrix**, **Inspect Live 402**, and copyable **Claude/Cursor MCP configs**.
- **Security & Reliability**: Strict query & EVM-address validation blocks SSRF/path traversal before any upstream fetch; payment settlement is never triggered on `400` validation errors; 100% deterministic offline fixtures (`?demo=1` / `?sample=true`) guarantee zero-flake tests and graceful 429 fallback.

### 3. Build-in-Public & Reproducible Verification
```bash
npm install
npx tsc --noEmit
npm test
npm run dev
```

All source code, CI workflows (`.github/workflows/ci.yml`, `.github/workflows/publish-mcp.yml`), and deterministic tests are MIT-licensed and open for public inspection.

---

## Architecture Overview

```text
AI Agent (Claude / Cursor / x402 Client) or Browser
   │
   ├── GET  /                     -> Content-negotiated Dark Interactive Terminal (HTML) or Status JSON
   ├── GET  /api/catalog          -> Free Coinbase Base B20 Catalog + Multiplier Drift Highlights
   ├── GET  /.well-known/x402     -> x402 v2 Base-USDC Discovery Manifest
   ├── GET  /openapi.json         -> OpenAPI 3.1 + x-payment-info (x402scan compliant)
   ├── GET  /llms.txt             -> LLM / Agent Discovery Index
   ├── POST /api/stock-inspect    -> $0.01 Base USDC (or ?sample=true $0)
   ├── POST /api/stock-compare    -> $0.02 Base USDC (or ?sample=true $0)
   ├── POST /api/multiplier-radar -> $0.01 Base USDC (or ?sample=true $0)
   └── POST /mcp                  -> Streamable HTTP MCP (stock_inspect, stock_compare, multiplier_radar, sample_tools)
         │
         ├── Coinbase B20 Public API (api.coinbase.com/v1/tokenized-stocks + /chains)
         └── GeckoTerminal Base DEX API (api.geckoterminal.com/api/v2/networks/base/tokens/{addr}/pools)
```
