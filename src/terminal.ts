// Zero-CDN dark-theme Interactive Base B20 Stock Sentinel Terminal + Accept content negotiation.

import { READ_ONLY_DISCLAIMER } from "./core/types.js";
import { PRICES, SERVICE_VERSION, TOOL_DESCRIPTIONS, type PaidTool } from "./tools.js";
import { isFreeDryRun, isValidAddress, PLACEHOLDER_PAY_TO, type X402Env } from "./x402.js";

const TOOL_API_PATHS: Record<PaidTool, string> = {
  stock_inspect: "/api/stock-inspect",
  stock_compare: "/api/stock-compare",
  multiplier_radar: "/api/multiplier-radar",
  stock_execution_plan: "/api/stock-execution-plan",
};

/**
 * RFC-compliant Accept header negotiation for GET /:
 * Returns true ONLY when the client explicitly asks for text/html (q > 0)
 * and does not prioritize application/json over text/html.
 */
export function prefersHtml(request: Request): boolean {
  if (request.method !== "GET") return false;
  const accept = request.headers.get("accept");
  if (!accept || !/text\/html/i.test(accept)) return false;

  let htmlQ = -1;
  let htmlIdx = Number.POSITIVE_INFINITY;
  let jsonQ = -1;
  let jsonIdx = Number.POSITIVE_INFINITY;

  const parts = accept.split(",");
  for (let i = 0; i < parts.length; i++) {
    const raw = parts[i].trim();
    if (!raw) continue;
    const [rawType, ...params] = raw.split(";");
    const mime = rawType.trim().toLowerCase();
    let q = 1;
    for (const p of params) {
      const m = p.trim().match(/^q\s*=\s*([0-9.]+)$/i);
      if (m) {
        const parsed = Number.parseFloat(m[1]);
        if (Number.isFinite(parsed)) q = Math.max(0, Math.min(1, parsed));
      }
    }
    if (mime === "text/html") {
      if (q > htmlQ) {
        htmlQ = q;
        htmlIdx = i;
      }
    } else if (mime === "application/json") {
      if (q > jsonQ) {
        jsonQ = q;
        jsonIdx = i;
      }
    }
  }

  if (htmlQ <= 0) return false;
  if (jsonQ > htmlQ) return false;
  if (jsonQ === htmlQ && jsonIdx < htmlIdx) return false;
  return true;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function renderTerminalHtml(origin: string, env: X402Env): string {
  const safeOrigin = origin.replace(/\/$/, "");
  const network = env.NETWORK || "eip155:8453";
  const payTo = isValidAddress(env.PAY_TO) ? env.PAY_TO : PLACEHOLDER_PAY_TO;
  const dryRun = isFreeDryRun(env);

  const claudeConfig = JSON.stringify(
    {
      mcpServers: {
        "base-stock-sentinel-mcp": {
          type: "http",
          url: `${safeOrigin}/mcp`,
        },
      },
    },
    null,
    2,
  );

  const cursorConfig = JSON.stringify(
    {
      mcpServers: {
        "base-stock-sentinel-mcp": {
          url: `${safeOrigin}/mcp`,
        },
      },
    },
    null,
    2,
  );

  const toolCards = (Object.keys(PRICES) as PaidTool[])
    .map(
      (name) => `
      <div class="tool-card">
        <div class="tool-top">
          <strong>${escapeHtml(name)}</strong>
          <span class="badge-price">$${escapeHtml(PRICES[name])} USDC</span>
        </div>
        <div class="tool-route">POST ${escapeHtml(TOOL_API_PATHS[name])}</div>
        <p class="tool-desc">${escapeHtml(TOOL_DESCRIPTIONS[name])}</p>
      </div>`,
    )
    .join("");

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Base B20 Stock Sentinel Terminal · v${escapeHtml(SERVICE_VERSION)}</title>
<style>
  :root {
    --bg: #070b12;
    --panel: #0f1623;
    --panel-2: #131d2e;
    --border: #1e2d45;
    --text: #e6edf7;
    --muted: #8fa3bf;
    --base: #0052ff;
    --base-soft: #3b82f6;
    --ok: #22c55e;
    --warn: #f59e0b;
    --bad: #ef4444;
    --mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    --sans: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
  }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--text); font-family: var(--sans); line-height: 1.45; }
  a { color: #7cb0ff; text-decoration: none; }
  a:hover { text-decoration: underline; }
  .wrap { max-width: 1180px; margin: 0 auto; padding: 20px 16px 48px; }
  .hero { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: flex-start; gap: 16px; border-bottom: 1px solid var(--border); padding-bottom: 16px; margin-bottom: 16px; }
  .brand { display: flex; align-items: center; gap: 12px; }
  .logo { width: 42px; height: 42px; border-radius: 10px; background: linear-gradient(135deg, #0052ff, #0ea5e9); display: grid; place-items: center; font-family: var(--mono); font-weight: 800; color: #fff; font-size: 15px; }
  h1 { margin: 0; font-size: 21px; letter-spacing: -0.02em; }
  .sub { margin: 3px 0 0; color: var(--muted); font-size: 13px; }
  .meta-pills { display: flex; flex-wrap: wrap; gap: 8px; }
  .pill { font-family: var(--mono); font-size: 11px; padding: 4px 9px; border-radius: 999px; background: var(--panel); border: 1px solid var(--border); color: #b9d2ff; }
  .disclaimer { background: rgba(0, 82, 255, 0.09); border: 1px solid rgba(59, 130, 246, 0.35); border-radius: 10px; padding: 10px 14px; font-size: 12px; color: #c7dcff; margin-bottom: 18px; }
  .toolbar { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; background: var(--panel); border: 1px solid var(--border); border-radius: 12px; padding: 12px; margin-bottom: 18px; }
  input[type="text"], input[type="number"] { background: #09101c; border: 1px solid var(--border); color: var(--text); border-radius: 8px; padding: 8px 11px; font-family: var(--mono); font-size: 13px; }
  input[type="text"] { width: 230px; }
  input[type="number"] { width: 92px; }
  button { cursor: pointer; border-radius: 8px; border: 1px solid var(--border); background: var(--panel-2); color: var(--text); padding: 8px 12px; font-size: 12px; font-weight: 600; transition: border-color 0.15s, background 0.15s; }
  button:hover { border-color: var(--base-soft); background: #192840; }
  button.primary { background: var(--base); border-color: #2c70ff; color: #fff; }
  button.primary:hover { background: #1a64ff; }
  button.chip { font-family: var(--mono); padding: 6px 10px; font-size: 12px; }
  button.chip.active { border-color: #3b82f6; background: rgba(0, 82, 255, 0.25); color: #fff; }
  button.chip.trap { border-color: rgba(239, 68, 68, 0.5); color: #fca5a5; }
  .grid { display: grid; grid-template-columns: 1.35fr 1fr; gap: 16px; }
  @media (max-width: 900px) { .grid { grid-template-columns: 1fr; } }
  .panel { background: var(--panel); border: 1px solid var(--border); border-radius: 12px; padding: 14px; margin-bottom: 16px; }
  .panel h2 { margin: 0 0 10px; font-size: 14px; text-transform: uppercase; letter-spacing: 0.06em; color: #9fc2ff; display: flex; justify-content: space-between; align-items: center; }
  .kpis { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-bottom: 12px; }
  @media (max-width: 600px) { .kpis { grid-template-columns: repeat(2, 1fr); } }
  .kpi { background: #0a111d; border: 1px solid var(--border); border-radius: 8px; padding: 9px 10px; }
  .kpi .lbl { font-size: 11px; color: var(--muted); }
  .kpi .val { font-family: var(--mono); font-size: 15px; font-weight: 700; margin-top: 2px; }
  .risk-LOW { color: var(--ok); }
  .risk-MEDIUM { color: var(--warn); }
  .risk-HIGH { color: #fb923c; }
  .risk-CRITICAL { color: var(--bad); }
  .tags { display: flex; flex-wrap: wrap; gap: 6px; margin: 8px 0; }
  .tag { font-family: var(--mono); font-size: 11px; padding: 2px 8px; border-radius: 6px; background: rgba(245, 158, 11, 0.14); border: 1px solid rgba(245, 158, 11, 0.4); color: #fcd34d; }
  .tag.ok { background: rgba(34, 197, 94, 0.14); border-color: rgba(34, 197, 94, 0.4); color: #86efac; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; }
  th, td { text-align: left; padding: 7px 6px; border-bottom: 1px solid var(--border); font-family: var(--mono); }
  th { color: var(--muted); font-weight: 600; font-size: 11px; }
  pre { background: #070c14; border: 1px solid var(--border); border-radius: 8px; padding: 10px; overflow-x: auto; font-family: var(--mono); font-size: 11.5px; color: #c7e0ff; margin: 8px 0 0; max-height: 290px; }
  .tools-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 16px; }
  @media (max-width: 960px) { .tools-grid { grid-template-columns: repeat(2, 1fr); } }
  @media (max-width: 560px) { .tools-grid { grid-template-columns: 1fr; } }
  .tool-card { background: var(--panel); border: 1px solid var(--border); border-radius: 10px; padding: 12px; }
  .tool-top { display: flex; justify-content: space-between; align-items: center; font-family: var(--mono); font-size: 13px; }
  .badge-price { background: rgba(0, 82, 255, 0.18); border: 1px solid rgba(59, 130, 246, 0.5); color: #93c5fd; padding: 2px 7px; border-radius: 999px; font-size: 11px; }
  .tool-route { font-family: var(--mono); font-size: 11px; color: #7dd3fc; margin-top: 4px; }
  .tool-desc { font-size: 12px; color: var(--muted); margin: 6px 0 0; }
  .status { font-family: var(--mono); font-size: 11.5px; color: var(--muted); }
  .svg-box { background: #09101c; border: 1px solid var(--border); border-radius: 8px; padding: 10px; margin: 10px 0; }
  .footer-links { display: flex; flex-wrap: wrap; gap: 14px; font-family: var(--mono); font-size: 12px; color: var(--muted); margin-top: 10px; }
</style>
</head>
<body>
<div class="wrap">
  <header class="hero">
    <div class="brand">
      <div class="logo">B20</div>
      <div>
        <h1>Base B20 Stock Sentinel Terminal</h1>
        <p class="sub">Autonomous tokenized-stock due diligence, corporate-action multiplier drift &amp; Base DEX liquidity routing (x402 v2 + MCP)</p>
      </div>
    </div>
    <div class="meta-pills">
      <span class="pill">v${escapeHtml(SERVICE_VERSION)}</span>
      <span class="pill">${escapeHtml(network)}</span>
      <span class="pill">USDC x402 v2</span>
      <span class="pill">${dryRun ? "DRY_RUN: FREE" : "PAYWALL: ACTIVE"}</span>
    </div>
  </header>

  <div class="disclaimer">
    <strong>Compliance Notice:</strong> ${escapeHtml(READ_ONLY_DISCLAIMER)}
    &nbsp;|&nbsp; Recipient: <code>${escapeHtml(payTo)}</code>
  </div>

  <section class="tools-grid">${toolCards}</section>

  <section class="toolbar">
    <input id="tickerInput" type="text" value="GOOGLc" placeholder="Ticker (GOOGLc) or 0x..." />
    <button class="primary" id="btnInspect">Inspect Stock ($0)</button>
    <button class="chip" data-ticker="NVDAc">NVDAc (drift)</button>
    <button class="chip" data-ticker="GOOGLc">GOOGLc (drift)</button>
    <button class="chip" data-ticker="METAc">METAc</button>
    <button class="chip" data-ticker="AAPLc">AAPLc</button>
    <button class="chip" data-ticker="SNDKc">SNDKc (8x)</button>
    <button class="chip trap" data-ticker="THINc">THINc (trap)</button>
    <button id="btnCatalogLive">Live Catalog Scan</button>
    <button id="btnRadar">Multiplier Drift Radar</button>
    <button id="btnCompare">1-Click Compare Matrix</button>
    <button id="btn402">Inspect Live 402</button>
    <label class="status" style="margin-left:auto;display:inline-flex;align-items:center;gap:5px;cursor:pointer;">
      <input id="liveModeToggle" type="checkbox" checked /> Live Base Mainnet
    </label>
  </section>

  <div class="grid">
    <div>
      <div class="panel">
        <h2>
          <span>Stock Due-Diligence &amp; 3-Tier Slippage</span>
          <span id="inspectStatus" class="status">Ready</span>
        </h2>
        <div id="kpiGrid" class="kpis"></div>
        <div id="riskTags" class="tags"></div>
        <div id="slippageSvg" class="svg-box"></div>
        <div id="poolTableWrap"></div>
        <p id="digestLine" class="status" style="margin-top:8px;"></p>
      </div>

      <div class="panel">
        <h2>
          <span>Execution Split &amp; TWAP Simulator</span>
          <span id="execStatus" class="status">Ready</span>
        </h2>
        <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-bottom:10px;">
          <span class="status">Clip Preset:</span>
          <button class="chip exec-preset" data-clip="10000">$10k</button>
          <button class="chip exec-preset active" data-clip="25000">$25k</button>
          <button class="chip exec-preset" data-clip="50000">$50k</button>
          <span class="status" style="margin-left:4px;">Max Bps:</span>
          <input id="execMaxBps" type="number" min="10" max="1000" step="10" value="150" aria-label="Max slippage bps" />
          <button class="primary" id="btnExecSim">Simulate Split ($0)</button>
        </div>
        <div id="execKpiGrid" class="kpis"></div>
        <div id="execCompareSvg" class="svg-box"></div>
        <div id="execAllocWrap"></div>
        <p id="execAdvisoryLine" class="status" style="margin-top:8px;"></p>
      </div>

      <div class="panel">
        <h2>
          <span>Compare Matrix &amp; Routing Rank</span>
          <span id="compareStatus" class="status">Click "1-Click Compare Matrix"</span>
        </h2>
        <div id="compareWrap"></div>
      </div>
    </div>

    <div>
      <div class="panel">
        <h2>
          <span>Live B20 Catalog &amp; Multiplier Radar</span>
          <span id="catalogStatus" class="status">Idle</span>
        </h2>
        <div id="catalogWrap"></div>
      </div>

      <div class="panel">
        <h2>
          <span>x402 v2 Challenge &amp; MCP Config</span>
          <span class="status">Zero-key Streamable HTTP</span>
        </h2>
        <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px;">
          <button id="btnCopyClaude">Copy Claude MCP</button>
          <button id="btnCopyCursor">Copy Cursor MCP</button>
          <button id="btnCopyCurl">Copy 402 curl</button>
        </div>
        <pre id="configOutput">${escapeHtml(claudeConfig)}</pre>
      </div>
    </div>
  </div>

  <footer class="footer-links">
    <a href="/api/catalog">/api/catalog</a>
    <a href="/.well-known/x402">/.well-known/x402</a>
    <a href="/openapi.json">/openapi.json</a>
    <a href="/llms.txt">/llms.txt</a>
    <a href="/health">/health</a>
    <a href="https://glama.ai/mcp/connectors/io.github.xgbtxy/base-stock-sentinel-mcp" target="_blank" rel="noopener">Glama MCP Connector</a>
    <span>MCP: <code>POST ${escapeHtml(safeOrigin)}/mcp</code></span>
  </footer>
</div>

<script>
(function () {
  const ORIGIN = ${JSON.stringify(safeOrigin)};
  const CLAUDE_CFG = ${JSON.stringify(claudeConfig)};
  const CURSOR_CFG = ${JSON.stringify(cursorConfig)};
  const CURL_402 = "curl -i -sS -X POST \\"" + ORIGIN + "/api/stock-inspect\\" -H \\"Content-Type: application/json\\" -d '{\\"query\\":\\"GOOGLc\\"}'";

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  const fmtUsd = (n) => "$" + Number(n || 0).toLocaleString("en-US", { maximumFractionDigits: 2 });

  function renderSlippageSvg(slippage) {
    const tiers = (slippage && slippage.tiers) || [];
    if (!tiers.length) return "<div class='status'>No pool depth data available.</div>";
    const maxPct = Math.max(5, ...tiers.map((t) => Number(t.slippagePct || 0)));
    const barW = 320;
    const rows = tiers.map((t, i) => {
      const pct = Number(t.slippagePct || 0);
      const w = Math.max(4, Math.min(barW, Math.round((pct / maxPct) * barW)));
      const y = 18 + i * 36;
      const color = pct <= 1.5 ? "#22c55e" : pct <= 5 ? "#f59e0b" : "#ef4444";
      return (
        "<text x='6' y='" + (y + 15) + "' fill='#cbd5e1' font-size='12' font-family='monospace'>$" + t.tradeSizeUsd.toLocaleString() + "</text>" +
        "<rect x='84' y='" + y + "' width='" + barW + "' height='20' rx='4' fill='#152236'/>" +
        "<rect x='84' y='" + y + "' width='" + w + "' height='20' rx='4' fill='" + color + "'/>" +
        "<text x='" + (92 + barW) + "' y='" + (y + 15) + "' fill='#e2e8f0' font-size='12' font-family='monospace'>" + pct.toFixed(2) + "% (" + t.slippageBps + " bps)</text>"
      );
    }).join("");
    const safeX = 84 + Math.min(barW, Math.round((1.5 / maxPct) * barW));
    return (
      "<div class='status' style='margin-bottom:6px;'>3-Tier Constant-Product Exit Slippage Curve (Safe cap &lt;= 1.5%: <strong>" + fmtUsd(slippage.maxSafeTradeUsd) + "</strong>)</div>" +
      "<svg viewBox='0 0 560 132' width='100%' height='132' role='img' aria-label='3-tier slippage bar chart'>" +
      rows +
      "<line x1='" + safeX + "' y1='10' x2='" + safeX + "' y2='122' stroke='#38bdf8' stroke-dasharray='4 3' stroke-width='1.5'/>" +
      "<text x='" + (safeX + 4) + "' y='12' fill='#38bdf8' font-size='10' font-family='monospace'>1.5% cap</text>" +
      "</svg>"
    );
  }

  function renderInspect(d) {
    $("inspectStatus").textContent = d.token.symbol + " · " + d.dataSource;
    const riskCls = "risk-" + d.risk.level;
    $("kpiGrid").innerHTML = [
      ["DEX Price", "$" + Number(d.pricing.dexPriceUsd).toFixed(2)],
      ["Multiplier Equiv.", "$" + Number(d.pricing.underlyingEquivalentUsd).toFixed(2) + " (" + Number(d.pricing.multiplier).toFixed(4) + "x)"],
      ["Drift / Spread", d.pricing.multiplierDriftBps + " bps / " + d.liquidity.crossPoolSpreadBps + " bps"],
      ["Base DEX TVL", fmtUsd(d.liquidity.totalLiquidityUsd)],
      ["Max Safe Trade", fmtUsd(d.slippage.maxSafeTradeUsd)],
      ["Risk Score", "<span class='" + riskCls + "'>" + d.risk.score + "/100 (" + d.risk.level + ")</span>"]
    ].map((pair) => "<div class='kpi'><div class='lbl'>" + pair[0] + "</div><div class='val'>" + pair[1] + "</div></div>").join("");

    const baseTags = d.risk.tags && d.risk.tags.length
      ? d.risk.tags.map((t) => "<span class='tag'>" + esc(t) + "</span>").join("")
      : "<span class='tag ok'>NO_CRITICAL_FLAGS</span>";
    const quarBadge = Number(d.liquidity.quarantinedPoolCount || 0) > 0
      ? "<span class='tag ok'>QUARANTINED_" + Number(d.liquidity.quarantinedPoolCount) + "_EXOTIC_OR_GHOST_POOLS</span>"
      : "";
    $("riskTags").innerHTML = baseTags + quarBadge;
    $("slippageSvg").innerHTML = renderSlippageSvg(d.slippage);

    const rows = (d.pools || []).map((p) => (
      "<tr><td>" + esc(p.name) + "</td><td>" + esc(p.dex) + "</td><td>$" + Number(p.tokenPriceUsd).toFixed(2) + "</td><td>" + fmtUsd(p.reserveUsd) + "</td><td>" + fmtUsd(p.volume24hUsd) + "</td><td>" + p.buys24h + "/" + p.sells24h + "</td></tr>"
    )).join("");
    $("poolTableWrap").innerHTML = "<table><thead><tr><th>Pool</th><th>DEX</th><th>Price</th><th>TVL</th><th>24h Vol</th><th>B/S</th></tr></thead><tbody>" + (rows || "<tr><td colspan='6'>No pools</td></tr>") + "</tbody></table>";
    $("digestLine").textContent = "Route: " + d.routing.note + " | SHA-256: " + d.decisionDigest.slice(0, 20) + "...";
  }

  let currentClipUsd = 25000;

  function renderExecCompareSvg(plan) {
    if (!plan || !plan.strategies) return "<div class='status'>No execution plan available.</div>";
    const s = plan.strategies;
    const budgetBps = Number((plan.orderParams && plan.orderParams.maxSlippageBps) || 150);
    const items = [
      { label: "Naive 1-Pool", bps: Number(s.naiveSinglePool.slippageBps || 0), usd: Number(s.naiveSinglePool.estimatedSlippageUsd || 0), ok: !!s.naiveSinglePool.withinBudget },
      { label: "KKT Split", bps: Number(s.optimalMultiPoolSplit.slippageBps || 0), usd: Number(s.optimalMultiPoolSplit.estimatedSlippageUsd || 0), ok: !!s.optimalMultiPoolSplit.withinBudget },
      { label: "Split + TWAP", bps: Number(s.twapPlan.perTrancheSlippageBps || 0), usd: Number(s.twapPlan.estimatedTotalSlippageUsd || 0), ok: !!s.twapPlan.withinBudget }
    ];
    const maxBps = Math.max(budgetBps * 1.25, ...items.map((x) => x.bps), 50);
    const barW = 285;
    const rows = items.map((it, i) => {
      const w = Math.max(4, Math.min(barW, Math.round((it.bps / maxBps) * barW)));
      const y = 20 + i * 36;
      const color = !plan.executable ? "#ef4444" : it.ok ? "#22c55e" : it.bps <= budgetBps * 2 ? "#f59e0b" : "#ef4444";
      return (
        "<text x='6' y='" + (y + 15) + "' fill='#cbd5e1' font-size='11.5' font-family='monospace'>" + esc(it.label) + "</text>" +
        "<rect x='100' y='" + y + "' width='" + barW + "' height='20' rx='4' fill='#152236'/>" +
        "<rect x='100' y='" + y + "' width='" + w + "' height='20' rx='4' fill='" + color + "'/>" +
        "<text x='" + (108 + barW) + "' y='" + (y + 15) + "' fill='#e2e8f0' font-size='11.5' font-family='monospace'>" + it.bps.toFixed(1) + " bps (" + fmtUsd(it.usd) + ")</text>"
      );
    }).join("");
    const budgetX = 100 + Math.min(barW, Math.round((budgetBps / maxBps) * barW));
    return (
      "<div class='status' style='margin-bottom:6px;'>Naive Single-Pool vs KKT Optimal Multi-Pool Split vs TWAP (" + fmtUsd(plan.orderParams.clipUsd) + " clip · budget &lt;= " + budgetBps + " bps)</div>" +
      "<svg viewBox='0 0 560 132' width='100%' height='132' role='img' aria-label='Execution strategy slippage comparison bar chart'>" +
      rows +
      "<line x1='" + budgetX + "' y1='12' x2='" + budgetX + "' y2='124' stroke='#38bdf8' stroke-dasharray='4 3' stroke-width='1.5'/>" +
      "<text x='" + Math.min(480, budgetX + 4) + "' y='13' fill='#38bdf8' font-size='10' font-family='monospace'>" + budgetBps + " bps</text>" +
      "</svg>"
    );
  }

  function renderExecPlan(plan) {
    $("execStatus").textContent = plan.token.symbol + " · $" + Number(plan.orderParams.clipUsd).toLocaleString() + " · " + plan.executionRegime;
    const sav = plan.strategies.savings;
    const tw = plan.strategies.twapPlan;
    const regimeCls = plan.executionRegime === "SINGLE_CLIP_OPTIMAL" ? "risk-LOW" : plan.executionRegime === "TWAP_REQUIRED" ? "risk-MEDIUM" : "risk-CRITICAL";
    $("execKpiGrid").innerHTML = [
      ["Execution Regime", "<span class='" + regimeCls + "'>" + esc(plan.executionRegime) + "</span>"],
      ["Split vs Naive Saved", sav.splitVsNaiveBps.toFixed(1) + " bps (" + fmtUsd(sav.splitVsNaiveUsd) + ")"],
      ["TWAP Schedule", !plan.executable ? "N/A (No Liquidity)" : tw.recommended ? tw.trancheCount + "x " + fmtUsd(tw.trancheClipUsd) + " (" + tw.perTrancheSlippageBps.toFixed(1) + " bps)" : "1-Shot (" + plan.strategies.optimalMultiPoolSplit.slippageBps.toFixed(1) + " bps)"]
    ].map((pair) => "<div class='kpi'><div class='lbl'>" + pair[0] + "</div><div class='val'>" + pair[1] + "</div></div>").join("");

    $("execCompareSvg").innerHTML = renderExecCompareSvg(plan);

    const rows = (plan.allocations || []).map((a) => (
      "<tr><td>" + esc(a.poolName) + "</td><td>" + esc(a.dex) + "</td><td>" + fmtUsd(a.oneSidedDepthUsd) + "</td><td>" + Number(a.weightPct).toFixed(1) + "%</td><td>" + fmtUsd(a.allocationUsd) + "</td><td>" + fmtUsd(a.trancheAllocationUsd) + "</td><td>" + Number(a.poolSlippageBps).toFixed(1) + " bps</td></tr>"
    )).join("");
    $("execAllocWrap").innerHTML = "<table><thead><tr><th>Pool</th><th>DEX</th><th>1-Side Depth</th><th>Weight</th><th>Full Clip</th><th>Tranche</th><th>Split Bps</th></tr></thead><tbody>" + (rows || "<tr><td colspan='7'>No routable pools (&gt;= $500 TVL)</td></tr>") + "</tbody></table>";
    const lf = plan.liquidityFilter || {};
    const exclNote = Number(lf.filteredExoticOrGhostPoolCount || 0) > 0
      ? " | Quarantined " + Number(lf.filteredExoticOrGhostPoolCount) + " exotic/ghost pool(s)"
      : "";
    $("execAdvisoryLine").textContent = plan.multiplierAdvisory.advisory + exclNote + " | planDigest: " + plan.planDigest.slice(0, 20) + "...";
  }

  function isLiveMode() {
    const el = $("liveModeToggle");
    return !el || !!el.checked;
  }

  async function runExecutionPlan(clipOverride) {
    if (typeof clipOverride === "number" && clipOverride >= 100) {
      currentClipUsd = clipOverride;
      document.querySelectorAll("button.exec-preset[data-clip]").forEach((b) => {
        b.classList.toggle("active", Number(b.getAttribute("data-clip")) === currentClipUsd);
      });
    }
    const q = $("tickerInput").value.trim() || "GOOGLc";
    const rawBps = Number($("execMaxBps").value || 150);
    const maxBps = Math.max(10, Math.min(1000, Number.isFinite(rawBps) ? rawBps : 150));
    $("execMaxBps").value = String(maxBps);
    $("execStatus").textContent = "Simulating $" + currentClipUsd.toLocaleString() + " on " + q + "...";
    try {
      const r = await fetch("/api/stock-execution-plan?sample=true", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query: q, clip_usd: currentClipUsd, max_slippage_bps: maxBps, demo: !isLiveMode() })
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "HTTP " + r.status);
      renderExecPlan(j);
    } catch (e) {
      $("execStatus").textContent = "Error: " + e.message;
      $("execKpiGrid").innerHTML = "";
      $("execCompareSvg").innerHTML = "<div class='status' style='color:#fca5a5;'>" + esc(e.message) + "</div>";
      $("execAllocWrap").innerHTML = "";
      $("execAdvisoryLine").textContent = "";
    }
  }

  async function inspectTicker(q) {
    $("tickerInput").value = q;
    $("inspectStatus").textContent = "Inspecting " + q + "...";
    runExecutionPlan();
    try {
      const r = await fetch("/api/stock-inspect?sample=true", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query: q, demo: !isLiveMode() })
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "HTTP " + r.status);
      renderInspect(j);
    } catch (e) {
      $("inspectStatus").textContent = "Error: " + e.message;
      $("kpiGrid").innerHTML = "";
      $("riskTags").innerHTML = "<span class='tag' style='border-color:rgba(239,68,68,0.5);color:#fca5a5;'>LOOKUP_ERROR</span>";
      $("slippageSvg").innerHTML = "<div class='status' style='color:#fca5a5;'>" + esc(e.message) + "</div>";
      $("poolTableWrap").innerHTML = "";
      $("digestLine").textContent = "";
    }
  }

  let catalogPanelView = "radar";
  let comparePanelLoaded = false;

  async function loadCatalog(demo) {
    catalogPanelView = "catalog";
    $("catalogStatus").textContent = demo ? "Loading fixture catalog..." : "Scanning live Coinbase B20...";
    try {
      const r = await fetch(demo ? "/api/catalog?demo=1" : "/api/catalog");
      const j = await r.json();
      $("catalogStatus").textContent = j.total + " tokens (" + j.adjustedCount + " drift · " + j.dataSource + ")";
      const list = (j.tokens || []).slice(0, 16).map((t) => (
        "<tr><td><a href='#' data-pick='" + esc(t.symbol) + "'>" + esc(t.symbol) + "</a></td><td>" + esc(t.name.slice(0, 22)) + "</td><td>" + Number(t.multiplier).toFixed(5) + "</td><td>" + (t.multiplierDriftBps > 0 ? "<span class='risk-MEDIUM'>" + t.multiplierDriftBps + " bps</span>" : "0") + "</td></tr>"
      )).join("");
      $("catalogWrap").innerHTML = "<table><thead><tr><th>Symbol</th><th>Name</th><th>Mult</th><th>Drift</th></tr></thead><tbody>" + list + "</tbody></table>";
      $("catalogWrap").querySelectorAll("a[data-pick]").forEach((a) => {
        a.addEventListener("click", (ev) => { ev.preventDefault(); inspectTicker(a.getAttribute("data-pick")); });
      });
    } catch (e) {
      $("catalogStatus").textContent = "Error: " + e.message;
    }
  }

  async function runRadar() {
    catalogPanelView = "radar";
    const demo = !isLiveMode();
    $("catalogStatus").textContent = demo ? "Running Fixture Multiplier Radar..." : "Running Live Multiplier Radar...";
    try {
      const r = await fetch(demo ? "/api/catalog?demo=1&only_adjusted=true" : "/api/catalog?only_adjusted=true");
      const j = await r.json();
      if (!r.ok || !Array.isArray(j.tokens)) throw new Error(j.error || "HTTP " + r.status);
      $("catalogStatus").textContent = j.adjustedCount + "/" + j.total + " adjusted · max " + j.maxDriftBps + " bps (" + j.dataSource + ")";
      const rows = (j.tokens || []).map((t) => (
        "<tr><td><a href='#' data-pick='" + esc(t.symbol) + "'>" + esc(t.symbol) + "</a></td><td>" + esc(t.corporateActionClass) + "</td><td>" + Number(t.multiplier).toFixed(6) + "</td><td class='risk-MEDIUM'>" + t.multiplierDriftBps + " bps</td></tr>"
      )).join("");
      $("catalogWrap").innerHTML = "<table><thead><tr><th>Symbol</th><th>Action</th><th>Multiplier</th><th>Drift</th></tr></thead><tbody>" + rows + "</tbody></table>";
      $("catalogWrap").querySelectorAll("a[data-pick]").forEach((a) => {
        a.addEventListener("click", (ev) => { ev.preventDefault(); inspectTicker(a.getAttribute("data-pick")); });
      });
    } catch (e) {
      $("catalogStatus").textContent = "Error: " + e.message;
    }
  }

  async function runCompare() {
    comparePanelLoaded = true;
    const live = isLiveMode();
    const cohort = live ? ["NVDAc", "GOOGLc", "METAc", "SNDKc"] : ["NVDAc", "GOOGLc", "MSTRc", "THINc"];
    $("compareStatus").textContent = "Comparing " + cohort.join(", ") + " (" + (live ? "live" : "fixture") + ")...";
    try {
      const r = await fetch("/api/stock-compare?sample=true", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ queries: cohort, demo: !live })
      });
      const j = await r.json();
      $("compareStatus").textContent = j.recommendedRoute ? "Best: " + j.recommendedRoute.symbol : "NO SAFE PICK";
      const rows = (j.ranked || []).map((e) => (
        "<tr><td>#" + e.rank + "</td><td>" + esc(e.symbol) + "</td><td>" + fmtUsd(e.totalLiquidityUsd) + "</td><td>" + e.crossPoolSpreadBps + " bps</td><td>" + fmtUsd(e.maxSafeTradeUsd) + "</td><td class='risk-" + e.riskLevel + "'>" + e.riskScore + " (" + e.riskLevel + ")</td></tr>"
      )).join("");
      $("compareWrap").innerHTML =
        "<table><thead><tr><th>Rank</th><th>Stock</th><th>TVL</th><th>Spread</th><th>Safe Cap</th><th>Risk</th></tr></thead><tbody>" + rows + "</tbody></table>" +
        "<p class='status' style='margin-top:8px;'>Warning: <strong>" + esc(j.highestRiskWarning.symbol) + "</strong> — " + esc(j.highestRiskWarning.summary) + "</p>";
    } catch (e) {
      $("compareStatus").textContent = "Error: " + e.message;
    }
  }

  async function inspect402() {
    $("configOutput").textContent = "Requesting live HTTP 402 challenge...";
    try {
      const r = await fetch("/api/stock-inspect", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query: $("tickerInput").value || "GOOGLc" })
      });
      const hdr = r.headers.get("PAYMENT-REQUIRED");
      const body = await r.json();
      $("configOutput").textContent = JSON.stringify({ httpStatus: r.status, hasPaymentRequiredHeader: !!hdr, challenge: body }, null, 2);
    } catch (e) {
      $("configOutput").textContent = "Error: " + e.message;
    }
  }

  function copyText(txt) {
    $("configOutput").textContent = txt;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(txt).catch(() => {});
    }
  }

  $("btnInspect").addEventListener("click", () => inspectTicker($("tickerInput").value.trim() || "GOOGLc"));
  $("btnExecSim").addEventListener("click", () => runExecutionPlan());
  $("btnCatalogLive").addEventListener("click", () => loadCatalog(!isLiveMode()));
  $("btnRadar").addEventListener("click", () => runRadar());
  $("btnCompare").addEventListener("click", () => runCompare());
  $("btn402").addEventListener("click", () => inspect402());
  $("liveModeToggle").addEventListener("change", () => {
    inspectTicker($("tickerInput").value.trim() || "GOOGLc");
    if (catalogPanelView === "catalog") {
      loadCatalog(!isLiveMode());
    } else {
      runRadar();
    }
    if (comparePanelLoaded) {
      runCompare();
    }
  });
  $("btnCopyClaude").addEventListener("click", () => copyText(CLAUDE_CFG));
  $("btnCopyCursor").addEventListener("click", () => copyText(CURSOR_CFG));
  $("btnCopyCurl").addEventListener("click", () => copyText(CURL_402));
  document.querySelectorAll("button.chip[data-ticker]").forEach((btn) => {
    btn.addEventListener("click", () => inspectTicker(btn.getAttribute("data-ticker")));
  });
  document.querySelectorAll("button.exec-preset[data-clip]").forEach((btn) => {
    btn.addEventListener("click", () => runExecutionPlan(Number(btn.getAttribute("data-clip"))));
  });

  inspectTicker("GOOGLc");
  runRadar();
})();
</script>
</body>
</html>`;
}
