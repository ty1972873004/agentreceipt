import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { VERSION } from "../src/version.js";

describe("package metadata", () => {
  it("keeps VERSION in sync with package.json", async () => {
    const pkg = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
    expect(pkg.name).toBe("agentverdict");
    expect(VERSION).toBe(pkg.version);
  });
});
