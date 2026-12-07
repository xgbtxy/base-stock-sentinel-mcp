// Minimal x402 (v2) resource-server paywall: 402 challenge + facilitator verify/settle.
// Zero private keys; uses only standard fetch/btoa/atob for Cloudflare Workers & Node 22.

import {
  BUILDER_CODE_EXTENSION_KEY,
  declareBuilderCodeExtension,
  resolveBuilderCode,
  validateClientBuilderCodeEcho,
} from "./erc8021.js";

export const USDC_BASE = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
export const PLACEHOLDER_PAY_TO = "0x000000000000000000000000000000000000dEaD";

export interface X402Env {
  PAY_TO?: string;
  NETWORK?: string;
  FACILITATOR_URL?: string;
  FREE_DRY_RUN?: string;
  BASE_BUILDER_CODE?: string;
}

export interface PaymentRequirements {
  scheme: "exact";
  network: string;
  amount: string; // atomic USDC units (6 decimals)
  asset: string;
  payTo: string;
  maxTimeoutSeconds: number;
  resource: string;
  description: string;
  extra: { name: string; version: string };
}

/** "0.01" -> "10000" without floating-point error. */
export function usdToAtomic(price: string): string {
  const [i, f = ""] = price.replace(/^\$/, "").split(".");
  return (BigInt(i || "0") * 1_000_000n + BigInt((f + "000000").slice(0, 6))).toString();
}

export function isValidAddress(a: string | undefined): a is string {
  return !!a && /^0x[0-9a-fA-F]{40}$/.test(a);
}

export function buildRequirements(
  env: X402Env,
  price: string,
  resource: string,
  description: string,
): PaymentRequirements {
  return {
    scheme: "exact",
    network: env.NETWORK || "eip155:8453",
    amount: usdToAtomic(price),
    asset: USDC_BASE,
    payTo: isValidAddress(env.PAY_TO) ? env.PAY_TO : PLACEHOLDER_PAY_TO,
    maxTimeoutSeconds: 60,
    resource,
    description,
    extra: { name: "USD Coin", version: "2" },
  };
}

export function paymentRequiredResponse(
  req: PaymentRequirements,
  error = "payment required",
  builderCode?: string,
): Response {
  const resolved = resolveBuilderCode(builderCode);
  const body = {
    x402Version: 2,
    error,
    resource: { url: req.resource, description: req.description, mimeType: "application/json" },
    accepts: [req],
    ...(resolved.configured && resolved.code
      ? { extensions: { [BUILDER_CODE_EXTENSION_KEY]: declareBuilderCodeExtension(resolved.code) } }
      : {}),
  };
  return new Response(JSON.stringify(body), {
    status: 402,
    headers: {
      "content-type": "application/json",
      "PAYMENT-REQUIRED": btoa(JSON.stringify(body)),
    },
  });
}

export function readPaymentHeader(headers: Headers): unknown | null {
  const raw = headers.get("PAYMENT-SIGNATURE") ?? headers.get("X-PAYMENT");
  if (!raw) return null;
  try {
    return JSON.parse(atob(raw));
  } catch {
    return null;
  }
}

export type VerifyResult =
  | { ok: true; settle: () => Promise<Record<string, unknown> | null> }
  | { ok: false; error: string };

export async function verifyPayment(
  env: X402Env,
  headers: Headers,
  req: PaymentRequirements,
  fetcher: typeof fetch = fetch,
): Promise<VerifyResult> {
  const payload = readPaymentHeader(headers);
  if (!payload) return { ok: false, error: "missing or malformed payment header" };

  const expectedBuilderCode = resolveBuilderCode(env.BASE_BUILDER_CODE).code;
  const echoCheck = validateClientBuilderCodeEcho(payload, expectedBuilderCode);
  if (!echoCheck.ok) return echoCheck;

  const base = (env.FACILITATOR_URL || "https://x402.org/facilitator").replace(/\/$/, "");
  const body = JSON.stringify({ x402Version: 2, paymentPayload: payload, paymentRequirements: req });

  try {
    const r = await fetcher(`${base}/verify`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
    });
    const j = (await r.json()) as { isValid?: boolean; invalidReason?: string };
    if (!r.ok || !j.isValid) return { ok: false, error: j.invalidReason || "payment invalid" };
  } catch {
    return { ok: false, error: "facilitator unreachable" };
  }

  return {
    ok: true,
    settle: async () => {
      try {
        const r = await fetcher(`${base}/settle`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body,
        });
        return (await r.json()) as Record<string, unknown>;
      } catch {
        return null;
      }
    },
  };
}

export const isFreeDryRun = (env: X402Env): boolean => String(env.FREE_DRY_RUN).toLowerCase() === "true";
