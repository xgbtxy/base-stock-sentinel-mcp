# Base Builder Grants (2026 AI Agents & x402 Cohort) — Unified Application Pack

> **Scope:** Single unified Base Builder Grants submission covering both live **Base mainnet (`eip155:8453`) x402 v2 USDC** production MCP servers (`base-stock-sentinel-mcp` + `cf-x402-mcp`), both equipped with native **ERC-8021 / x402 `builder-code`** attribution support.
> **Security Notice:** Zero private keys, zero custody, 100% read-only / stateless developer & onchain analytics services. Only public Base recipient address `0xdd816c84e34e1a4d28480ddd751224abc19be6c9` is referenced.

---

## Step 1: 60-Second Builder Code Activation (Before Submitting the Form)

1. Open **[base.org/builders](https://base.org/builders)** (Base Dashboard) → **Settings → Project Settings → Builder Code** and copy your issued Builder Code (matches `^[a-z0-9_]{1,32}$`, e.g. `bc_xxxxxxxx`).
2. Activate on both Cloudflare Workers (no code change or redeploy required — `wrangler secret put` takes effect immediately):

```bash
# 1. Activate on Base Stock Sentinel MCP
cd base-stock-sentinel-mcp
npx wrangler secret put BASE_BUILDER_CODE
# Paste your Base Builder Code (e.g. bc_xxxxxxxx) and press Enter

# 2. Activate on CF x402 MCP
cd ../cf-x402-mcp
npx wrangler secret put BASE_BUILDER_CODE
# Paste your Base Builder Code (or a second project code) and press Enter
```

3. Verify live ERC-8021 + x402 `builder-code` output in 5 seconds:

```bash
# Verify /health diagnostics (configured: true + Schema 0 & Schema 2 dataSuffix hex)
curl -sS https://base-stock-sentinel-mcp.yan8925298.workers.dev/health
curl -sS https://cf-x402-mcp.yan8925298.workers.dev/health

# Verify /.well-known/x402 discovery manifest includes extensions["builder-code"]
curl -sS https://base-stock-sentinel-mcp.yan8925298.workers.dev/.well-known/x402
curl -sS https://cf-x402-mcp.yan8925298.workers.dev/.well-known/x402

# Verify HTTP 402 challenge & Base64 PAYMENT-REQUIRED header include extensions["builder-code"].info.a
curl -i -sS -X POST https://base-stock-sentinel-mcp.yan8925298.workers.dev/api/stock-inspect
curl -i -sS -X POST https://cf-x402-mcp.yan8925298.workers.dev/api/ci-log-sieve
```

---

## Step 2: Live Base Mainnet x402 Production Asset Matrix

| Production Service | Live URL & MCP Endpoint | Paid Base USDC Tools (`x402 v2`) | Open-Source Repo & Ecosystem Listings |
| :--- | :--- | :--- | :--- |
| **Base Stock Sentinel MCP (`v0.3.0`)** | `https://base-stock-sentinel-mcp.yan8925298.workers.dev`<br>MCP: `.../mcp` · Catalog: `.../api/catalog` | 4 Base B20 tokenized-stock tools:<br>`stock_inspect` (`$0.01`), `stock_compare` (`$0.02`), `multiplier_radar` (`$0.01`), `stock_execution_plan` (`$0.01`) | GitHub: [`xgbtxy/base-stock-sentinel-mcp`](https://github.com/xgbtxy/base-stock-sentinel-mcp)<br>MCP Registry: `io.github.xgbtxy/base-stock-sentinel-mcp`<br>Glama: [`xgbtxy/base-stock-sentinel-mcp`](https://glama.ai/mcp/servers/xgbtxy/base-stock-sentinel-mcp) |
| **CF x402 MCP (`v0.4.2`)** | `https://cf-x402-mcp.yan8925298.workers.dev`<br>MCP: `.../mcp` · Preview: `.../api/poly-signals/preview` | 6 autonomous agent developer tools:<br>`ci_log_sieve` (`$0.01`), `repo_sec_triage` (`$0.02`), `market_edge_feed` (`$0.01`), `web_md_distill` (`$0.01`), `llm_cost_router` (`$0.01`), `x402_endpoint_audit` (`$0.02`) | GitHub: [`xgbtxy/cf-x402-mcp`](https://github.com/xgbtxy/cf-x402-mcp)<br>x402scan: [`9b24c611-...`](https://www.x402scan.com/server/9b24c611-587b-49f1-940c-c8c93b4b8bec)<br>MCP Registry: `io.github.xgbtxy/cf-x402-mcp`<br>Glama: [`xgbtxy/cf-x402-mcp`](https://glama.ai/mcp/servers/xgbtxy/cf-x402-mcp) |

- **Settlement Rail (Both Services):** Official Circle USDC on Base mainnet (`eip155:8453`, asset `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`) via x402 v2 (`exact` scheme, `https://x402.org/facilitator`).
- **Onchain Attribution Standard:** Native **ERC-8021** (`src/erc8021.ts`) supporting both Schema 0 (Canonical Registry, `0x00`) and Schema 2 (Deterministic RFC 8949 CBOR, `0x02`) calldata data suffixes, x402 v2 `extensions["builder-code"]` advertisement with Draft 2020-12 JSON Schema, and resource-server `extension_echo_mismatch` validation before facilitator verification/settlement.

---

## Step 3: Ready-to-Paste English Grant Application Form

Use the copy-paste fields below when applying through **[base.org/builders](https://base.org/builders)** (Base Builder Grants — AI Agents & x402 Track, up to `$5,000`).

### Quick-Paste Field Table

| Form Field | Ready-to-Paste Value |
| :--- | :--- |
| **Project Name** | `Base Stock Sentinel & CF x402 MCP Suite` |
| **Track / Category** | `AI Agents & x402` (secondary: `Tokenized Stocks / DeFi Infrastructure`) |
| **Requested Grant Tier** | `$5,000` (Base Builder Grant + Builder Stack credits & GTM support) |
| **One-Line Summary** | `Two live, zero-key Base mainnet x402 v2 USDC Streamable-HTTP MCP servers (10 pay-per-call AI agent tools covering Coinbase Base B20 tokenized stocks, KKT multi-pool DEX execution planning, and developer/x402 auditing) with native ERC-8021 Builder Code attribution.` |
| **Primary Live URL** | `https://base-stock-sentinel-mcp.yan8925298.workers.dev` |
| **Secondary Live URL** | `https://cf-x402-mcp.yan8925298.workers.dev` |
| **GitHub Repositories** | `https://github.com/xgbtxy/base-stock-sentinel-mcp` and `https://github.com/xgbtxy/cf-x402-mcp` |
| **Demo Video URL** | `https://github.com/xgbtxy/base-stock-sentinel-mcp/releases/download/v0.2.0/base-stock-sentinel-demo.mp4` |
| **Public Base Wallet Address** | `0xdd816c84e34e1a4d28480ddd751224abc19be6c9` |
| **Base Builder Code (ERC-8021)** | `<PASTE YOUR CODE FROM base.org/builders AFTER STEP 1>` |
| **Contact Email / GitHub** | `xgbtxy@users.noreply.github.com` / `https://github.com/xgbtxy` |

---

### Long-Form Copy-Paste Answers

#### 1. What are you building and what problem does it solve?
> AI agents need reliable, metered access to Base-native financial telemetry and developer utilities without human account sign-ups, API keys, or credit card subscriptions. We built and deployed two open-source, stateless **Streamable HTTP MCP + REST** servers on Cloudflare Workers that settle every tool call directly in **Base mainnet USDC (`eip155:8453`)** via **x402 v2**:
>
> 1. **Base Stock Sentinel MCP (`base-stock-sentinel-mcp`, 4 paid tools):** Built natively for **Coinbase Base B20 Tokenized Stocks** (indexing all 490+ Base `8453` equities plus live Aerodrome Slipstream & Uniswap V3/V4 Base DEX pools with automatic DexScreener Base fallback). It solves two real failure modes in agentic stock analytics: (a) normalizing corporate-action multiplier drift (`dexPrice / multiplier` for dividend reinvestments and splits such as `SNDKc 8x` and `GOOGLc`), and (b) computing provably optimal KKT multi-pool execution splits (`dx_i ∝ R_i`) plus automatic TWAP tranching and 0–100 structural liquidity risk scores with SHA-256 attestations.
> 2. **CF x402 MCP (`cf-x402-mcp`, 6 paid tools):** High-frequency machine-to-machine developer utilities — CI log compression (`ci_log_sieve`), static security triage (`repo_sec_triage`), quantitative market edge feed (`market_edge_feed`), SSRF-guarded HTML-to-Markdown distillation (`web_md_distill`), LLM API cost routing (`llm_cost_router`), and a live **x402 compliance auditor** (`x402_endpoint_audit`) that scores any public x402 server (`0–100`, grade `A–F`) on `/.well-known/x402`, OpenAPI 3.1 `x-payment-info`, HTTP `402` + `PAYMENT-REQUIRED` headers, and CORS.
>
> Both servers are 100% non-custodial, hold zero private keys, expose interactive zero-CDN browser playgrounds at `GET /`, and support free `?sample=true` evaluation so developers and agents can verify schemas before spending USDC.

#### 2. How do you integrate Base, x402, and ERC-8021 Builder Codes?
> - **Base Mainnet x402 v2 Settlement:** All 10 paid REST routes and both `/mcp` endpoints enforce strict HTTP `402 Payment Required` with Base64 `PAYMENT-REQUIRED` headers (`x402Version: 2`, `scheme: "exact"`, `network: "eip155:8453"`, Circle USDC `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`) before request body validation, settling only after a verified `200` tool result.
> - **Native ERC-8021 & x402 `builder-code` Extension (`src/erc8021.ts`):** Both repos implement zero-dependency ERC-8021 Schema 0 (canonical registry) and Schema 2 (deterministic RFC 8949 CBOR) `dataSuffix` encoding/decoding verified against the official `wevm/ox` and `x402-foundation/x402` test vectors. When `BASE_BUILDER_CODE` is configured via Cloudflare Workers Secrets, both servers advertise `extensions["builder-code"]` (with Draft 2020-12 JSON Schema) in every `402` challenge and `/.well-known/x402` manifest, enforce resource-server `extension_echo_mismatch` checks before facilitator verification/settlement, and publish deterministic Schema 0 & Schema 2 `dataSuffix` diagnostics on `/health`.
> - **Base B20 & DEX Telemetry:** `base-stock-sentinel-mcp` queries live Coinbase Base `8453` B20 protocol contracts (`policy_registry_address`, `token_supply_manager_address`, `token_factory_address`), Aerodrome Slipstream, and Uniswap V3/V4 pools directly on Base.

#### 3. Proof of Execution & Ecosystem Traction
> Both products are already live in production, open-source (MIT), CI-verified, and listed across major MCP & x402 discovery registries:
> - **Live Production Workers:** `https://base-stock-sentinel-mcp.yan8925298.workers.dev` and `https://cf-x402-mcp.yan8925298.workers.dev`
> - **Official MCP Registry:** Both published as active servers (`io.github.xgbtxy/base-stock-sentinel-mcp` and `io.github.xgbtxy/cf-x402-mcp`).
> - **Glama & x402scan Directories:** Indexed on Glama (`xgbtxy/base-stock-sentinel-mcp`, `xgbtxy/cf-x402-mcp`) and x402scan (`cf-x402-mcp` live server listing), with open ecosystem directory submissions across `x402-foundation/x402`, `gold-402`, and `awesome-remote-mcp-servers`.
> - **Automated Verification:** Full TypeScript strict checks + Vitest suites covering core analytics, SSRF guards, MCP JSON-RPC gating, x402 settlement semantics, and byte-exact ERC-8021 Schema 0 & Schema 2 test vectors.

#### 4. How will you use the $5,000 Base Builder Grant & GTM support?
> We are seeking both **Go-To-Market amplification** (Base ecosystem spotlights, x402/MCP builder directory distribution, and Base App / agent SDK integration feedback) and **up to $5,000 in milestone-driven funding** to scale autonomous Base USDC volume over the next 8 weeks:
> 1. **Weeks 1–2 ($1,500) — Production Facilitator & Onchain Attribution Telemetry:** Wire live CDP/Base mainnet x402 facilitator settlement analytics with ERC-8021 Schema 2 indexing and publish a public Base x402 Agent Attribution Dashboard.
> 2. **Weeks 3–5 ($2,000) — Deeper Base DeFi & B20 Coverage:** Add Base onchain RPC reserve verification, historical B20 corporate-action multiplier diff logs, and automated `x402_endpoint_audit` ERC-8021 compliance checks for Base builders.
> 3. **Weeks 6–8 ($1,500) — Agent SDK Templates & Developer Distribution:** Ship open-source TypeScript & Python agent starter kits (`@x402/extensions/builder-code` client echo + MCP tool calls) and onboard third-party autonomous trading & developer agents to Base x402 micropayments.
