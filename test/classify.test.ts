import { describe, expect, it } from "vitest";
import { classifyFile } from "../src/classify.js";

describe("classifyFile", () => {
  it.each([
    ["src/index.ts", "source"],
    ["src/Button.tsx", "source"],
    ["app/models/user.py", "source"],
    ["cmd/server/main.go", "source"],
    ["crates/core/src/lib.rs", "source"],
    ["web/styles.css", "source"],
    ["package.json", "deps"],
    ["package-lock.json", "deps"],
    ["pnpm-lock.yaml", "deps"],
    ["yarn.lock", "deps"],
    ["requirements.txt", "deps"],
    ["requirements-dev.txt", "deps"],
    ["pyproject.toml", "deps"],
    ["go.mod", "deps"],
    ["go.sum", "deps"],
    ["Cargo.toml", "deps"],
    ["Cargo.lock", "deps"],
    ["src/auth/login.test.ts", "test"],
    ["src/auth/login.spec.tsx", "test"],
    ["tests/test_login.py", "test"],
    ["pkg/api/handler_test.go", "test"],
    ["e2e/checkout.ts", "test"],
    ["README.md", "docs"],
    ["docs/guide/intro.md", "docs"],
    ["CHANGELOG.md", "docs"],
    [".github/workflows/ci.yml", "config"],
    [".env.example", "config"],
    ["infra/main.tf", "config"],
    ["Dockerfile", "config"],
    ["vite.config.ts", "config"],
    ["tsconfig.json", "config"],
    ["certs/server.key", "config"],
    ["certs/server.pem", "config"],
    ["dist/cli.js", "generated"],
    ["coverage/lcov.info", "generated"],
    ["src/app.min.js", "generated"],
    ["src/__snapshots__/app.test.ts.snap", "generated"],
    ["assets/logo.xyz", "other"],
  ] as const)("classifies %s as %s", (filePath, expected) => {
    expect(classifyFile(filePath)).toBe(expected);
  });

  it("normalizes Windows separators", () => {
    expect(classifyFile("src\\auth\\login.test.ts")).toBe("test");
  });

  it("treats binary files as other", () => {
    expect(classifyFile("assets/logo.png", true)).toBe("other");
  });

  it("does not classify package.json as config or tests", () => {
    expect(classifyFile("packages/web/package.json")).toBe("deps");
  });
});
