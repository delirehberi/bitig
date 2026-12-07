import { customValidationError } from "./validation-error";

const BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

const BASE64_LOOKUP = base64Lookup();

function base64Lookup(): Int16Array {
  const lookup = new Int16Array(128).fill(-1);
  for (let index = 0; index < BASE64_ALPHABET.length; index++) {
    lookup[BASE64_ALPHABET.charCodeAt(index)] = index;
  }
  lookup["-".charCodeAt(0)] = 62;
  lookup["_".charCodeAt(0)] = 63;
  return lookup;
}

function base64Char(value: number): string {
  return BASE64_ALPHABET[value & 0x3f] ?? "";
}

function encodeTriplet(bytes: Uint8Array, offset: number): string {
  const hasSecond = offset + 1 < bytes.length;
  const hasThird = offset + 2 < bytes.length;
  const triplet =
    ((bytes[offset] ?? 0) << 16) | ((bytes[offset + 1] ?? 0) << 8) | (bytes[offset + 2] ?? 0);
  return [
    base64Char(triplet >> 18),
    base64Char(triplet >> 12),
    hasSecond ? base64Char(triplet >> 6) : "=",
    hasThird ? base64Char(triplet) : "=",
  ].join("");
}

/** Encodes raw bytes as standard Base64. */
export function encodeBase64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    out += encodeTriplet(bytes, i);
  }
  return out;
}

function base64Value(code: number): number {
  return code < 128 ? (BASE64_LOOKUP[code] ?? -1) : -1;
}

/** The third and fourth characters of a quad may be `=` padding, which decodes as zero. */
function paddedBase64Value(code: number): number {
  return code === 61 ? 0 : base64Value(code);
}

/** Decodes the four characters at `offset` into 24 bits, or `undefined` when any is invalid. */
function decodeQuad(padded: string, offset: number): number | undefined {
  const v0 = base64Value(padded.charCodeAt(offset));
  const v1 = base64Value(padded.charCodeAt(offset + 1));
  const v2 = paddedBase64Value(padded.charCodeAt(offset + 2));
  const v3 = paddedBase64Value(padded.charCodeAt(offset + 3));
  if (Math.min(v0, v1, v2, v3) < 0) return undefined;
  return (v0 << 18) | (v1 << 12) | (v2 << 6) | v3;
}

function paddingCount(padded: string): number {
  if (padded.endsWith("==")) return 2;
  return padded.endsWith("=") ? 1 : 0;
}

function base64Payload(input: string): string {
  const commaIdx = input.startsWith("data:") ? input.indexOf(",") : -1;
  return (commaIdx >= 0 ? input.slice(commaIdx + 1) : input).replace(/\s+/g, "");
}

/** Decodes Base64 (or a `data:...;base64,...` URI) into a `Uint8Array`. */
export function decodeBase64(input: string, context = "attachment"): Uint8Array {
  const raw = base64Payload(input);
  if (raw.length === 0) return new Uint8Array(0);
  const padded = raw.padEnd(Math.ceil(raw.length / 4) * 4, "=");
  // A typed array ignores writes past its end, so the padded tail needs no bounds checks.
  const out = new Uint8Array((padded.length / 4) * 3 - paddingCount(padded));
  for (let i = 0; i < padded.length; i += 4) {
    const triplet = decodeQuad(padded, i);
    if (triplet === undefined) {
      throw customValidationError(context, ["data"], "Invalid base64 payload", input);
    }
    const outIdx = (i / 4) * 3;
    out[outIdx] = (triplet >> 16) & 0xff;
    out[outIdx + 1] = (triplet >> 8) & 0xff;
    out[outIdx + 2] = triplet & 0xff;
  }
  return out;
}
