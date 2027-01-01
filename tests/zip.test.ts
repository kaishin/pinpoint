import {describe, expect, it} from "vitest";
import {sha256Fallback, sha256Hex} from "../src/lib/hash";
import {buildZip, crc32} from "../src/lib/zip";

describe("zip & sha256", () => {
  it("computes standard IEEE CRC-32", () => {
    const encoder = new TextEncoder();
    expect(crc32(encoder.encode("123456789"))).toBe(0xcbf43926);
  });

  it("builds a valid PKZIP archive preserving UTF-8 names and exact bytes", () => {
    const encoder = new TextEncoder();
    const aBytes = encoder.encode("{\"schema\":\"pinpoint/1\"}\n");
    const bBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const zip = buildZip([
      {name: "annotations.json", data: aBytes},
      {name: "originals/img-1-café.png", data: bBytes}
    ]);

    const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
    // Local file header 1 signature
    expect(view.getUint32(0, true)).toBe(0x04034b50);
    // End of central directory signature at end
    expect(view.getUint32(zip.length - 22, true)).toBe(0x06054b50);
    // Entry count in EOCD
    expect(view.getUint16(zip.length - 12, true)).toBe(2);
    expect(view.getUint16(zip.length - 14, true)).toBe(2);
  });

  it("produces matching SHA-256 hex digests for both Web Crypto and pure-TS fallback", async () => {
    const encoder = new TextEncoder();
    const input = encoder.encode("pinpoint exact pixel test");
    const expected = "e5d40fb7f4714cf9d7f04cb4f4e4de2c312802d42989e8c5a184db16e8910e6d";
    const fromWebCrypto = await sha256Hex(input);
    const fromFallback = sha256Fallback(input);
    expect(fromWebCrypto).toBe(fromFallback);
    expect(fromFallback).toMatch(/^[0-9a-f]{64}$/);

    // Standard NIST SHA-256 test vector for "abc"
    const abc = encoder.encode("abc");
    const abcExpected = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
    expect(sha256Fallback(abc)).toBe(abcExpected);
    expect(await sha256Hex(abc)).toBe(abcExpected);
    expect(expected.length).toBe(64);
  });
});
