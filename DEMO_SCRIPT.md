# Base Stock Sentinel MCP (`v0.3.0`) — Loom Demo Script & Build-in-Public Copy

> **Target Duration:** `<= 2:30` (150 seconds)  
> **Live Production URL:** `https://base-stock-sentinel-mcp.yan8925298.workers.dev`  
> **GitHub Repository:** `https://github.com/xgbtxy/base-stock-sentinel-mcp`  
> **Compliance Positioning:** 100% read-only onchain analytics & liquidity split simulation. Zero private keys, zero trade execution, no custody, no US securities brokerage or solicitation. Not investment advice.

---

## Part 1 — 2.5-Minute Loom Video Walkthrough Script

### `0:00 – 0:25` · The Problem: Two Traps Breaking AI Agents on Tokenized Stocks
- **Screen:** Open `https://base-stock-sentinel-mcp.yan8925298.workers.dev` in dark browser view. Point to the `v0.3.0 · eip155:8453 · USDC x402 v2` header pills and compliance banner.
- **Voiceover:**
  > "Hi Base judges — this is **Base Stock Sentinel MCP v0.3.0**, built for the Base Stocks Maxxing Agentic Stock Finance track. Today 470+ Coinbase B20 tokenized equities trade on Base DEXs like Aerodrome Slipstream and Uniswap V3, but naive AI agents hit two nasty traps: first, **corporate-action multiplier drift** (`multiplier != 1` from reinvested dividends or splits, which skews raw DEX prices vs underlying shares); second, **fragmented DEX pool depth**, where dumping a single clip into one pool burns hundreds of basis points in avoidable slippage."

### `0:25 – 0:55` · Live Coinbase B20 Catalog & Corporate-Action Multiplier Radar
- **Screen:** Click **Live Catalog Scan** and **Multiplier Drift Radar**, then click the **`GOOGLc (drift)`** chip and **`THINc (trap)`** chip.
- **Voiceover:**
  > "With zero API keys and zero private keys, Sentinel pulls live Coinbase B20 metadata on Base chain `8453` alongside GeckoTerminal Base pool reserves. On `GOOGLc`, it immediately flags the dividend-adjusted multiplier (`1.000377x`) and normalizes `dexPrice / multiplier`. Clicking `THINc` triggers a `CRITICAL` risk score (`THIN_LIQUIDITY`, `SINGLE_POOL_CONCENTRATION`, `SUPPLY_MISMATCH`) so an agent never walks into a paper-depth trap."

### `0:55 – 1:35` · KKT Optimal Multi-Pool Split & TWAP Simulator (`stock_execution_plan`)
- **Screen:** Focus on the **Execution Split & TWAP Simulator** panel on `GOOGLc`. Click **`$10k`**, **`$25k`**, and **`$50k`** presets while pointing at the inline **SVG 3-Strategy Comparison Bar Chart** and Pool Allocation table.
- **Voiceover:**
  > "New in `v0.2.0` is `stock_execution_plan` — a pure read-only execution planner. Using KKT concavity optimization over constant-product one-sided depths ($dx_i \propto R_i$), it proves and computes exact multi-pool split weights across Aerodrome and Uniswap V3, filtering out sub-`$500` dust pools. On a `$25k` `GOOGLc` clip with a `150 bps` budget, routing `75.2%` to Aerodrome and `24.8%` to Uniswap V3 cuts single-shot slippage from `505 bps` down to `385 bps` (`$301` saved), and recommends a **3-tranche TWAP** (`$8,333` per clip) to bring per-tranche impact down to `132 bps` — saving `$934` (`$933.68`) vs naive single-pool routing, sealed with a deterministic SHA-256 `planDigest`."

### `1:35 – 2:05` · Native x402 v2 Base-USDC Paywall & Open Discovery
- **Screen:** Click **1-Click Compare Matrix**, then click **Inspect Live 402**, and briefly show `/.well-known/x402` and `/openapi.json` tabs.
- **Voiceover:**
  > "Every analytical tool — `stock_inspect`, `stock_compare`, `multiplier_radar`, and `stock_execution_plan` — is monetized natively in **Base USDC (`$0.01–$0.02`)** via **x402 v2** with HTTP `402` challenges before validation, plus `?sample=true` for free deterministic dry runs. `/.well-known/x402` and `/openapi.json` expose full `resources`, `endpoints`, and `x-payment-info` for `x402scan` and autonomous agent discovery."

### `2:05 – 2:25` · 1-Click Streamable HTTP MCP in Claude / Cursor
- **Screen:** Click **Copy Claude MCP**, show the 6-line JSON config (`https://base-stock-sentinel-mcp.yan8925298.workers.dev/mcp`), and wrap up.
- **Voiceover:**
  > "Any MCP client — Claude, Cursor, or custom Base agents — connects over Streamable HTTP in 5 seconds with full read-only MCP tool annotations, zero private keys, and 100% open-source MIT code. Thanks for watching!"

---

## Part 2 — Ready-to-Paste Build-in-Public X Posts (`@buildonbase`)

### Option A — Single High-Signal Launch Post
```text
Shipped Base Stock Sentinel MCP v0.3.0 for @buildonbase Stocks Maxxing! 🛡️📈

100% read-only due-diligence & liquidity routing intelligence for 470+ Coinbase Base B20 tokenized stocks — settled per call in Base USDC via x402 v2:

• Corporate-action multiplier drift radar (dexPrice / multiplier)
• KKT optimal multi-pool split (dx_i ∝ R_i) across Aerodrome & Uniswap V3 + TWAP planner
• Naive vs Split vs TWAP bps/$ savings + SHA-256 digests
• Zero private keys · zero trade execution · Streamable HTTP MCP

Live terminal: https://base-stock-sentinel-mcp.yan8925298.workers.dev
Code (MIT): https://github.com/xgbtxy/base-stock-sentinel-mcp
```

### Option B — 3-Post Technical Thread
```text
1/3 Built Base Stock Sentinel MCP v0.3.0 for @buildonbase Agentic Stock Finance 🛠️

AI agents researching Coinbase B20 tokenized stocks on Base hit two hidden traps:
1. Corporate-action multiplier drift (multiplier != 1 from dividends/splits)
2. Fragmented DEX liquidity across Aerodrome Slipstream & Uniswap V3

Live zero-CDN terminal: https://base-stock-sentinel-mcp.yan8925298.workers.dev

2/3 Core financial engineering in v0.3.0 (`stock_execution_plan` + Settlement Pool Quarantine):
Using KKT concavity optimization on constant-product pool depths (dx_i ∝ R_i), it quarantines unroutable meme-counterparty & dormant ghost-TVL V4 hooks, equalizes marginal output across verified Base USDC/WETH pools (>= $500 TVL), and computes TWAP tranches + SHA-256 planDigest.

3/3 Built 100% read-only & non-custodial (zero private keys, zero trade execution, not investment advice).

Monetized natively in Base USDC ($0.01-$0.02/call) via x402 v2 + Streamable HTTP MCP for Claude, Cursor & autonomous agents.

Try `?sample=true` free or inspect the MIT repo:
https://github.com/xgbtxy/base-stock-sentinel-mcp
```
