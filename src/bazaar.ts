import { API_SCHEMAS, TOOL_BAZAAR_EXAMPLES } from "./schemas.js";
import { TOOL_DESCRIPTIONS, type PaidTool } from "./tools.js";
import type { ResourceServiceMetadata } from "./x402.js";

export const BAZAAR_EXTENSION_KEY = "bazaar" as const;
const JSON_SCHEMA_DRAFT_2020_12 = "https://json-schema.org/draft/2020-12/schema" as const;
const SERVICE_TAGS = ["mcp", "base", "b20", "defi", "x402"] as const;

export interface BazaarDiscoveryExtension {
  info: {
    input: Record<string, unknown>;
    output: {
      type: "json";
      example: Record<string, unknown>;
    };
  };
  schema: Record<string, unknown>;
}

function buildOutputSchema(): Record<string, unknown> {
  return {
    type: "object",
    properties: {
      type: { type: "string" },
      example: { type: "object" },
    },
    required: ["type"],
  };
}

/**
 * Builds an x402 v2 `bazaar` discovery extension declaration conforming to the official
 * HTTP (`POST` JSON body) and MCP (`streamable-http` tool) schemas.
 */
export function declareBazaarExtension(
  tool: PaidTool,
  transport: "http" | "mcp",
): BazaarDiscoveryExtension {
  const schemas = API_SCHEMAS[tool];
  const example = TOOL_BAZAAR_EXAMPLES[tool];
  const outputInfo = { type: "json" as const, example: example.output };
  const outputSchema = buildOutputSchema();

  if (transport === "mcp") {
    return {
      info: {
        input: {
          type: "mcp",
          toolName: tool,
          description: TOOL_DESCRIPTIONS[tool],
          transport: "streamable-http",
          inputSchema: schemas.req,
          example: example.input,
        },
        output: outputInfo,
      },
      schema: {
        $schema: JSON_SCHEMA_DRAFT_2020_12,
        type: "object",
        properties: {
          input: {
            type: "object",
            properties: {
              type: { type: "string", const: "mcp" },
              toolName: { type: "string" },
              description: { type: "string" },
              transport: { type: "string", enum: ["streamable-http"] },
              inputSchema: { type: "object" },
              example: { type: "object" },
            },
            required: ["type", "toolName", "inputSchema"],
            additionalProperties: false,
          },
          output: outputSchema,
        },
        required: ["input"],
      },
    };
  }

  return {
    info: {
      input: {
        type: "http",
        method: "POST",
        bodyType: "json",
        body: example.input,
      },
      output: outputInfo,
    },
    schema: {
      $schema: JSON_SCHEMA_DRAFT_2020_12,
      type: "object",
      properties: {
        input: {
          type: "object",
          properties: {
            type: { type: "string", const: "http" },
            method: { type: "string", enum: ["POST"] },
            bodyType: { type: "string", enum: ["json", "form-data", "text"] },
            body: schemas.req,
          },
          required: ["type", "method", "bodyType", "body"],
          additionalProperties: false,
        },
        output: outputSchema,
      },
      required: ["input"],
    },
  };
}

const BLOCKED_INTERNAL_TLDS = new Set([
  "localhost",
  "local",
  "internal",
  "lan",
  "home",
  "corp",
  "intranet",
  "arpa",
]);
const PUBLIC_DOMAIN_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const ALPHA_TLD = /^[a-z]{2,63}$/;
const NUMERIC_OR_HEX_LABEL = /^(?:\d+|0x[0-9a-f]+)$/i;

function isPublicNonIpHostname(rawHostname: string): boolean {
  const host = rawHostname.trim().toLowerCase().replace(/\.+$/, "");
  if (!host || host.length > 253) return false;
  if (host.includes(":") || host.startsWith("[") || host.endsWith("]")) return false;
  const labels = host.split(".");
  if (labels.length < 2 || !labels.every((label) => PUBLIC_DOMAIN_LABEL.test(label))) return false;
  if (labels.every((label) => NUMERIC_OR_HEX_LABEL.test(label))) return false;
  const tld = labels[labels.length - 1]!;
  return ALPHA_TLD.test(tld) && !BLOCKED_INTERNAL_TLDS.has(tld);
}

/**
 * Returns Bazaar service-level metadata for the 402 `resource` object (`serviceName`,
 * up to 5 ASCII `tags`, and an SSRF-safe `iconUrl` when the origin uses a public hostname).
 */
export function buildResourceServiceMetadata(resourceUrl: string): ResourceServiceMetadata {
  const meta: ResourceServiceMetadata = {
    serviceName: "base-stock-sentinel-mcp",
    tags: [...SERVICE_TAGS],
  };
  try {
    const parsed = new URL(resourceUrl);
    if ((parsed.protocol === "https:" || parsed.protocol === "http:") && isPublicNonIpHostname(parsed.hostname)) {
      const cleanHost = parsed.hostname.toLowerCase().replace(/\.+$/, "");
      const portSuffix = parsed.port ? `:${parsed.port}` : "";
      meta.iconUrl = `${parsed.protocol}//${cleanHost}${portSuffix}/favicon.ico`;
    }
  } catch {
    // Omit iconUrl if resourceUrl is malformed or relative.
  }
  return meta;
}
