import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG } from "../src/config.js";
import { buildReceipt } from "../src/engine.js";
import { computeReceiptDigest, verifyReceiptIntegrity, withIntegrity } from "../src/integrity.js";
import type { Receipt } from "../src/types.js";

function makeReceipt(): Receipt {
  return buildReceipt({
    base: "abc1234",
    head: "def5678",
    task: "update auth login",
    rawChanges: [
      {
        path: "src/auth/login.ts",
        status: "modified",
        additions: 1,
        deletions: 1,
        binary: false,
        diff: "+export const a = 2;",
        before: "export const a = 1;",
        after: "export const a = 2;",
      },
    ],
    config: structuredClone(DEFAULT_CONFIG),
    testEvidence: { status: "passed", command: "npm test", exitCode: 0 },
    toolVersion: "0.3.0",
    now: new Date("2026-12-31T12:00:00.000Z"),
  });
}

describe("receipt integrity", () => {
  it("attaches a sha256 digest to new receipts", () => {
    const receipt = makeReceipt();
    expect(receipt.integrity.algorithm).toBe("sha256");
    expect(receipt.integrity.digest).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(receipt.integrity.digest).toBe(computeReceiptDigest(receipt));
    expect(verifyReceiptIntegrity(receipt)).toMatchObject({ ok: true });
  });

  it("produces the same digest regardless of object key order", () => {
    const a = computeReceiptDigest({ a: 1, b: { c: 2, d: 3 } } as unknown as Receipt);
    const b = computeReceiptDigest({ b: { d: 3, c: 2 }, a: 1 } as unknown as Receipt);
    expect(a).toBe(b);
  });

  it("detects edits made after the receipt was generated", () => {
    const receipt = makeReceipt();
    const tampered: Receipt = { ...receipt, conclusion: "PASS", reasons: ["No medium or higher findings."] };
    const check = verifyReceiptIntegrity(tampered);
    expect(check.ok).toBe(false);
    expect(check.expected).toBe(receipt.integrity.digest);
    expect(check.actual).toBe(computeReceiptDigest(tampered));
    expect(check.detail).toContain("do not match");
  });

  it("accepts receipts from older versions without an integrity digest", () => {
    const { integrity: _integrity, ...rest } = makeReceipt();
    const check = verifyReceiptIntegrity(rest as Receipt);
    expect(check.ok).toBe(true);
    expect(check.detail).toContain("older version");
  });

  it("rejects unsupported digest algorithms", () => {
    const receipt = makeReceipt();
    const check = verifyReceiptIntegrity({
      ...receipt,
      integrity: { algorithm: "md5" as unknown as "sha256", digest: "md5:abc" },
    });
    expect(check.ok).toBe(false);
    expect(check.detail).toContain("unsupported");
  });

  it("withIntegrity does not hash the integrity field itself", () => {
    const base = makeReceipt();
    const { integrity: _integrity, ...rest } = base;
    const again = withIntegrity(rest);
    expect(again.integrity.digest).toBe(base.integrity.digest);
  });
});
