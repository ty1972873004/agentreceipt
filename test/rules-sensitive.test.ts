import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG, type Config } from "../src/config.js";
import { sensitiveRules } from "../src/rules/sensitive.js";
import type { ChangedFile } from "../src/types.js";
import { change } from "./helpers/fixtures.js";

const sensitiveRule = sensitiveRules.find((r) => r.id === "sensitive.changed")!;
const configRule = sensitiveRules.find((r) => r.id === "config.changed")!;

function ctx(changes: ChangedFile[], config: Config = structuredClone(DEFAULT_CONFIG)) {
  return { changes, task: null, config, testEvidence: { status: "skipped" as const } };
}

describe("sensitive.changed rule", () => {
  it("reports sensitive paths", () => {
    const changes = [
      change(".github/workflows/ci.yml", { category: "config" }),
      change(".env.local", { category: "config" }),
      change("infra/main.tf", { category: "config" }),
    ];
    const findings = sensitiveRule.evaluate(ctx(changes));
    expect(findings).toHaveLength(1);
    expect(findings[0].title).toBe("Sensitive files changed");
    expect(findings[0].files).toEqual([".github/workflows/ci.yml", ".env.local", "infra/main.tf"]);
  });

  it("reports nested sensitive paths", () => {
    const changes = [
      change("certs/server.key", { category: "config" }),
      change("certs/server.pem", { category: "config" }),
      change("apps/web/.env", { category: "config" }),
      change("apps/web/.env.local", { category: "config" }),
      change("services/api/Dockerfile", { category: "config" }),
    ];
    const findings = sensitiveRule.evaluate(ctx(changes));
    expect(findings).toHaveLength(1);
    expect(findings[0].files).toEqual([
      "certs/server.key",
      "certs/server.pem",
      "apps/web/.env",
      "apps/web/.env.local",
      "services/api/Dockerfile",
    ]);
  });

  it("ignores ordinary source files", () => {
    expect(sensitiveRule.evaluate(ctx([change("src/app.ts")]))).toEqual([]);
  });
});

describe("config.changed rule", () => {
  it("reports changes to .agentreceipt.yml", () => {
    const findings = configRule.evaluate(ctx([change(".agentreceipt.yml", { category: "config" })]));
    expect(findings).toHaveLength(1);
    expect(findings[0].title).toBe("Verdict config changed");
  });

  it("ignores other files", () => {
    expect(configRule.evaluate(ctx([change("src/app.ts")]))).toEqual([]);
  });
});
