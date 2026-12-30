import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG } from "../src/config.js";
import { depsRules, detectNewDependencies } from "../src/rules/deps.js";
import type { ChangedFile } from "../src/types.js";
import { change } from "./helpers/fixtures.js";

const depsRule = depsRules.find((r) => r.id === "deps.new-dependency")!;

function depsFile(path: string, before: string | null, after: string | null): ChangedFile {
  return change(path, { category: "deps", before, after });
}

describe("detectNewDependencies", () => {
  it("detects new npm dependencies and devDependencies", () => {
    const before = JSON.stringify({ dependencies: { zod: "^3.0.0" }, devDependencies: { vitest: "^1.0.0" } });
    const after = JSON.stringify({
      dependencies: { zod: "^3.0.0", picomatch: "^4.0.0" },
      devDependencies: { vitest: "^1.0.0", tsup: "^8.0.0" },
    });
    expect(detectNewDependencies(depsFile("package.json", before, after))).toEqual(["picomatch", "tsup"]);
  });

  it("ignores removed dependencies", () => {
    const before = JSON.stringify({ dependencies: { zod: "^3.0.0", lodash: "^4.0.0" } });
    const after = JSON.stringify({ dependencies: { zod: "^3.0.0" } });
    expect(detectNewDependencies(depsFile("package.json", before, after))).toEqual([]);
  });

  it("treats all dependencies as new when package.json is added", () => {
    const after = JSON.stringify({ dependencies: { zod: "^3.0.0" } });
    expect(detectNewDependencies(depsFile("package.json", null, after))).toEqual(["zod"]);
  });

  it("parses requirements files", () => {
    const before = "flask>=3\n# comment\n-r other.txt\n";
    const after = "flask>=3\n# comment\n-r other.txt\nrequests==2.32.0\n";
    expect(detectNewDependencies(depsFile("requirements.txt", before, after))).toEqual(["requests"]);
  });

  it("parses go.mod requires", () => {
    const before = "module demo\n\ngo 1.22\n";
    const after = "module demo\n\ngo 1.22\n\nrequire github.com/gin-gonic/gin v1.10.0\n";
    expect(detectNewDependencies(depsFile("go.mod", before, after))).toEqual(["github.com/gin-gonic/gin"]);
  });

  it("parses Cargo.toml dependencies and tables", () => {
    const before = '[package]\nname = "demo"\n\n[dependencies]\nserde = "1"\n';
    const after =
      '[package]\nname = "demo"\n\n[dependencies]\nserde = "1"\ntokio = "1"\n\n[dependencies.anyhow]\nversion = "1"\n';
    expect(detectNewDependencies(depsFile("Cargo.toml", before, after))).toEqual(["tokio", "anyhow"]);
  });

  it("ignores lockfiles", () => {
    expect(detectNewDependencies(depsFile("package-lock.json", "{}", '{"packages":{"zod":{}}}'))).toEqual([]);
    expect(detectNewDependencies(depsFile("pnpm-lock.yaml", "a: 1", "a: 1\nb: 2"))).toEqual([]);
  });

  it("ignores non-deps files", () => {
    expect(detectNewDependencies(change("src/app.ts", { before: "a", after: "b" }))).toEqual([]);
  });
});

describe("deps.new-dependency rule", () => {
  it("aggregates findings across manifests", () => {
    const changes = [
      depsFile("package.json", JSON.stringify({ dependencies: {} }), JSON.stringify({ dependencies: { zod: "^3.0.0" } })),
      depsFile("requirements.txt", "flask>=3\n", "flask>=3\nrequests==2.32.0\n"),
    ];
    const findings = depsRule.evaluate({
      changes,
      task: null,
      config: structuredClone(DEFAULT_CONFIG),
      testEvidence: { status: "skipped" },
    });
    expect(findings).toHaveLength(1);
    expect(findings[0].title).toBe("New dependencies added");
    expect(findings[0].message).toContain("package.json");
    expect(findings[0].message).toContain("zod");
    expect(findings[0].message).toContain("requests");
    expect(findings[0].files).toEqual(["package.json", "requirements.txt"]);
  });
});
