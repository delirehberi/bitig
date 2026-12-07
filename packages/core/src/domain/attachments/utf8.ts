

/** Pure ES2023 UTF-8 encoder (keeps `@bitig/core` independent of DOM/Node globals). */
export function encodeUtf8(text: string): Uint8Array {
  const bytes: number[] = [];
  for (let i = 0; i < text.length; i++) {
    let code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = ((code - 0xd800) << 10) + (next - 0xdc00) + 0x10000;
        i++;
      }
    }
    if (code <= 0x7f) {
      bytes.push(code);
    } else if (code <= 0x7ff) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code <= 0xffff) {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    } else {
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    }
  }
  return new Uint8Array(bytes);
}

/** Continuation bytes that follow `lead`, and the payload bits the lead byte carries. */
function utf8Sequence(lead: number): { continuation: number; payload: number } {
  if ((lead & 0x80) === 0) return { continuation: 0, payload: lead };
  if ((lead & 0xe0) === 0xc0) return { continuation: 1, payload: lead & 0x1f };
  if ((lead & 0xf0) === 0xe0) return { continuation: 2, payload: lead & 0x0f };
  return { continuation: 3, payload: lead & 0x07 };
}

/** Pure ES2023 UTF-8 decoder. */
export function decodeUtf8(bytes: Uint8Array): string {
  const codePoints: number[] = [];
  let i = 0;
  while (i < bytes.length) {
    const { continuation, payload } = utf8Sequence(bytes[i++] ?? 0);
    let codePoint = payload;
    for (let read = 0; read < continuation; read++) {
      codePoint = (codePoint << 6) | ((bytes[i++] ?? 0) & 0x3f);
    }
    codePoints.push(codePoint);
  }
  let out = "";
  const chunk = 4096;
  for (let offset = 0; offset < codePoints.length; offset += chunk) {
    out += String.fromCodePoint(...codePoints.slice(offset, offset + chunk));
  }
  return out;
}
