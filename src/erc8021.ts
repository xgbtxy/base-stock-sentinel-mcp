// ERC-8021 Transaction Attribution & x402 v2 `builder-code` extension utilities.
// Implements official Base Builder Code validation (^[a-z0-9_]{1,32}$),
// ERC-8021 Schema 0 (canonical registry) and Schema 2 (deterministic RFC 8949 CBOR)
// calldata dataSuffix encoding/decoding, plus x402 resource-server echo validation.
// Zero external dependencies; runs identically on Cloudflare Workers and Node 22.

export const BUILDER_CODE_EXTENSION_KEY = "builder-code" as const;
export const BUILDER_CODE_PATTERN = /^[a-z0-9_]{1,32}$/;
export const ERC_8021_MARKER = "80218021802180218021802180218021" as const;
export const ERC_8021_SCHEMA_0_ID = 0x00 as const;
export const ERC_8021_SCHEMA_2_ID = 0x02 as const;

export const MAX_CLIENT_SERVICE_CODES = 5;
export const MAX_SERVER_SERVICE_CODES = 5;
export const MAX_FACILITATOR_SERVICE_CODES = 1;
export const MAX_ECHOED_SERVICE_CODES = MAX_CLIENT_SERVICE_CODES + MAX_SERVER_SERVICE_CODES;
export const MAX_SERVICE_CODES = MAX_ECHOED_SERVICE_CODES + MAX_FACILITATOR_SERVICE_CODES;

const MAX_SCHEMA_0_CODES_BYTES = 0xff;
const MAX_CBOR_BYTES = 0xffff;
const MAX_UINT64 = (1n << 64n) - 1n;

const CBOR_ARG_WIDTHS = [
  { info: 24, bytes: 1 },
  { info: 25, bytes: 2 },
  { info: 26, bytes: 4 },
  { info: 27, bytes: 8 },
] as const;

export const BUILDER_CODE_SCHEMA = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  type: "object",
  properties: {
    a: {
      type: "string",
      pattern: "^[a-z0-9_]{1,32}$",
      description: "App builder code",
    },
    w: {
      type: "string",
      pattern: "^[a-z0-9_]{1,32}$",
      description: "Wallet builder code",
    },
    s: {
      type: "array",
      maxItems: MAX_SERVICE_CODES,
      items: {
        type: "string",
        pattern: "^[a-z0-9_]{1,32}$",
      },
      description: "Service builder codes",
    },
  },
  additionalProperties: false,
} as const;

export type HexString = `0x${string}`;

export interface BuilderCodeExtensionData {
  a?: string;
  w?: string;
  s?: string | string[];
}

export type SettlementMetadataValue =
  | number
  | bigint
  | string
  | readonly SettlementMetadataValue[]
  | { readonly [key: string]: SettlementMetadataValue };

export interface SettlementMetadata {
  readonly [key: string]: SettlementMetadataValue;
}

export interface BuilderCodeSuffixData extends BuilderCodeExtensionData {
  m?: SettlementMetadata;
}

export interface BuilderCodeRequiredExtension {
  info: BuilderCodeExtensionData;
  schema: typeof BUILDER_CODE_SCHEMA;
}

export interface ResolvedBuilderCode {
  configured: boolean;
  valid: boolean;
  code?: string;
}

export interface BuilderCodeDiagnostics {
  standard: "ERC-8021";
  extension: typeof BUILDER_CODE_EXTENSION_KEY;
  configured: boolean;
  valid?: false;
  code?: string;
  dataSuffixSchema0?: HexString;
  dataSuffixSchema2?: HexString;
}

export function isValidBuilderCode(code: string | undefined): code is string {
  return typeof code === "string" && BUILDER_CODE_PATTERN.test(code);
}

export function resolveBuilderCode(raw: string | undefined): ResolvedBuilderCode {
  const trimmed = typeof raw === "string" ? raw.trim() : "";
  if (!trimmed) return { configured: false, valid: true };
  if (!BUILDER_CODE_PATTERN.test(trimmed)) return { configured: false, valid: false };
  return { configured: true, valid: true, code: trimmed };
}

export function declareBuilderCodeExtension(
  appCode: string,
  serviceCodes?: string | string[],
): BuilderCodeRequiredExtension {
  if (!isValidBuilderCode(appCode)) {
    throw new Error(
      `Invalid builder code: "${appCode}". Must match ^[a-z0-9_]{1,32}$ (1-32 lowercase alphanumeric or underscore chars).`,
    );
  }
  const codes = serviceCodes === undefined ? [] : ([] as string[]).concat(serviceCodes);
  if (codes.length > MAX_SERVER_SERVICE_CODES) {
    throw new Error(`Too many server service codes: ${codes.length} exceeds maximum ${MAX_SERVER_SERVICE_CODES}.`);
  }
  for (const c of codes) {
    if (!isValidBuilderCode(c)) {
      throw new Error(`Invalid service builder code: "${c}". Must match ^[a-z0-9_]{1,32}$.`);
    }
  }
  return {
    info: codes.length > 0 ? { a: appCode, s: codes } : { a: appCode },
    schema: BUILDER_CODE_SCHEMA,
  };
}

function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < hex.length; i += 2) {
    out[i / 2] = parseInt(hex.substring(i, i + 2), 16);
  }
  return out;
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, p) => sum + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

function compareBytes(a: Uint8Array, b: Uint8Array): number {
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return a.length - b.length;
}

/**
 * Encodes an ERC-8021 Schema 0 (Canonical Registry) calldata data suffix:
 *   [ascii_codes (comma-delimited)] [codes_length (1 byte)] [0x00 (1 byte)] [ERC-8021 marker (16 bytes)]
 */
export function encodeSchema0DataSuffix(codes: readonly string[]): HexString {
  if (!Array.isArray(codes) || codes.length === 0) {
    throw new Error("ERC-8021 Schema 0 requires at least one builder code.");
  }
  for (const code of codes) {
    if (!isValidBuilderCode(code)) {
      throw new Error(`Invalid builder code: "${code}". Must match ^[a-z0-9_]{1,32}$.`);
    }
  }
  const encodedCodes = new TextEncoder().encode(codes.join(","));
  if (encodedCodes.length > MAX_SCHEMA_0_CODES_BYTES) {
    throw new Error(`Encoded Schema 0 codes exceed 255 bytes (${encodedCodes.length} bytes).`);
  }
  const suffix = concatBytes([
    encodedCodes,
    new Uint8Array([encodedCodes.length, ERC_8021_SCHEMA_0_ID]),
    hexToBytes(ERC_8021_MARKER),
  ]);
  return `0x${bytesToHex(suffix)}`;
}

/** Decodes an ERC-8021 Schema 0 suffix from full calldata or standalone suffix hex. */
export function parseSchema0DataSuffix(calldata: string): string[] | undefined {
  const hex = (calldata.startsWith("0x") || calldata.startsWith("0X") ? calldata.slice(2) : calldata).toLowerCase();
  if (hex.length % 2 !== 0 || !/^[0-9a-f]+$/.test(hex)) return undefined;
  const markerPos = hex.length - ERC_8021_MARKER.length;
  if (markerPos < 4 || hex.slice(markerPos) !== ERC_8021_MARKER) return undefined;
  if (parseInt(hex.slice(markerPos - 2, markerPos), 16) !== ERC_8021_SCHEMA_0_ID) return undefined;
  const codesLen = parseInt(hex.slice(markerPos - 4, markerPos - 2), 16);
  const codesStart = markerPos - 4 - codesLen * 2;
  if (codesLen === 0 || codesStart < 0) return undefined;
  const decoded = new TextDecoder().decode(hexToBytes(hex.slice(codesStart, markerPos - 4)));
  const codes = decoded.split(",");
  if (codes.length === 0 || !codes.every((c) => isValidBuilderCode(c))) return undefined;
  return codes;
}

function encodeCborMajorType(majorType: number, value: number | bigint): Uint8Array {
  const mt = majorType << 5;
  const arg = BigInt(value);
  if (arg < 0n || arg > MAX_UINT64) {
    throw new Error(`CBOR integer out of range: ${value}`);
  }
  if (arg <= 23n) {
    return new Uint8Array([mt | Number(arg)]);
  }
  const width = CBOR_ARG_WIDTHS.find(({ bytes }) => arg < 1n << BigInt(bytes * 8));
  if (!width) {
    throw new Error(`CBOR integer out of range: ${value}`);
  }
  const header = new Uint8Array(1 + width.bytes);
  header[0] = mt | width.info;
  for (let i = 0; i < width.bytes; i++) {
    header[width.bytes - i] = Number((arg >> BigInt(i * 8)) & 0xffn);
  }
  return header;
}

function encodeCborString(value: string): Uint8Array {
  const encoded = new TextEncoder().encode(value);
  return concatBytes([encodeCborMajorType(3, encoded.length), encoded]);
}

function encodeCborStringArray(values: readonly string[]): Uint8Array {
  return concatBytes([encodeCborMajorType(4, values.length), ...values.map(encodeCborString)]);
}

function isPlainObject(value: unknown): value is Record<string, SettlementMetadataValue> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function encodeCborValue(value: SettlementMetadataValue): Uint8Array {
  if (typeof value === "string") return encodeCborString(value);
  if (typeof value === "number" || typeof value === "bigint") {
    if (typeof value === "number" && !Number.isSafeInteger(value)) {
      throw new Error(`CBOR metadata number must be a safe unsigned integer: ${value}`);
    }
    return encodeCborMajorType(0, value);
  }
  if (Array.isArray(value)) {
    return concatBytes([encodeCborMajorType(4, value.length), ...value.map(encodeCborValue)]);
  }
  if (!isPlainObject(value)) {
    throw new Error("Unsupported CBOR metadata value");
  }
  const entries = Object.entries(value)
    .map(([k, v]) => ({ key: encodeCborString(k), value: encodeCborValue(v) }))
    .sort((a, b) => compareBytes(a.key, b.key));
  return concatBytes([
    encodeCborMajorType(5, entries.length),
    ...entries.flatMap((e) => [e.key, e.value]),
  ]);
}

function normalizeServiceCodes(s: BuilderCodeExtensionData["s"]): string[] {
  if (typeof s === "string") return [s];
  if (Array.isArray(s)) return s;
  return [];
}

/**
 * Encodes an ERC-8021 Schema 2 (CBOR) calldata data suffix per x402 `builder-code` spec:
 *   [cbor_map] [cbor_length (2 bytes big-endian)] [0x02 (1 byte)] [ERC-8021 marker (16 bytes)]
 * Top-level CBOR map key order: `a`, `w`, `s`, `m` (deterministic RFC 8949 section 4.2.1).
 */
export function encodeSchema2DataSuffix(data: BuilderCodeSuffixData): HexString {
  const entries: Uint8Array[] = [];
  let mapSize = 0;

  if (data.a !== undefined) {
    if (!isValidBuilderCode(data.a)) {
      throw new Error(`Invalid app builder code: "${data.a}". Must match ^[a-z0-9_]{1,32}$.`);
    }
    mapSize++;
    entries.push(encodeCborString("a"), encodeCborString(data.a));
  }

  if (data.w !== undefined) {
    if (!isValidBuilderCode(data.w)) {
      throw new Error(`Invalid wallet builder code: "${data.w}". Must match ^[a-z0-9_]{1,32}$.`);
    }
    mapSize++;
    entries.push(encodeCborString("w"), encodeCborString(data.w));
  }

  const serviceCodes = normalizeServiceCodes(data.s);
  if (serviceCodes.length > 0) {
    if (serviceCodes.length > MAX_SERVICE_CODES) {
      throw new Error(`Too many service codes: ${serviceCodes.length} exceeds maximum ${MAX_SERVICE_CODES}.`);
    }
    for (const c of serviceCodes) {
      if (!isValidBuilderCode(c)) {
        throw new Error(`Invalid service builder code: "${c}". Must match ^[a-z0-9_]{1,32}$.`);
      }
    }
    mapSize++;
    entries.push(encodeCborString("s"), encodeCborStringArray(serviceCodes));
  }

  if (data.m !== undefined) {
    if (!isPlainObject(data.m)) {
      throw new Error("Settlement metadata `m` must be a plain object.");
    }
    mapSize++;
    entries.push(encodeCborString("m"), encodeCborValue(data.m));
  }

  if (mapSize === 0) {
    throw new Error("ERC-8021 Schema 2 suffix requires at least one field (a, w, s, or m).");
  }

  const cborBytes = concatBytes([encodeCborMajorType(5, mapSize), ...entries]);
  if (cborBytes.length > MAX_CBOR_BYTES) {
    throw new Error(`Builder code CBOR data is ${cborBytes.length} bytes, maximum is ${MAX_CBOR_BYTES}.`);
  }

  const suffix = concatBytes([
    cborBytes,
    new Uint8Array([(cborBytes.length >> 8) & 0xff, cborBytes.length & 0xff, ERC_8021_SCHEMA_2_ID]),
    hexToBytes(ERC_8021_MARKER),
  ]);
  return `0x${bytesToHex(suffix)}`;
}

interface CborCursor {
  bytes: Uint8Array;
  offset: number;
}

function peekMajorType(cursor: CborCursor): number {
  if (cursor.offset >= cursor.bytes.length) throw new Error("Unexpected end of CBOR data");
  return cursor.bytes[cursor.offset] >> 5;
}

function readCborArgument(cursor: CborCursor): bigint {
  peekMajorType(cursor);
  const info = cursor.bytes[cursor.offset++] & 0x1f;
  if (info <= 23) return BigInt(info);
  const width = CBOR_ARG_WIDTHS.find((w) => w.info === info);
  if (!width || cursor.offset + width.bytes > cursor.bytes.length) {
    throw new Error("Unsupported CBOR argument");
  }
  let arg = 0n;
  for (let i = 0; i < width.bytes; i++) {
    arg = (arg << 8n) | BigInt(cursor.bytes[cursor.offset++]);
  }
  return arg;
}

function readCborLength(cursor: CborCursor): number {
  const len = readCborArgument(cursor);
  if (len > BigInt(cursor.bytes.length - cursor.offset)) {
    throw new Error("CBOR length exceeds remaining bytes");
  }
  return Number(len);
}

function readCborText(cursor: CborCursor): string {
  if (peekMajorType(cursor) !== 3) throw new Error("Expected CBOR text string");
  const len = readCborLength(cursor);
  const text = new TextDecoder().decode(cursor.bytes.subarray(cursor.offset, cursor.offset + len));
  cursor.offset += len;
  return text;
}

function readCborValue(cursor: CborCursor): SettlementMetadataValue {
  switch (peekMajorType(cursor)) {
    case 0:
      return readCborArgument(cursor);
    case 3:
      return readCborText(cursor);
    case 4: {
      const items: SettlementMetadataValue[] = [];
      for (let rem = readCborLength(cursor); rem > 0; rem--) {
        items.push(readCborValue(cursor));
      }
      return items;
    }
    case 5:
      return readCborMap(cursor);
    default:
      throw new Error("Unsupported CBOR type");
  }
}

function readCborMap(cursor: CborCursor): SettlementMetadata {
  if (peekMajorType(cursor) !== 5) throw new Error("Expected CBOR map");
  const entries: Array<[string, SettlementMetadataValue]> = [];
  for (let rem = readCborLength(cursor); rem > 0; rem--) {
    entries.push([readCborText(cursor), readCborValue(cursor)]);
  }
  return Object.fromEntries(entries);
}

/** Decodes an ERC-8021 Schema 2 CBOR suffix from full calldata or standalone suffix hex. */
export function parseSchema2DataSuffix(calldata: string): BuilderCodeSuffixData | undefined {
  const hex = (calldata.startsWith("0x") || calldata.startsWith("0X") ? calldata.slice(2) : calldata).toLowerCase();
  if (hex.length % 2 !== 0 || !/^[0-9a-f]+$/.test(hex)) return undefined;
  const markerPos = hex.length - ERC_8021_MARKER.length;
  if (markerPos < 6 || hex.slice(markerPos) !== ERC_8021_MARKER) return undefined;
  if (parseInt(hex.slice(markerPos - 2, markerPos), 16) !== ERC_8021_SCHEMA_2_ID) return undefined;
  const cborLen = parseInt(hex.slice(markerPos - 6, markerPos - 2), 16);
  const cborStart = markerPos - 6 - cborLen * 2;
  if (cborLen === 0 || cborStart < 0) return undefined;

  const cursor: CborCursor = { bytes: hexToBytes(hex.slice(cborStart, markerPos - 6)), offset: 0 };
  try {
    if (peekMajorType(cursor) !== 5) return undefined;
    const mapSize = readCborLength(cursor);
    const result: BuilderCodeSuffixData = {};
    for (let i = 0; i < mapSize; i++) {
      const key = readCborText(cursor);
      if (key === "a" || key === "w") {
        result[key] = readCborText(cursor);
      } else if (key === "s") {
        if (peekMajorType(cursor) !== 4) return undefined;
        const arrSize = readCborLength(cursor);
        const codes: string[] = [];
        for (let j = 0; j < arrSize; j++) codes.push(readCborText(cursor));
        if (codes.length > 0) result.s = codes;
      } else if (key === "m") {
        result.m = readCborMap(cursor);
      } else {
        return undefined;
      }
    }
    if (cursor.offset !== cursor.bytes.length) return undefined;
    return result;
  } catch {
    return undefined;
  }
}

/**
 * Resource-server echo validation per x402 `builder-code` extension spec:
 * - Rejects (`extension_echo_mismatch`) if client supplies `info.a` that does not exactly match
 *   the server's declared `expectedAppCode` (including when the server declared none).
 * - Rejects (`extension_echo_mismatch`) if client `info.s` exceeds the combined client+server
 *   budget (MAX_ECHOED_SERVICE_CODES = 10) or contains invalid builder code format.
 * - Payloads without `extensions["builder-code"]` pass transparently (100% backward compatible).
 */
export function validateClientBuilderCodeEcho(
  payload: unknown,
  expectedAppCode?: string,
): { ok: true } | { ok: false; error: "extension_echo_mismatch" } {
  if (!payload || typeof payload !== "object") return { ok: true };
  const extensions = (payload as { extensions?: unknown }).extensions;
  if (!extensions || typeof extensions !== "object" || !(BUILDER_CODE_EXTENSION_KEY in extensions)) {
    return { ok: true };
  }

  const ext = (extensions as Record<string, unknown>)[BUILDER_CODE_EXTENSION_KEY];
  if (!ext || typeof ext !== "object" || Array.isArray(ext)) {
    return { ok: false, error: "extension_echo_mismatch" };
  }
  const info = (ext as { info?: unknown }).info;
  if (!info || typeof info !== "object" || Array.isArray(info)) {
    return { ok: false, error: "extension_echo_mismatch" };
  }

  const record = info as Record<string, unknown>;
  if ("a" in record && record.a !== undefined) {
    if (typeof record.a !== "string" || !expectedAppCode || record.a !== expectedAppCode) {
      return { ok: false, error: "extension_echo_mismatch" };
    }
  }

  if ("s" in record && record.s !== undefined) {
    if (typeof record.s === "string") {
      if (!isValidBuilderCode(record.s)) return { ok: false, error: "extension_echo_mismatch" };
    } else if (Array.isArray(record.s)) {
      if (record.s.length > MAX_ECHOED_SERVICE_CODES) {
        return { ok: false, error: "extension_echo_mismatch" };
      }
      if (!record.s.every((item) => typeof item === "string" && isValidBuilderCode(item))) {
        return { ok: false, error: "extension_echo_mismatch" };
      }
    } else {
      return { ok: false, error: "extension_echo_mismatch" };
    }
  }

  return { ok: true };
}

export function buildBuilderCodeDiagnostics(rawCode: string | undefined): BuilderCodeDiagnostics {
  const resolved = resolveBuilderCode(rawCode);
  if (resolved.configured && resolved.code) {
    return {
      standard: "ERC-8021",
      extension: BUILDER_CODE_EXTENSION_KEY,
      configured: true,
      code: resolved.code,
      dataSuffixSchema0: encodeSchema0DataSuffix([resolved.code]),
      dataSuffixSchema2: encodeSchema2DataSuffix({ a: resolved.code }),
    };
  }
  if (!resolved.valid) {
    return {
      standard: "ERC-8021",
      extension: BUILDER_CODE_EXTENSION_KEY,
      configured: false,
      valid: false,
    };
  }
  return {
    standard: "ERC-8021",
    extension: BUILDER_CODE_EXTENSION_KEY,
    configured: false,
  };
}
