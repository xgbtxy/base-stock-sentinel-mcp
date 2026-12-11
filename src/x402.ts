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

export function encodeUtf8Base64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(bin);
}

export function decodeUtf8Base64(b64: string): string {
  const bin = atob(b64);
  const bytes = Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

export interface ResourceServiceMetadata {
  serviceName?: string;
  tags?: string[];
  iconUrl?: string;
}

export function paymentRequiredResponse(
  req: PaymentRequirements,
  error = "payment required",
  builderCode?: string,
  extraExtensions?: Record<string, unknown>,
  resourceMetadata?: ResourceServiceMetadata,
): Response {
  const resolved = resolveBuilderCode(builderCode);
  const extensions: Record<string, unknown> = {
    ...(extraExtensions || {}),
    ...(resolved.configured && resolved.code
      ? { [BUILDER_CODE_EXTENSION_KEY]: declareBuilderCodeExtension(resolved.code) }
      : {}),
  };
  const body = {
    x402Version: 2,
    error,
    resource: {
      url: req.resource,
      description: req.description,
      mimeType: "application/json",
      ...(resourceMetadata?.serviceName ? { serviceName: resourceMetadata.serviceName } : {}),
      ...(resourceMetadata?.tags?.length ? { tags: resourceMetadata.tags } : {}),
      ...(resourceMetadata?.iconUrl ? { iconUrl: resourceMetadata.iconUrl } : {}),
    },
    accepts: [req],
    ...(Object.keys(extensions).length > 0 ? { extensions } : {}),
  };
  return new Response(JSON.stringify(body), {
    status: 402,
    headers: {
      "content-type": "application/json",
      "PAYMENT-REQUIRED": encodeUtf8Base64(JSON.stringify(body)),
    },
  });
}

export function readPaymentHeader(headers: Headers): unknown | null {
  const raw = headers.get("PAYMENT-SIGNATURE") ?? headers.get("X-PAYMENT");
  if (!raw) return null;
  try {
    return JSON.parse(decodeUtf8Base64(raw));
  } catch {
    return null;
  }
}

export function parseMcpPaymentMeta(metaValue: unknown): unknown | null {
  if (metaValue && typeof metaValue === "object" && !Array.isArray(metaValue)) {
    return metaValue;
  }
  if (typeof metaValue === "string" && metaValue.trim().length > 0) {
    try {
      const parsed: unknown = JSON.parse(decodeUtf8Base64(metaValue.trim()));
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }
  return null;
}

export type SettleOutcome =
  | { ok: true; receipt: Record<string, unknown> }
  | { ok: false; error: string };

export type VerifyResult =
  | { ok: true; settle: () => Promise<SettleOutcome> }
  | { ok: false; error: string };

export async function verifyPayment(
  env: X402Env,
  headers: Headers,
  req: PaymentRequirements,
  fetcher: typeof fetch = fetch,
  mcpPaymentMeta?: unknown,
): Promise<VerifyResult> {
  const hasHttpHeader = headers.get("PAYMENT-SIGNATURE") !== null || headers.get("X-PAYMENT") !== null;
  const payload = hasHttpHeader ? readPaymentHeader(headers) : parseMcpPaymentMeta(mcpPaymentMeta);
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
    settle: async (): Promise<SettleOutcome> => {
      try {
        const r = await fetcher(`${base}/settle`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body,
        });
        let j: Record<string, unknown> | null = null;
        try {
          const parsed: unknown = await r.json();
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            j = parsed as Record<string, unknown>;
          }
        } catch {
          j = null;
        }
        if (!r.ok) {
          const detail =
            j && typeof (j.errorReason ?? j.error) === "string"
              ? `: ${String(j.errorReason ?? j.error)}`
              : "";
          return { ok: false, error: `settlement failed (HTTP ${r.status}${detail})` };
        }
        if (!j || (j.success !== true && j.settled !== true)) {
          const reason =
            j && typeof (j.errorReason ?? j.error) === "string"
              ? String(j.errorReason ?? j.error)
              : "settlement not confirmed";
          return { ok: false, error: reason };
        }
        return { ok: true, receipt: j };
      } catch (e) {
        return {
          ok: false,
          error: `facilitator /settle unreachable${e instanceof Error ? `: ${e.message}` : ""}`,
        };
      }
    },
  };
}

export const isFreeDryRun = (env: X402Env): boolean => String(env.FREE_DRY_RUN).toLowerCase() === "true";
