import { readFile } from "node:fs/promises";
import path from "node:path";
import { parse as parseYaml } from "yaml";
import { readFileAtRef } from "./git.js";
import { RULE_IDS, type RuleId } from "./rules/ids.js";
import type { Severity } from "./types.js";

export type FailOn = "high" | "medium" | "never";

export interface RuleOverride {
  enabled?: boolean;
  severity?: Severity;
}

export interface ModelPricing {
  input: number;
  output: number;
  cache_read?: number;
  cache_write?: number;
}

export interface Config {
  fail_on: FailOn;
  scope: {
    max_files: number;
    max_lines: number;
    ignore_paths: string[];
    sensitive_paths: string[];
  };
  tests: {
    command: string | null;
    timeout_seconds: number;
    require_test_change: boolean;
  };
  session: {
    log: string | null;
    pricing: Record<string, ModelPricing>;
  };
  rules: Partial<Record<RuleId, RuleOverride>>;
}

export interface LoadedConfig {
  config: Config;
  warnings: string[];
  source: "default" | "file" | "ref";
}

export class ConfigError extends Error {}

export const CONFIG_FILE = ".agentreceipt.yml";

export const DEFAULT_CONFIG: Config = {
  fail_on: "high",
  scope: {
    max_files: 10,
    max_lines: 500,
    ignore_paths: ["**/README.md", "**/*.lock", "**/package-lock.json", "**/pnpm-lock.yaml", "**/yarn.lock"],
    sensitive_paths: [
      ".github/**",
      "**/.github/**",
      "**/.env*",
      "infra/**",
      "**/infra/**",
      "**/docker*",
      "**/*.pem",
      "**/*.key",
    ],
  },
  tests: { command: null, timeout_seconds: 600, require_test_change: true },
  session: { log: null, pricing: {} },
  rules: {},
};

const SEVERITIES: Severity[] = ["info", "low", "medium", "high"];
const FAIL_ON_VALUES: FailOn[] = ["high", "medium", "never"];

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function fail(origin: string, message: string): never {
  throw new ConfigError(`Invalid config in ${origin}: ${message}`);
}

export function parseConfig(text: string, origin: string): LoadedConfig {
  const warnings: string[] = [];
  const config = structuredClone(DEFAULT_CONFIG);
  if (text.trim() === "") return { config, warnings, source: "file" };

  let raw: unknown;
  try {
    raw = parseYaml(text);
  } catch (err) {
    fail(origin, `YAML parse error: ${(err as Error).message}`);
  }
  if (raw === null || raw === undefined) return { config, warnings, source: "file" };
  if (!isPlainObject(raw)) fail(origin, "top level must be a mapping");

  if (raw.fail_on !== undefined) {
    if (!FAIL_ON_VALUES.includes(raw.fail_on as FailOn)) fail(origin, `fail_on must be one of ${FAIL_ON_VALUES.join(", ")}`);
    config.fail_on = raw.fail_on as FailOn;
  }

  if (raw.scope !== undefined) {
    if (!isPlainObject(raw.scope)) fail(origin, "scope must be a mapping");
    const scope = raw.scope;
    if (scope.max_files !== undefined) {
      if (typeof scope.max_files !== "number" || scope.max_files < 0) fail(origin, "scope.max_files must be a non-negative number");
      config.scope.max_files = scope.max_files;
    }
    if (scope.max_lines !== undefined) {
      if (typeof scope.max_lines !== "number" || scope.max_lines < 0) fail(origin, "scope.max_lines must be a non-negative number");
      config.scope.max_lines = scope.max_lines;
    }
    for (const key of ["ignore_paths", "sensitive_paths"] as const) {
      if (scope[key] !== undefined) {
        const value = scope[key];
        if (!Array.isArray(value) || value.some((v) => typeof v !== "string")) fail(origin, `scope.${key} must be a list of strings`);
        config.scope[key] = [...(value as string[])];
      }
    }
  }

  if (raw.tests !== undefined) {
    if (!isPlainObject(raw.tests)) fail(origin, "tests must be a mapping");
    const tests = raw.tests;
    if (tests.command !== undefined) {
      if (tests.command !== null && typeof tests.command !== "string") fail(origin, "tests.command must be a string or null");
      config.tests.command = tests.command as string | null;
    }
    if (tests.timeout_seconds !== undefined) {
      if (typeof tests.timeout_seconds !== "number" || tests.timeout_seconds <= 0) fail(origin, "tests.timeout_seconds must be a positive number");
      config.tests.timeout_seconds = tests.timeout_seconds;
    }
    if (tests.require_test_change !== undefined) {
      if (typeof tests.require_test_change !== "boolean") fail(origin, "tests.require_test_change must be a boolean");
      config.tests.require_test_change = tests.require_test_change;
    }
  }

  if (raw.session !== undefined) {
    if (!isPlainObject(raw.session)) fail(origin, "session must be a mapping");
    const session = raw.session;
    if (session.log !== undefined) {
      if (session.log !== null && typeof session.log !== "string") fail(origin, "session.log must be a string or null");
      config.session.log = session.log as string | null;
    }
    if (session.pricing !== undefined) {
      if (!isPlainObject(session.pricing)) fail(origin, "session.pricing must be a mapping");
      for (const [model, value] of Object.entries(session.pricing)) {
        if (!isPlainObject(value)) fail(origin, `session.pricing.${model} must be a mapping`);
        for (const field of ["input", "output", "cache_read", "cache_write"] as const) {
          const amount = value[field];
          if (amount === undefined && (field === "cache_read" || field === "cache_write")) continue;
          if (typeof amount !== "number" || !Number.isFinite(amount) || amount < 0) {
            fail(origin, `session.pricing.${model}.${field} must be a non-negative number`);
          }
        }
        config.session.pricing[model] = {
          input: value.input as number,
          output: value.output as number,
          ...(value.cache_read !== undefined ? { cache_read: value.cache_read as number } : {}),
          ...(value.cache_write !== undefined ? { cache_write: value.cache_write as number } : {}),
        };
      }
    }
  }

  if (raw.rules !== undefined) {
    if (!isPlainObject(raw.rules)) fail(origin, "rules must be a mapping");
    for (const [id, value] of Object.entries(raw.rules)) {
      if (!(RULE_IDS as readonly string[]).includes(id)) {
        warnings.push(`Unknown rule id in ${origin}: ${id}`);
        continue;
      }
      if (!isPlainObject(value)) fail(origin, `rules.${id} must be a mapping`);
      const override: RuleOverride = {};
      if (value.enabled !== undefined) {
        if (typeof value.enabled !== "boolean") fail(origin, `rules.${id}.enabled must be a boolean`);
        override.enabled = value.enabled;
      }
      if (value.severity !== undefined) {
        if (!SEVERITIES.includes(value.severity as Severity)) fail(origin, `rules.${id}.severity must be one of ${SEVERITIES.join(", ")}`);
        override.severity = value.severity as Severity;
      }
      config.rules[id as RuleId] = override;
    }
  }

  return { config, warnings, source: "file" };
}

export async function loadConfig(opts: { cwd: string; configPath?: string; ref?: string }): Promise<LoadedConfig> {
  if (opts.ref) {
    const text = await readFileAtRef(opts.cwd, opts.ref, CONFIG_FILE);
    if (text === null) return { config: structuredClone(DEFAULT_CONFIG), warnings: [], source: "default" };
    const loaded = parseConfig(text, `${opts.ref}:${CONFIG_FILE}`);
    return { ...loaded, source: "ref" };
  }
  const filePath = opts.configPath ? path.resolve(opts.cwd, opts.configPath) : path.join(opts.cwd, CONFIG_FILE);
  let text: string;
  try {
    text = await readFile(filePath, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      return { config: structuredClone(DEFAULT_CONFIG), warnings: [], source: "default" };
    }
    throw new ConfigError(`Cannot read config ${filePath}: ${(err as Error).message}`);
  }
  return parseConfig(text, filePath);
}
