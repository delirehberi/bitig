import { describe, expect, it } from "vitest";
import { decodeBase64, encodeBase64 } from "./attachments";
import { ValidationError } from "./errors";

const SAMPLES: readonly (readonly [string, readonly number[]])[] = [
  ["", []],
  ["AA==", [0]],
  ["/+4=", [255, 238]],
  ["AQID", [1, 2, 3]],
  ["AQIDBA==", [1, 2, 3, 4]],
];

describe("base64 attachment payloads", () => {
  it.each(SAMPLES)("round-trips %j", (encoded, bytes) => {
    expect(encodeBase64(new Uint8Array(bytes))).toBe(encoded);
    expect(decodeBase64(encoded)).toEqual(new Uint8Array(bytes));
  });

  it("accepts data URIs, whitespace, missing padding and the URL-safe alphabet", () => {
    expect(decodeBase64("data:text/plain;base64,AQ ID\nBA")).toEqual(new Uint8Array([1, 2, 3, 4]));
    expect(decodeBase64("_-4")).toEqual(new Uint8Array([255, 238]));
  });

  it.each(["!!!!", "AQ=D!", "====", "Ąaaa"])("rejects %j", (input) => {
    expect(() => decodeBase64(input)).toThrow(ValidationError);
  });
});
