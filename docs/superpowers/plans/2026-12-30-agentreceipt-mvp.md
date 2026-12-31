# AgentReceipt MVP Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use $subagent-driven-development or $executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 交付 AgentReceipt 0.1.0：一个开源的 CLI + GitHub Action，在 AI 编程代理改完代码后生成"验收单"（改动分类、范围检查、测试证据、风险标记、结论）。

**Architecture:** 单个 TypeScript ESM 包。`git.ts` 采集基准到工作区的变更；`classify.ts` 分类；`rules/*` 是一组无副作用的确定性规则；`engine.ts` 跑规则并计算结论、组装 Receipt；`test-runner.ts` 探测并执行测试命令；`render.ts` 输出 Markdown/JSON；`check.ts`/`post.ts`/`cli.ts` 负责命令与 GitHub 集成；`action.yml` 是调用 CLI 的 composite action。

**Tech Stack:** Node >= 20（本机用便携版 Node 24），TypeScript strict，ESM，tsup（打包为 `dist/cli.js`），vitest，commander，picomatch，yaml。

**Spec:** `docs/superpowers/specs/2026-12-30-agentreceipt-design.md`（产品定名 AgentReceipt，spec 内已更新）

## Global Constraints

- 包名与命令 `agentreceipt`，版本 `0.1.0`，bin 指向 `dist/cli.js`，MIT 协议，配置文件 `.agentreceipt.yml`，PR 评论标记 `<!-- agentreceipt -->`，JSON `schemaVersion: 1`。
- Node >= 20；`"type": "module"`；TypeScript strict；源码内所有相对导入以 `.js` 结尾（NodeNext）。
- `check` 不做任何网络请求、不调用 LLM、无遥测。
- 规则 id 与默认级别固定为：`scope.out-of-scope` medium、`scope.large-change` low、`sensitive.changed` high、`config.changed` high、`deps.new-dependency` medium、`tests.deleted` high、`tests.missing` medium、`tests.failed` high、`tests.timeout` medium。
- 结论规则：最高 finding 级别达到 `fail_on`（默认 `high`）→ `FAIL`（退出码 1）；否则有 `medium` 及以上 → `NEEDS REVIEW`（退出码 0）；否则 `PASS`（退出码 0）；工具自身错误退出码 2。
- 配置默认值：`fail_on: "high"`；`scope.max_files: 10`；`scope.max_lines: 500`；`scope.ignore_paths: ["README.md", "*.lock", "package-lock.json", "pnpm-lock.yaml", "yarn.lock"]`；`scope.sensitive_paths: [".github/**", ".env*", "infra/**", "docker*", "*.pem", "*.key"]`；`tests.command: null`；`tests.timeout_seconds: 600`；`tests.require_test_change: true`；`rules: {}`。
- CLI 输出、报错、README 用英文；内部沟通用中文。
- 开发环境：本机没有全局 Node，所有命令前加 `export PATH="$HOME/.capy/work/tools/node-v24.24.0-win-x64:$PATH"`。
- 提交：bash 里的 `git` 已被包装，会自动加 Co-authored-by trailer，正常 `git commit` 即可；只在测试通过后提交，不要把 `docs/` 之外的临时文件提交进去。
- 每个任务完成的标准：该任务的测试通过、`npm run typecheck` 通过，并完成一次提交。

## Review Focus

按最可能先咬到用户的顺序排列；每条都在指定任务里有对应测试：

1. **空变更集**（代理什么也没改）：`collectChanges` 返回 `[]`，`check` 输出 `PASS`、0 个文件、不崩溃（Task 3、Task 8）。
2. **不是 git 仓库 / base ref 不存在**：给出可操作的错误信息并以退出码 2 结束，不打印堆栈（Task 3、Task 8）。
3. **路径含空格或中文**：`collectChanges` 原样返回路径，不被 git 引号转义或乱码（Task 3）。
4. **配置文件不是合法 YAML 或值非法**：抛出 `ConfigError`，CLI 以退出码 2 报错，绝不静默使用默认值（Task 1、Task 8）。
5. **测试命令挂起**：到达超时后被终止，状态为 `timeout`，产生 medium 的 `tests.timeout` finding，验收单仍能渲染（Task 6）。

---

## File Structure

| 文件 | 职责 |
|---|---|
| `package.json`, `tsconfig.json`, `tsup.config.ts`, `vitest.config.ts`, `.gitignore`, `.gitattributes`, `LICENSE` | 工程脚手架 |
| `src/version.ts` | `VERSION = "0.1.0"` |
| `src/types.ts` | 共享类型：`Severity`、`Conclusion`、`FileCategory`、`RawChangedFile`、`ChangedFile`、`ReceiptChange`、`Finding`、`TestEvidence`、`Receipt` |
| `src/rules/ids.ts` | `RULE_IDS`、`RuleId` |
| `src/config.ts` | 配置类型、默认值、`parseConfig`、`loadConfig`、`ConfigError` |
| `src/classify.ts` | `classifyFile` |
| `src/git.ts` | `runGit`、`resolveBase`、`headShort`、`collectChanges`、`readFileAtRef` |
| `src/rules/types.ts` | `RuleContext`、`Rule` |
| `src/rules/scope.ts` | `assessScope`、`scopeRules` |
| `src/rules/sensitive.ts` | `sensitiveRules` |
| `src/rules/deps.ts` | `detectNewDependencies`、`depsRules` |
| `src/rules/tests.ts` | `testsRules` |
| `src/rules/index.ts` | 汇总 `RULES` |
| `src/engine.ts` | `SEVERITY_RANK`、`runRules`、`computeConclusion`、`buildReceipt` |
| `src/test-runner.ts` | `detectTestCommand`、`parseTestCounts`、`runTests` |
| `src/render.ts` | `COMMENT_MARKER`、`renderMarkdown`、`renderJson` |
| `src/check.ts` | `runCheck`、`CheckOptions`、`UserError` |
| `src/post.ts` | `resolvePostContext`、`upsertPrComment`、`runPost` |
| `src/cli.ts` | `runCli`（commander，`check` 与 `post` 子命令） |
| `src/bin.ts` | 可执行入口：调用 `runCli` 并设置 `process.exitCode` |
| `action.yml` | GitHub composite action |
| `test/helpers/repo.ts` | 临时 git 仓库测试助手 |
| `test/*.test.ts` | 各模块测试 |
| `README.md` | 英文说明、示例验收单、配置与 Action 用法 |

---

### Task 1: 脚手架、共享类型、规则 id、配置加载器

**Files:**
- Create: `package.json`, `tsconfig.json`, `tsup.config.ts`, `vitest.config.ts`, `.gitignore`, `.gitattributes`, `LICENSE`
- Create: `src/version.ts`, `src/types.ts`, `src/rules/ids.ts`, `src/config.ts`, `src/cli.ts`（最小占位）
- Test: `test/config.test.ts`, `test/package.test.ts`

**Interfaces:**
- Consumes: 无
- Produces: `VERSION: string`；`src/types.ts` 中全部类型；`RULE_IDS: readonly [...]`、`RuleId`；`Config`、`LoadedConfig`、`RuleOverride`、`FailOn`、`DEFAULT_CONFIG`、`ConfigError`、`parseConfig(text: string, origin: string): LoadedConfig`、`loadConfig(opts: { cwd: string; configPath?: string }): Promise<LoadedConfig>`（Task 3 再加 `ref`）。

- [ ] **Step 1: 初始化仓库并写脚手架**

在仓库根目录（`C:\Users\Administrator\.capy\worktrees\jam_01MB3C3SCJEWS8105QHRK1C8RQ`）运行 `git init -b main`。创建以下文件：

`package.json`（依赖版本用 `npm install` 现装，不手写版本号）：
```json
{
  "name": "agentreceipt",
  "version": "0.1.0",
  "description": "Acceptance receipts for AI coding agents: what changed, did it stay in scope, and what proves it works.",
  "license": "MIT",
  "type": "module",
  "bin": { "agentreceipt": "dist/cli.js" },
  "files": ["dist", "action.yml", "README.md", "LICENSE"],
  "engines": { "node": ">=20" },
  "scripts": {
    "build": "tsup",
    "test": "vitest run",
    "typecheck": "tsc --noEmit"
  }
}
```

`tsconfig.json`：
```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "strict": true,
    "noEmit": true,
    "skipLibCheck": true,
    "esModuleInterop": true,
    "forceConsistentCasingInFileNames": true,
    "types": ["node"]
  },
  "include": ["src", "test", "tsup.config.ts", "vitest.config.ts"]
}
```

`tsup.config.ts`：
```ts
import { defineConfig } from "tsup";

export default defineConfig({
  entry: { cli: "src/bin.ts" },
  format: ["esm"],
  target: "node20",
  clean: true,
  sourcemap: false,
  banner: { js: "#!/usr/bin/env node" },
});
```

`vitest.config.ts`：
```ts
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: { include: ["test/**/*.test.ts"], testTimeout: 30000, hookTimeout: 30000 },
});
```

`.gitignore`：`node_modules/`、`dist/`、`coverage/`、`*.tgz`、`.DS_Store`。
`.gitattributes`：`* text=auto eol=lf`。
`LICENSE`：MIT 全文，`Copyright (c) 2026 MyTrazen`。

安装依赖：
```bash
export PATH="$HOME/.capy/work/tools/node-v24.24.0-win-x64:$PATH"
npm install commander picomatch yaml
npm install -D typescript tsup vitest @types/node @types/picomatch
```

- [ ] **Step 2: 写类型与占位文件**

`src/version.ts`：
```ts
export const VERSION = "0.1.0";
```

`src/types.ts`：
```ts
export type Severity = "info" | "low" | "medium" | "high";
export type Conclusion = "PASS" | "NEEDS REVIEW" | "FAIL";
export type FileCategory = "source" | "test" | "docs" | "config" | "deps" | "generated" | "other";
export type ChangeStatus = "added" | "modified" | "deleted" | "renamed" | "copied";
export type TestStatus = "passed" | "failed" | "skipped" | "not-found" | "timeout";

export interface RawChangedFile {
  path: string;
  oldPath?: string;
  status: ChangeStatus;
  additions: number;
  deletions: number;
  binary: boolean;
  diff: string;
  before?: string | null;
  after?: string | null;
}

export interface ChangedFile extends RawChangedFile {
  category: FileCategory;
}

export interface ReceiptChange {
  path: string;
  oldPath?: string;
  status: ChangeStatus;
  additions: number;
  deletions: number;
  binary: boolean;
  category: FileCategory;
}

export interface RuleFinding {
  title: string;
  message: string;
  files?: string[];
}

export interface Finding extends RuleFinding {
  ruleId: string;
  severity: Severity;
}

export interface TestEvidence {
  status: TestStatus;
  command?: string;
  exitCode?: number | null;
  durationMs?: number;
  passed?: number;
  failed?: number;
  summary?: string;
}

export interface CategorySummary {
  files: number;
  additions: number;
  deletions: number;
}

export interface Receipt {
  schemaVersion: 1;
  toolVersion: string;
  generatedAt: string;
  base: string;
  head: string;
  task: string | null;
  summary: {
    files: number;
    additions: number;
    deletions: number;
    byCategory: Record<FileCategory, CategorySummary>;
  };
  changes: ReceiptChange[];
  scope: { assessed: boolean; note?: string };
  testEvidence: TestEvidence;
  findings: Finding[];
  conclusion: Conclusion;
  reasons: string[];
}
```

`src/rules/ids.ts`：
```ts
export const RULE_IDS = [
  "scope.out-of-scope",
  "scope.large-change",
  "sensitive.changed",
  "config.changed",
  "deps.new-dependency",
  "tests.deleted",
  "tests.missing",
  "tests.failed",
  "tests.timeout",
] as const;

export type RuleId = (typeof RULE_IDS)[number];
```

`src/cli.ts`（最小占位，Task 8 替换）：
```ts
import { Command } from "commander";
import { VERSION } from "./version.js";

const program = new Command();
program.name("agentreceipt").description("Acceptance receipts for AI coding agents").version(VERSION);
program.parse();
```

`src/bin.ts`：
```ts
import "./cli.js";
```

- [ ] **Step 3: 写失败的配置与包元数据测试**

`test/package.test.ts`：
```ts
import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { VERSION } from "../src/version.js";

describe("package metadata", () => {
  it("keeps VERSION in sync with package.json", async () => {
    const pkg = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
    expect(pkg.name).toBe("agentreceipt");
    expect(VERSION).toBe(pkg.version);
  });
});
```

`test/config.test.ts`：
```ts
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ConfigError, DEFAULT_CONFIG, loadConfig, parseConfig } from "../src/config.js";

const tmpDirs: string[] = [];
async function tmpDir() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "agentreceipt-config-"));
  tmpDirs.push(dir);
  return dir;
}
afterEach(async () => {
  await Promise.all(tmpDirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

describe("parseConfig", () => {
  it("returns defaults for empty text", () => {
    const { config, warnings } = parseConfig("", "test");
    expect(config).toEqual(DEFAULT_CONFIG);
    expect(warnings).toEqual([]);
  });

  it("merges overrides and replaces arrays", () => {
    const { config } = parseConfig(
      [
        "fail_on: medium",
        "scope:",
        "  max_files: 3",
        "  ignore_paths: ['docs/**']",
        "tests:",
        "  require_test_change: false",
        "rules:",
        "  tests.deleted: { enabled: false }",
        "  deps.new-dependency: { severity: low }",
      ].join("\n"),
      "test",
    );
    expect(config.fail_on).toBe("medium");
    expect(config.scope.max_files).toBe(3);
    expect(config.scope.max_lines).toBe(500);
    expect(config.scope.ignore_paths).toEqual(["docs/**"]);
    expect(config.tests.require_test_change).toBe(false);
    expect(config.tests.timeout_seconds).toBe(600);
    expect(config.rules["tests.deleted"]).toEqual({ enabled: false });
    expect(config.rules["deps.new-dependency"]).toEqual({ severity: "low" });
  });

  it("warns about unknown rule ids and drops them", () => {
    const { config, warnings } = parseConfig("rules:\n  nope.rule: { enabled: false }\n", "test");
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("nope.rule");
    expect(config.rules["nope.rule"]).toBeUndefined();
  });

  it("throws ConfigError on invalid YAML", () => {
    expect(() => parseConfig("a: [unclosed", "test")).toThrow(ConfigError);
  });

  it("throws ConfigError on non-object YAML", () => {
    expect(() => parseConfig("- a\n- b\n", "test")).toThrow(ConfigError);
  });

  it("throws ConfigError on invalid fail_on and severity", () => {
    expect(() => parseConfig("fail_on: sometimes", "test")).toThrow(ConfigError);
    expect(() => parseConfig("rules:\n  tests.deleted: { severity: critical }\n", "test")).toThrow(ConfigError);
    expect(() => parseConfig("scope:\n  max_files: -1\n", "test")).toThrow(ConfigError);
  });
});

describe("loadConfig", () => {
  it("returns defaults when .agentreceipt.yml is missing", async () => {
    const dir = await tmpDir();
    const loaded = await loadConfig({ cwd: dir });
    expect(loaded.source).toBe("default");
    expect(loaded.config).toEqual(DEFAULT_CONFIG);
  });

  it("loads .agentreceipt.yml from the working directory", async () => {
    const dir = await tmpDir();
    await writeFile(path.join(dir, ".agentreceipt.yml"), "fail_on: never\n");
    const loaded = await loadConfig({ cwd: dir });
    expect(loaded.source).toBe("file");
    expect(loaded.config.fail_on).toBe("never");
  });

  it("loads a custom config path", async () => {
    const dir = await tmpDir();
    await writeFile(path.join(dir, "custom.yml"), "scope:\n  max_files: 2\n");
    const loaded = await loadConfig({ cwd: dir, configPath: "custom.yml" });
    expect(loaded.config.scope.max_files).toBe(2);
  });

  it("rejects invalid config with ConfigError", async () => {
    const dir = await tmpDir();
    await writeFile(path.join(dir, ".agentreceipt.yml"), "fail_on: [oops\n");
    await expect(loadConfig({ cwd: dir })).rejects.toBeInstanceOf(ConfigError);
  });
});
```

- [ ] **Step 4: 运行测试确认失败**

Run: `npx vitest run test/config.test.ts test/package.test.ts`
Expected: FAIL —— `src/config.ts` 不存在。

- [ ] **Step 5: 实现 `src/config.ts`**

```ts
import { readFile } from "node:fs/promises";
import path from "node:path";
import { parse as parseYaml } from "yaml";
import { RULE_IDS, type RuleId } from "./rules/ids.js";
import type { Severity } from "./types.js";

export type FailOn = "high" | "medium" | "never";

export interface RuleOverride {
  enabled?: boolean;
  severity?: Severity;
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
    ignore_paths: ["README.md", "*.lock", "package-lock.json", "pnpm-lock.yaml", "yarn.lock"],
    sensitive_paths: [".github/**", ".env*", "infra/**", "docker*", "*.pem", "*.key"],
  },
  tests: { command: null, timeout_seconds: 600, require_test_change: true },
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

export async function loadConfig(opts: { cwd: string; configPath?: string }): Promise<LoadedConfig> {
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
```

- [ ] **Step 6: 运行测试、类型检查、构建**

Run: `npx vitest run test/config.test.ts test/package.test.ts && npm run typecheck && npm run build`
Expected: 测试全过；typecheck 无错误；`dist/cli.js` 生成且首行是 `#!/usr/bin/env node`。

- [ ] **Step 7: 提交**

```bash
git add -A
git commit -m "scaffold agentreceipt with config loader and shared types"
```

---

### Task 2: 文件分类器

**Files:**
- Create: `src/classify.ts`
- Test: `test/classify.test.ts`

**Interfaces:**
- Consumes: `FileCategory`（`src/types.ts`）
- Produces: `classifyFile(filePath: string, binary?: boolean): FileCategory`

- [ ] **Step 1: 写失败测试**

`test/classify.test.ts`：
```ts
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
```

- [ ] **Step 2: 运行确认失败**

Run: `npx vitest run test/classify.test.ts`
Expected: FAIL —— `src/classify.ts` 不存在。

- [ ] **Step 3: 实现 `src/classify.ts`**

签名 `export function classifyFile(filePath: string, binary = false): FileCategory`。规则按以下顺序匹配（先命中先返回）：

1. `binary` 为 true → `other`。
2. 把 `\` 换成 `/`，取小写路径 `p`、文件名 `base`、扩展名 `ext`（最后一个 `.` 之后，小写）、路径段数组 `segments`。
3. `deps`：文件名在 `package.json, package-lock.json, pnpm-lock.yaml, yarn.lock, bun.lock, bun.lockb, pyproject.toml, poetry.lock, uv.lock, Pipfile, Pipfile.lock, go.mod, go.sum, Cargo.toml, Cargo.lock` 中，或文件名匹配 `/^requirements.*\.txt$/`。
4. `generated`：任一路径段在 `dist, build, out, coverage, .next, .nuxt, target` 中，或扩展名在 `.map, .snap` 中，或文件名以 `.min.js` / `.min.css` 结尾，或文件名含 `.generated.`。
5. `test`：任一路径段在 `test, tests, __tests__, spec, specs, e2e, cypress` 中；或文件名匹配 `/(\.(test|spec)\.[cm]?[jt]sx?)$/`、`/^test_.+\.py$/`、`/^.+_test\.(py|go)$/`。
6. `docs`：任一路径段在 `docs, doc` 中；或扩展名在 `.md, .mdx, .rst, .txt` 中；或文件名在 `LICENSE, LICENSE.md, CHANGELOG.md, CONTRIBUTING.md` 中。
7. `config`：任一路径段在 `.github, .circleci, infra, k8s, terraform, deploy` 中；或文件名以 `.env` 开头、以 `Dockerfile` 开头、以 `docker-compose` 开头、等于 `Makefile`；或文件名匹配 `/^tsconfig.*\.json$/`、`/\.config\./`、`/^\.\w*rc/`、`/^\.(gitignore|gitattributes|editorconfig)$/`；或扩展名在 `.yml, .yaml, .toml, .ini, .cfg` 中。
8. `source`：扩展名在 `.ts, .tsx, .js, .jsx, .mjs, .cjs, .mts, .cts, .py, .go, .rs, .java, .kt, .swift, .rb, .php, .cs, .c, .cc, .cpp, .h, .hpp, .vue, .svelte, .html, .css, .scss, .less, .sql, .sh, .ps1, .lua, .dart` 中。
9. 其余 → `other`。

注意：`.snap` 在 `__snapshots__` 下，第 4 步先于第 5 步，因此 `.snap` 归 `generated`。

- [ ] **Step 4: 运行测试确认通过**

Run: `npx vitest run test/classify.test.ts && npm run typecheck`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git add src/classify.ts test/classify.test.ts
git commit -m "add file classifier"
```

---

### Task 3: Git 变更采集与配置的 ref 读取

**Files:**
- Create: `src/git.ts`, `test/helpers/repo.ts`, `test/git.test.ts`
- Modify: `src/config.ts`（`loadConfig` 支持 `ref`），`test/config.test.ts`（追加 ref 测试）

**Interfaces:**
- Consumes: `RawChangedFile`、`ChangeStatus`、`ConfigError`、`parseConfig`、`CONFIG_FILE`、`DEFAULT_CONFIG`
- Produces:
  - `runGit(cwd: string, args: string[]): Promise<{ stdout: string; stderr: string; exitCode: number }>`
  - `resolveBase(cwd: string, baseRef?: string): Promise<string>`
  - `headShort(cwd: string): Promise<string>`（失败返回 `"working-tree"`）
  - `collectChanges(cwd: string, baseSha: string): Promise<RawChangedFile[]>`
  - `readFileAtRef(cwd: string, ref: string, filePath: string): Promise<string | null>`
  - `loadConfig(opts: { cwd: string; configPath?: string; ref?: string }): Promise<LoadedConfig>`

- [ ] **Step 1: 写测试助手 `test/helpers/repo.ts`**

```ts
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export interface TempRepo {
  dir: string;
  git(...args: string[]): Promise<string>;
  write(filePath: string, content: string | Buffer): Promise<void>;
  remove(filePath: string): Promise<void>;
  commit(message?: string): Promise<void>;
  cleanup(): Promise<void>;
}

export async function createTempRepo(): Promise<TempRepo> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "agentreceipt-repo-"));
  const git = async (...args: string[]) => {
    const { stdout } = await execFileAsync("git", args, { cwd: dir, windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
    return stdout;
  };
  await git("init", "-q", "-b", "main");
  await git("config", "user.name", "AgentReceipt Test");
  await git("config", "user.email", "test@example.com");
  await git("config", "core.autocrlf", "false");
  await git("config", "commit.gpgsign", "false");
  return {
    dir,
    git,
    async write(filePath, content) {
      const full = path.join(dir, filePath);
      await mkdir(path.dirname(full), { recursive: true });
      await writeFile(full, content);
    },
    async remove(filePath) {
      await rm(path.join(dir, filePath), { force: true });
    },
    async commit(message = "commit") {
      await git("add", "-A");
      await git("commit", "-q", "--allow-empty", "-m", message);
    },
    async cleanup() {
      await rm(dir, { recursive: true, force: true });
    },
  };
}
```

- [ ] **Step 2: 写失败测试 `test/git.test.ts`**

覆盖以下用例（全部使用 `createTempRepo()`，`afterEach` 清理）：

1. `collectChanges` 识别 modified tracked 文件：base 提交 `src/app.ts` 两行；改写为三行并提交（或不提交、只在工作区改）；断言 `files` 含 `{ path: "src/app.ts", status: "modified", additions: 3, deletions: 2, binary: false, category 不在此层 }`，`before` 含旧内容、`after` 含新内容、`diff` 含 `+` 行。
2. 识别 added 的未跟踪文件（未 `git add`）：写入 `src/new.ts`，断言 `status: "added"`、`before: null`、`after` 为内容、`additions` 为行数、`diff` 每行以 `+` 开头。
3. 识别 deleted 文件：删除 base 中的文件，断言 `status: "deleted"`、`after: null`、`deletions` 正确。
4. 识别 rename：`git mv src/old.ts src/renamed.ts` 并提交，断言 `status: "renamed"`、`oldPath: "src/old.ts"`、`path: "src/renamed.ts"`。
5. 识别二进制文件：写入含 `\0` 字节的 `assets/logo.bin`，断言 `binary: true`，`before`/`after` 为 `undefined`。
6. 路径含空格和中文：`docs/我的 笔记.md` 被修改，断言 `path` 原样返回（不含引号或转义）。
7. 空变更集：`collectChanges(repo.dir, base)` 在没有任何改动时返回 `[]`。
8. `resolveBase`：不传 baseRef 时返回 `main` 的 sha；传 `HEAD~1` 返回上一提交 sha；传不存在的 ref 时 reject 且错误信息包含 `Base ref not found`。
9. `resolveBase` 在非 git 目录中 reject 且错误信息包含 `Not a git repository`。
10. `readFileAtRef`：存在的文件返回内容；不存在的返回 `null`。
11. `headShort` 返回非空短 sha；非 git 目录返回 `"working-tree"`。

测试骨架示例：
```ts
import { afterEach, describe, expect, it } from "vitest";
import { collectChanges, headShort, readFileAtRef, resolveBase } from "../src/git.js";
import { createTempRepo, type TempRepo } from "./helpers/repo.js";

let repo: TempRepo | null = null;
afterEach(async () => {
  await repo?.cleanup();
  repo = null;
});

describe("collectChanges", () => {
  it("collects modified tracked files with before/after/diff", async () => {
    repo = await createTempRepo();
    await repo.write("src/app.ts", "const a = 1;\nconst b = 2;\n");
    await repo.commit("base");
    const base = await resolveBase(repo.dir);
    await repo.write("src/app.ts", "const a = 1;\nconst b = 3;\nconst c = 4;\n");
    const files = await collectChanges(repo.dir, base);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatchObject({ path: "src/app.ts", status: "modified", additions: 2, deletions: 1, binary: false });
    expect(files[0].before).toContain("const b = 2;");
    expect(files[0].after).toContain("const c = 4;");
    expect(files[0].diff).toContain("+const c = 4;");
  });
});
```

- [ ] **Step 3: 运行确认失败**

Run: `npx vitest run test/git.test.ts`
Expected: FAIL —— `src/git.ts` 不存在。

- [ ] **Step 4: 实现 `src/git.ts`**

实现要点：

- `runGit`：`spawn("git", ["-c", "core.quotepath=false", ...args], { cwd, windowsHide: true })`，收集 stdout/stderr 为 utf8，`close` 时返回 `{ stdout, stderr, exitCode: code ?? 1 }`；`spawn` error 时返回 `exitCode: 127` 与 `stderr: message`。不抛异常。
- `resolveBase(cwd, baseRef?)`：
  - 传了 `baseRef`：`runGit(cwd, ["rev-parse", "--verify", `${baseRef}^{commit}`])`；失败抛 `Error(\`Base ref not found: ${baseRef}\`)`。
  - 没传：先检查 `git rev-parse --is-inside-work-tree`，失败抛 `Error(\`Not a git repository: ${cwd}\`)`；再依次尝试 `origin/main`、`origin/master`、`main`、`master` 的 `git merge-base HEAD <candidate>`，第一个 exitCode 0 的输出 trim 后返回；全失败抛 `Error("Could not determine base branch; pass --base <ref>")`。
- `headShort(cwd)`：`git rev-parse --short HEAD`，失败返回 `"working-tree"`。
- `readFileAtRef(cwd, ref, filePath)`：`git show <ref>:<filePath>`；exitCode 0 返回 stdout（去掉末尾一个换行？不，原样返回），否则 `null`。
- `collectChanges(cwd, baseSha)`：
  1. `git diff --name-status -z -M <baseSha>`：按 `\0` 切分；状态 `A`→added、`M`/`T`→modified、`D`→deleted、`Rxxx`→renamed（下一个字段为 oldPath）、`Cxxx`→copied（下一个字段为 oldPath）。
  2. `git diff --numstat -z -M <baseSha>`：解析每条记录；普通记录是 `add\tdel\tpath`；rename/copy 记录是 `add\tdel\t\0old\0new`（按 `\0` 分三段读取）；`-` 表示二进制，此时 `binary = true`、additions/deletions 记 0。用新路径与第 1 步合并。
  3. 未跟踪文件：`git ls-files --others --exclude-standard -z`，每个都是 `added`、deletions 0；用 `Buffer` 读文件，前 8000 字节含 `0` 则 `binary = true`，否则 `additions` 按 `/r?\n/` 切分并忽略末尾空串计数。
  4. 按 `path` 升序排序；只对前 300 个文件读取内容与 diff（其余 `diff: ""`、不设 `before`/`after`）。
  5. 文本文件（非 binary）：`before` = 对 tracked 文件用 `readFileAtRef(cwd, baseSha, oldPath ?? path)`（added 文件为 `null`）；`after` = 当前工作区内容（deleted 文件为 `null`）；若内容超过 512 KB 则不设置 `before`/`after`。`diff`：tracked 文件用 `git diff -M --no-color --unified=3 <baseSha> -- <path>`；未跟踪文件用 `after` 每行前加 `+`（空文件为空串）。
- `loadConfig` 增加 `ref?: string`：传了 `ref` 时用 `readFileAtRef(cwd, ref, CONFIG_FILE)`；返回 `null` 则返回默认配置（`source: "default"`）；否则 `parseConfig(text, `${ref}:${CONFIG_FILE}`)` 并把 `source` 改为 `"ref"`。

- [ ] **Step 5: 在 `test/config.test.ts` 追加 ref 测试并实现**

追加：
```ts
it("loads config from a git ref when ref is given", async () => {
  const repo = await createTempRepo();
  try {
    await repo.write(".agentreceipt.yml", "fail_on: medium\n");
    await repo.commit("base config");
    await repo.write(".agentreceipt.yml", "fail_on: never\n");
    await repo.commit("pr config");
    const loaded = await loadConfig({ cwd: repo.dir, ref: "HEAD~1" });
    expect(loaded.source).toBe("ref");
    expect(loaded.config.fail_on).toBe("medium");
  } finally {
    await repo.cleanup();
  }
});
```
（在 `test/config.test.ts` 顶部 import `createTempRepo`。）

- [ ] **Step 6: 运行测试与类型检查**

Run: `npx vitest run test/git.test.ts test/config.test.ts && npm run typecheck`
Expected: PASS。

- [ ] **Step 7: 提交**

```bash
git add src/git.ts src/config.ts test/helpers/repo.ts test/git.test.ts test/config.test.ts
git commit -m "collect changes from git with base-ref config loading"
```

---

### Task 4: 规则类型、规则引擎、范围与敏感规则

**Files:**
- Create: `src/rules/types.ts`, `src/rules/scope.ts`, `src/rules/sensitive.ts`, `src/rules/index.ts`, `src/engine.ts`
- Test: `test/rules-scope.test.ts`, `test/rules-sensitive.test.ts`, `test/engine.test.ts`

**Interfaces:**
- Consumes: `Config`、`DEFAULT_CONFIG`、`FailOn`、`ChangedFile`、`Finding`、`RuleFinding`、`Severity`、`TestEvidence`、`RuleId`
- Produces:
  - `RuleContext { changes: ChangedFile[]; task: string | null; config: Config; testEvidence: TestEvidence }`
  - `Rule { id: RuleId; defaultSeverity: Severity; evaluate(ctx: RuleContext): RuleFinding[] }`
  - `RULES: Rule[]`（本任务先含 scope + sensitive 四条，Task 5 补齐）
  - `ScopeAssessment { assessed: boolean; note?: string; anchors: string[]; outOfScope: string[] }`
  - `assessScope(changes: ChangedFile[], task: string | null, config: Config): ScopeAssessment`
  - `scopeRules: Rule[]`、`sensitiveRules: Rule[]`
  - `SEVERITY_RANK: Record<Severity, number>`
  - `runRules(ctx: RuleContext, rules?: Rule[]): Finding[]`
  - `computeConclusion(findings: Finding[], failOn: FailOn): { conclusion: Conclusion; reasons: string[] }`

- [ ] **Step 1: 写失败测试**

`test/rules-scope.test.ts` 覆盖：
- `assessScope`：变更 `src/auth/login.ts` + `src/billing/charge.ts`，任务 `"add rate limit to auth login"` → `assessed: true`，`anchors` 含 `auth`、`login`，`outOfScope` 为 `["src/billing/charge.ts"]`。
- 忽略路径：同一场景加 `README.md`，配置 `ignore_paths` 含 `README.md` → `outOfScope` 不含 `README.md`。
- 无任务（`null` 或空白）→ `assessed: false`，`note` 非空，`outOfScope: []`。
- 任务没有提到任何变更路径段（如任务 `"fix the bug"`）→ `assessed: false`，`note` 非空。
- 通用目录名不作锚点：任务 `"update src files"` 而只改了 `src/auth/login.ts` → `assessed: false`（`src` 在停用词表里）。
- `scope.out-of-scope` 规则：有越界文件时返回 1 条 finding，`title: "Out-of-scope changes"`，`files` 含越界路径；无越界时返回 `[]`。
- `scope.large-change`：11 个文件 → 1 条 finding（`title: "Large change"`）；10 个文件 501 行 → 1 条；10 个文件 500 行 → 0 条；修改配置 `max_files: 1` 后 2 个文件 → 1 条。

`test/rules-sensitive.test.ts` 覆盖：
- `.github/workflows/ci.yml`、`.env.local`、`infra/main.tf` 命中 `sensitive.changed`，`title: "Sensitive files changed"`，`files` 列出全部命中路径。
- `src/app.ts` 不命中。
- `.agentreceipt.yml` 命中 `config.changed`，`title: "Verdict config changed"`；其他文件不命中。

`test/engine.test.ts` 覆盖：
- `runRules` 按规则顺序返回 finding，并带上 `ruleId` 与默认 `severity`。
- 用一个自定义规则列表（`[{ id: "tests.deleted", defaultSeverity: "high", evaluate: () => [{ title: "Deleted", message: "x" }] }]`，因为 Task 4 时 `tests.deleted` 还不在 `RULES` 里）测试覆盖：配置 `rules: { "tests.deleted": { enabled: false } }` 时跳过该规则；`{ severity: "low" }` 时 finding 级别被覆盖。
- `computeConclusion`：无 finding → PASS，`reasons` 为 `["No medium or higher findings."]`；只有 low → PASS；有 medium → NEEDS REVIEW 且 reasons 含该 finding 的 ruleId；有 high 且 `failOn: "high"` → FAIL；有 high 且 `failOn: "never"` → NEEDS REVIEW；有 medium 且 `failOn: "medium"` → FAIL。

测试里构造 `ChangedFile` 的小助手（放在各测试文件内或 `test/helpers/fixtures.ts`）：
```ts
export function change(path: string, overrides: Partial<ChangedFile> = {}): ChangedFile {
  return {
    path,
    status: "modified",
    additions: 1,
    deletions: 0,
    binary: false,
    diff: "",
    category: "source",
    ...overrides,
  };
}
```

- [ ] **Step 2: 运行确认失败**

Run: `npx vitest run test/rules-scope.test.ts test/rules-sensitive.test.ts test/engine.test.ts`
Expected: FAIL —— 模块不存在。

- [ ] **Step 3: 实现 `src/rules/types.ts`**

```ts
import type { Config } from "../config.js";
import type { ChangedFile, RuleFinding, Severity, TestEvidence } from "../types.js";
import type { RuleId } from "./ids.js";

export interface RuleContext {
  changes: ChangedFile[];
  task: string | null;
  config: Config;
  testEvidence: TestEvidence;
}

export interface Rule {
  id: RuleId;
  defaultSeverity: Severity;
  evaluate(ctx: RuleContext): RuleFinding[];
}
```

- [ ] **Step 4: 实现 `src/rules/scope.ts`**

要点：
- `STOP_SEGMENTS = new Set(["src", "lib", "libs", "app", "apps", "packages", "pkg", "index", "main", "test", "tests", "__tests__", "spec", "specs", "docs", "doc", "dist", "build", "out", "internal", "cmd", "utils", "common", "types", "config", "configs", "scripts", "assets", "public", "static"])`。
- `pathSegments(filePath)`：按 `/` 切分，最后一段去掉扩展名；全部小写，过滤长度 < 2 或命中 `STOP_SEGMENTS` 的段。
- `isIgnored(filePath, config)`：`config.scope.ignore_paths.some((g) => picomatch.isMatch(filePath, g, { dot: true, nocase: true }))`。
- `assessScope`：`task` 为空 → 未评估，`note: "No task description provided; scope was not assessed."`。`taskLower = task.toLowerCase()`；`anchors` = 所有变更文件 `pathSegments` 的去重并集里被 `taskLower.includes(seg)` 命中的段。`anchors` 为空 → 未评估，`note: "Task description did not mention any changed paths or modules; scope was not assessed."`。`outOfScope` = 不满足忽略规则、且 `pathSegments(path)` 与 `anchors` 无交集的变更路径（按原顺序）。
- `scopeRules`：
  - `scope.out-of-scope` / medium：`assessScope` 后 `assessed && outOfScope.length > 0` → `[{ title: "Out-of-scope changes", message: \`Files not mentioned in the task: ${outOfScope.join(", ")}\`, files: outOfScope }]`。
  - `scope.large-change` / low：`files = changes.length`，`lines = sum(additions + deletions)`；`files > max_files || lines > max_lines` → `[{ title: "Large change", message: \`${files} files changed, ${lines} lines changed (limits: ${max_files} files, ${max_lines} lines)\` }]`。

- [ ] **Step 5: 实现 `src/rules/sensitive.ts`**

`isMatch(filePath, globs)` 用 `picomatch.isMatch(filePath, glob, { dot: true, nocase: true })`。
- `sensitive.changed` / high：命中 `config.scope.sensitive_paths` 的文件非空 → `[{ title: "Sensitive files changed", message: \`Changes touch sensitive paths: ${files.join(", ")}\`, files }]`。
- `config.changed` / high：`changes.filter(c => c.path === ".agentreceipt.yml")` 非空 → `[{ title: "Verdict config changed", message: "The .agentreceipt.yml file was modified; in CI the base branch config is used instead.", files: [".agentreceipt.yml"] }]`。

- [ ] **Step 6: 实现 `src/rules/index.ts` 与 `src/engine.ts`**

`src/rules/index.ts`（Task 5 会追加 deps/tests）：
```ts
import { scopeRules } from "./scope.js";
import { sensitiveRules } from "./sensitive.js";
import type { Rule } from "./types.js";

export type { Rule, RuleContext } from "./types.js";
export { assessScope } from "./scope.js";

export const RULES: Rule[] = [...scopeRules, ...sensitiveRules];
```

`src/engine.ts`：
```ts
import type { Config, FailOn } from "./config.js";
import type { Conclusion, Finding, Severity } from "./types.js";
import { RULES } from "./rules/index.js";
import type { Rule, RuleContext } from "./rules/types.js";

export const SEVERITY_RANK: Record<Severity, number> = { info: 0, low: 1, medium: 2, high: 3 };

export function runRules(ctx: RuleContext, rules: Rule[] = RULES): Finding[] {
  const findings: Finding[] = [];
  for (const rule of rules) {
    const override = ctx.config.rules[rule.id];
    if (override?.enabled === false) continue;
    const severity = override?.severity ?? rule.defaultSeverity;
    for (const finding of rule.evaluate(ctx)) {
      findings.push({ ...finding, ruleId: rule.id, severity });
    }
  }
  return findings;
}

export function computeConclusion(findings: Finding[], failOn: FailOn): { conclusion: Conclusion; reasons: string[] } {
  const describe = (f: Finding) => `${f.severity} ${f.ruleId}: ${f.title}`;
  const highest = findings.reduce((max, f) => Math.max(max, SEVERITY_RANK[f.severity]), -1);
  if (failOn !== "never" && highest >= SEVERITY_RANK[failOn]) {
    return {
      conclusion: "FAIL",
      reasons: findings.filter((f) => SEVERITY_RANK[f.severity] >= SEVERITY_RANK[failOn]).map(describe),
    };
  }
  const review = findings.filter((f) => SEVERITY_RANK[f.severity] >= SEVERITY_RANK.medium);
  if (review.length > 0) {
    return { conclusion: "NEEDS REVIEW", reasons: review.map(describe) };
  }
  return { conclusion: "PASS", reasons: ["No medium or higher findings."] };
}
```

- [ ] **Step 7: 运行测试与类型检查**

Run: `npx vitest run test/rules-scope.test.ts test/rules-sensitive.test.ts test/engine.test.ts && npm run typecheck`
Expected: PASS。

- [ ] **Step 8: 提交**

```bash
git add src/rules src/engine.ts test/rules-scope.test.ts test/rules-sensitive.test.ts test/engine.test.ts test/helpers/fixtures.ts
git commit -m "add rule engine with scope and sensitive-file rules"
```

---

### Task 5: 依赖与测试相关规则

**Files:**
- Create: `src/rules/deps.ts`, `src/rules/tests.ts`
- Modify: `src/rules/index.ts`（把 `depsRules`、`testsRules` 加进 `RULES`，放在 sensitive 之后、tests 之前：`[...scopeRules, ...sensitiveRules, ...depsRules, ...testsRules]`）
- Test: `test/rules-deps.test.ts`, `test/rules-tests.test.ts`

**Interfaces:**
- Consumes: `Rule`、`RuleContext`、`ChangedFile`、`TestEvidence`
- Produces:
  - `detectNewDependencies(file: ChangedFile): string[]`
  - `depsRules: Rule[]`（`deps.new-dependency` / medium）
  - `testsRules: Rule[]`（`tests.deleted` / high、`tests.missing` / medium、`tests.failed` / high、`tests.timeout` / medium）

- [ ] **Step 1: 写失败测试**

`test/rules-deps.test.ts` 覆盖：
- `package.json` 的 `before` 含 `dependencies: { "zod": "^3.0.0" }`，`after` 含 `zod` 和新增的 `"picomatch": "^4.0.0"` → `detectNewDependencies` 返回 `["picomatch"]`。
- `devDependencies` 新增也识别；删除依赖不返回；`before: null` 时把 `after` 中所有依赖视为新增。
- `requirements.txt` 新增 `requests==2.32.0`，已有 `flask>=3` → 返回 `["requests"]`；注释行和 `-r other.txt` 被忽略。
- `go.mod` 新增 `require github.com/gin-gonic/gin v1.10.0` → 返回该模块。
- `Cargo.toml` 在 `[dependencies]` 下新增 `serde = "1"` → 返回 `["serde"]`；`[dependencies.serde]` 表格形式也识别。
- lockfile（`package-lock.json`、`pnpm-lock.yaml`）即使 before/after 变化也返回 `[]`。
- 非 deps 类别的文件返回 `[]`。
- 规则 `deps.new-dependency` 跨多个清单聚合为 1 条 finding：`title: "New dependencies added"`，`message` 含文件名与依赖名，`files` 为涉及的清单路径。

`test/rules-tests.test.ts` 覆盖：
- `tests.deleted`：删除 `src/a.test.ts`（`category: "test", status: "deleted"`）→ 1 条 finding，`title: "Tests deleted or skipped"`，`message` 含文件名。
- 在测试文件 diff 新增行里加入 `it.skip(` 或 `@pytest.mark.skip` → 1 条 finding。
- 普通新增测试代码（`it("works", ...)`）不触发。
- `tests.missing`：修改 `src/auth/login.ts`，无测试改动，`require_test_change: true` → 1 条 finding，`title: "Source changes without tests"`，`files: ["src/auth/login.ts"]`。
- 同时修改 `src/auth/login.test.ts` → 不触发。
- 修改 `src/auth/index.ts`，新增 `src/auth/__tests__/index.test.ts` → 不触发（目录相邻）。
- `require_test_change: false` → 不触发。
- 只有测试文件改动、没有源码改动 → 不触发。
- `tests.failed`：`testEvidence = { status: "failed", command: "npm test", exitCode: 1, summary: "1 failed" }` → 1 条 finding，`title: "Tests failed"`，`message` 含命令和退出码；`status: "passed"` 不触发。
- `tests.timeout`：`{ status: "timeout", command: "npm test" }` → 1 条 finding，`title: "Test run timed out"`。

- [ ] **Step 2: 运行确认失败**

Run: `npx vitest run test/rules-deps.test.ts test/rules-tests.test.ts`
Expected: FAIL。

- [ ] **Step 3: 实现 `src/rules/deps.ts`**

`detectNewDependencies(file: ChangedFile): string[]`（仅处理 `category === "deps"` 且文件名属于以下四种清单；lockfile 返回 `[]`）：
- `package.json`：`JSON.parse` `before ?? "{}"` 与 `after ?? "{}"`（解析失败返回 `[]`）；合并 `dependencies`、`devDependencies`、`peerDependencies`、`optionalDependencies` 四个对象的 key；返回在 after 中而不在 before 中的 key（保持 after 顺序）。
- `requirements*.txt`：每行 `trim()`，跳过空行、`#` 开头、`-` 开头；取 `split(/[<>=!~;@\[\s]/)[0].toLowerCase()`；返回 after 有而 before 没有的名字。
- `go.mod`：逐行匹配；`require (` 块内的 `^\s*([A-Za-z0-9._~\-/]+)\s+v\S+` 和单行 `^require\s+([A-Za-z0-9._~\-/]+)\s+v\S+`；比较 before/after 集合。
- `Cargo.toml`：按行扫描，跟踪 `[section]`；依赖 section 为 `dependencies`、`dev-dependencies`、`build-dependencies`、`workspace.dependencies` 或以 `.dependencies` 结尾；section 内 `^([A-Za-z0-9_-]+)\s*=` 的 key 计入；表格形式 `[dependencies.foo]` / `[dev-dependencies.foo]` 取最后一段作为名字；比较 before/after 集合。

`deps.new-dependency` / medium：遍历 `ctx.changes`，对 `detectNewDependencies` 非空的文件收集 `${file.path}: ${deps.join(", ")}`；汇总为一条 finding（`message = parts.join("; ")`，`files = 涉及路径`）。

- [ ] **Step 4: 实现 `src/rules/tests.ts`**

- `SKIP_PATTERNS`：`[/\.skip\s*\(/, /\bxit\s*\(/, /\bxdescribe\s*\(/, /@pytest\.mark\.skip/, /\bt\.Skip\s*\(/, /#\[ignore\]/]`。
- `addedLines(diff)`：按 `\n` 切分，保留以 `+` 开头且不以 `+++` 开头的行，去掉首个 `+`。
- `tests.deleted` / high：删除的测试文件（`category === "test" && status === "deleted"`）；以及测试文件（`category === "test"`）的 `addedLines(diff)` 命中任一 `SKIP_PATTERNS`。两部分任一非空 → 一条 finding：`title: "Tests deleted or skipped"`，`message` 拼接 `Deleted test files: ...` 与 `Added skip markers in: ...`（只出现存在的部分），`files` 为去重并集。
- `tests.missing` / medium：仅当 `config.tests.require_test_change` 为 true。源码文件 = `category === "source" && status !== "deleted"`；改动的测试文件 = `category === "test" && status !== "deleted"`。对每个源码文件取 `stem`（basename 去扩展名；若为 `index` 或 `main` 则用父目录名）和 `dir`（`path.posix.dirname`）；若存在改动测试文件满足「测试路径含 `stem`」或「测试路径以 `dir + "/"` 开头（`dir` 为 `.` 时等价于同根目录且文件名含 stem 已被前一条覆盖）」则视为有测试；否则加入 `missing`。`missing` 非空 → `[{ title: "Source changes without tests", message: \`No related test changes for: ${missing.join(", ")}\`, files: missing }]`。
- `tests.failed` / high：`ctx.testEvidence.status === "failed"` → `[{ title: "Tests failed", message: \`Test command failed (${command ?? "unknown command"}, exit code ${exitCode ?? "?"})${summary ? `: ${summary}` : ""}\`, files: [] }]`（不设 `files` 字段）。
- `tests.timeout` / medium：`status === "timeout"` → `[{ title: "Test run timed out", message: \`Test command exceeded the timeout (${command ?? "unknown command"}).\` }]`。

- [ ] **Step 5: 更新 `src/rules/index.ts`**

```ts
import { scopeRules } from "./scope.js";
import { sensitiveRules } from "./sensitive.js";
import { depsRules } from "./deps.js";
import { testsRules } from "./tests.js";
import type { Rule } from "./types.js";

export type { Rule, RuleContext } from "./types.js";
export { assessScope } from "./scope.js";

export const RULES: Rule[] = [...scopeRules, ...sensitiveRules, ...depsRules, ...testsRules];
```

- [ ] **Step 6: 运行测试与类型检查**

Run: `npx vitest run test/rules-deps.test.ts test/rules-tests.test.ts test/engine.test.ts && npm run typecheck`
Expected: PASS。

- [ ] **Step 7: 提交**

```bash
git add src/rules/deps.ts src/rules/tests.ts src/rules/index.ts test/rules-deps.test.ts test/rules-tests.test.ts
git commit -m "add dependency and test-coverage rules"
```

---

### Task 6: 测试命令探测与执行

**Files:**
- Create: `src/test-runner.ts`
- Test: `test/test-runner.test.ts`

**Interfaces:**
- Consumes: `TestEvidence`、`createTempRepo`
- Produces:
  - `detectTestCommand(cwd: string): Promise<string | null>`
  - `parseTestCounts(output: string): { passed?: number; failed?: number }`
  - `runTests(opts: { cwd: string; command: string | null; timeoutMs: number }): Promise<TestEvidence>`

- [ ] **Step 1: 写失败测试 `test/test-runner.test.ts`**

覆盖：
- 探测：`package.json` 有 `"scripts": { "test": "vitest run" }` → `npm test`；同目录有 `pnpm-lock.yaml` → `pnpm test`；有 `yarn.lock` → `yarn test`；`"test": "echo \"Error: no test specified\" && exit 1"` → 不选它，继续探测（无其他则 `null`）。
- `pyproject.toml` 含 `[tool.pytest.ini_options]` → `pytest -q`；`pytest.ini` 存在 → `pytest -q`。
- `Makefile` 含 `test:` 目标（无 package.json / pytest）→ `make test`。
- 空目录 → `null`。
- `parseTestCounts("Tests  2 failed | 40 passed (42)")` → `{ passed: 40, failed: 2 }`；`parseTestCounts("42 passed in 1.2s")` → `{ passed: 42 }`；无数字 → `{}`。
- `runTests`：`command: null` → `{ status: "not-found" }`。
- 通过：`node -e "console.log('2 passed'); process.exit(0)"` → `status: "passed"`、`exitCode: 0`、`passed: 2`、`durationMs >= 0`、`command` 为原命令。
- 失败：`node -e "console.log('1 failed'); process.exit(1)"` → `status: "failed"`、`exitCode: 1`、`failed: 1`、`summary` 含 `1 failed`。
- 超时：`node -e "setTimeout(() => {}, 10000)"`，`timeoutMs: 500` → `status: "timeout"`（用例本身在 30s 内结束，且进程被杀掉）。

- [ ] **Step 2: 运行确认失败**

Run: `npx vitest run test/test-runner.test.ts`
Expected: FAIL。

- [ ] **Step 3: 实现 `src/test-runner.ts`**

要点：
- `detectTestCommand` 顺序：
  1. 读 `package.json`（不存在或解析失败则跳过）；`scripts.test` 为非空字符串且不含 `no test specified` 时，按 lockfile 选命令：`pnpm-lock.yaml` → `pnpm test`，`yarn.lock` → `yarn test`，`bun.lock`/`bun.lockb` → `bun run test`，否则 `npm test`。
  2. `pytest.ini` 存在，或 `pyproject.toml` 文本含 `[tool.pytest`，或 `tests/` 目录存在且含匹配 `/^test_.+\.py$/` 的文件 → `pytest -q`。
  3. `Makefile` 文本匹配 `/^test\s*:/m` → `make test`。
  4. 返回 `null`。
- `parseTestCounts`：`/(\d+)\s+passed/i` 取 `passed`，`/(\d+)\s+failed/i` 取 `failed`。
- `runTests`：`command` 为 `null` → `{ status: "not-found" }`。用 `spawn(command, { cwd, shell: true, windowsHide: true, detached: process.platform !== "win32" })`；收集 stdout/stderr；`timeoutMs` 后若未退出：win32 用 `spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"])`，其他平台 `process.kill(-child.pid, "SIGKILL")`，并标记超时；`close` 时（未超时）`exitCode === 0 ? "passed" : "failed"`。返回 `{ status, command, exitCode, durationMs, ...counts, summary }`，`summary` 为合并输出中最后一个非空行 `trim().slice(0, 200)`。超时返回 `{ status: "timeout", command, durationMs, summary }`。

- [ ] **Step 4: 运行测试与类型检查**

Run: `npx vitest run test/test-runner.test.ts && npm run typecheck`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git add src/test-runner.ts test/test-runner.test.ts
git commit -m "detect and run repository test commands with timeout"
```

---

### Task 7: Receipt 组装与 Markdown/JSON 渲染

**Files:**
- Modify: `src/engine.ts`（追加 `buildReceipt`）
- Create: `src/render.ts`
- Test: `test/build-receipt.test.ts`, `test/render.test.ts`

**Interfaces:**
- Consumes: `classifyFile`、`assessScope`、`runRules`、`computeConclusion`、`RULES`、`VERSION`、全部类型
- Produces:
  - `BuildReceiptInput { base: string; head: string; task: string | null; rawChanges: RawChangedFile[]; config: Config; testEvidence: TestEvidence; toolVersion: string; now?: Date }`
  - `buildReceipt(input: BuildReceiptInput): Receipt`
  - `COMMENT_MARKER = "<!-- agentreceipt -->"`
  - `renderMarkdown(receipt: Receipt): string`
  - `renderJson(receipt: Receipt): string`

- [ ] **Step 1: 写失败测试**

`test/build-receipt.test.ts` 覆盖：
- 输入 2 个文件（`src/auth/login.ts` 改动 + `package.json` 新增依赖），`task: "update auth login"`，`testEvidence: { status: "skipped" }`，`now: new Date("2026-12-30T12:00:00.000Z")`，`toolVersion: "0.1.0"`：
  - `schemaVersion === 1`、`toolVersion === "0.1.0"`、`generatedAt === "2026-12-30T12:00:00.000Z"`。
  - `summary.files === 2`；`summary.byCategory` 含全部 7 个类别且未出现的类别为 `{ files: 0, additions: 0, deletions: 0 }`。
  - `changes[0]` 不含 `diff`、`before`、`after` 字段，且 `category` 已填。
  - `scope.assessed === true`。
  - `findings` 含 `tests.missing` 和 `deps.new-dependency`。
  - `conclusion === "NEEDS REVIEW"`，`reasons.length >= 2`。
- 无变更 → `conclusion: "PASS"`、`summary.files === 0`、`reasons` 为 `["No medium or higher findings."]`。
- 配置 `fail_on: "medium"` 且有 medium finding → `FAIL`。

`test/render.test.ts` 覆盖：
- `renderMarkdown` 输出以 `<!-- agentreceipt -->` 开头；包含 `**Conclusion: NEEDS REVIEW**`、`## What changed`、`## Scope`、`## Test evidence`、`## Findings`、`## Conclusion basis`。
- 包含改动文件路径、规则 id、finding 标题、测试状态（如 `- Status: skipped`）。
- 无 finding 时包含 `No findings.`；`scope.assessed === false` 时 Scope 段显示 `Not assessed` 和 `note`。
- 表格单元格里的 `|` 被转义为 `\|`，换行替换为空格。
- `renderJson(receipt)` 可 `JSON.parse` 且与 receipt 深相等。

- [ ] **Step 2: 运行确认失败**

Run: `npx vitest run test/build-receipt.test.ts test/render.test.ts`
Expected: FAIL。

- [ ] **Step 3: 在 `src/engine.ts` 追加 `buildReceipt`**

```ts
export interface BuildReceiptInput {
  base: string;
  head: string;
  task: string | null;
  rawChanges: RawChangedFile[];
  config: Config;
  testEvidence: TestEvidence;
  toolVersion: string;
  now?: Date;
}

export function buildReceipt(input: BuildReceiptInput): Receipt {
  const changes: ChangedFile[] = input.rawChanges.map((file) => ({
    ...file,
    category: classifyFile(file.path, file.binary),
  }));
  const byCategory = Object.fromEntries(
    CATEGORIES.map((c) => [c, { files: 0, additions: 0, deletions: 0 }]),
  ) as Record<FileCategory, CategorySummary>;
  for (const file of changes) {
    const bucket = byCategory[file.category];
    bucket.files += 1;
    bucket.additions += file.additions;
    bucket.deletions += file.deletions;
  }
  const assessment = assessScope(changes, input.task, input.config);
  const findings = runRules({ changes, task: input.task, config: input.config, testEvidence: input.testEvidence });
  const { conclusion, reasons } = computeConclusion(findings, input.config.fail_on);
  return {
    schemaVersion: 1,
    toolVersion: input.toolVersion,
    generatedAt: (input.now ?? new Date()).toISOString(),
    base: input.base,
    head: input.head,
    task: input.task,
    summary: {
      files: changes.length,
      additions: changes.reduce((sum, f) => sum + f.additions, 0),
      deletions: changes.reduce((sum, f) => sum + f.deletions, 0),
      byCategory,
    },
    changes: changes.map(({ path, oldPath, status, additions, deletions, binary, category }) => ({
      path,
      ...(oldPath ? { oldPath } : {}),
      status,
      additions,
      deletions,
      binary,
      category,
    })),
    scope: { assessed: assessment.assessed, ...(assessment.note ? { note: assessment.note } : {}) },
    testEvidence: input.testEvidence,
    findings,
    conclusion,
    reasons,
  };
}
```
（`CATEGORIES: FileCategory[] = ["source", "test", "docs", "config", "deps", "generated", "other"]` 定义在 `engine.ts`。）

- [ ] **Step 4: 实现 `src/render.ts`**

`renderMarkdown` 模板（`CATEGORY_LABELS`：source→Source、test→Tests、docs→Docs、config→Config、deps→Dependencies、generated→Generated、other→Other；文件数 `1 file` / `N files`）：

```markdown
<!-- agentreceipt -->
# AgentReceipt

**Conclusion: <PASS | NEEDS REVIEW | FAIL>**

_Generated by agentreceipt <toolVersion> at <generatedAt>_

**Task:** <task 或 "(none)">

## What changed

**Total:** <N> files, +<additions> / -<deletions>

- Source: 2 files, +10 / -2
- Tests: 1 file, +5 / -0
（列出全部 7 个类别）

| File | Category | Status | + | - |
|---|---|---|---|---|
| `src/a.ts` | source | modified | 10 | 2 |

## Scope

- **Assessed:** yes (anchors: auth, login)
- **Out of scope:** `src/billing/charge.ts`
（未评估时：`- **Assessed:** no — <note>`）

## Test evidence

- **Status:** passed
- **Command:** `npm test`
- **Exit code:** 0
- **Duration:** 1.2s
- **Passed:** 42
- **Failed:** 0
- **Summary:** Tests 42 passed
（只输出存在值的字段；skipped/not-found 只输出 Status）

## Findings

| Severity | Rule | Title | Details |
|---|---|---|---|
| medium | `deps.new-dependency` | New dependencies added | package.json: zod |
（无 finding 时输出 `No findings.`）

## Conclusion basis

- medium deps.new-dependency: New dependencies added
```

细节：`Duration` 用 `${(durationMs / 1000).toFixed(1)}s`；表格单元格转义：`String(value).replace(/\|/g, "\\|").replace(/\r?\n/g, " ")`；文件列表里反引号包裹路径；`renderJson(receipt)` 返回 `JSON.stringify(receipt, null, 2)`。

- [ ] **Step 5: 运行测试与类型检查**

Run: `npx vitest run test/build-receipt.test.ts test/render.test.ts test/engine.test.ts && npm run typecheck`
Expected: PASS。

- [ ] **Step 6: 提交**

```bash
git add src/engine.ts src/render.ts test/build-receipt.test.ts test/render.test.ts
git commit -m "build receipts and render markdown/json"
```

---

### Task 8: `check` 流程与完整 CLI

**Files:**
- Create: `src/check.ts`
- Modify: `src/cli.ts`（替换占位）、`src/bin.ts`
- Test: `test/check.test.ts`, `test/cli.test.ts`

**Interfaces:**
- Consumes: `loadConfig`、`ConfigError`、`FailOn`、`resolveBase`、`headShort`、`collectChanges`、`detectTestCommand`、`runTests`、`buildReceipt`、`renderMarkdown`、`renderJson`、`VERSION`
- Produces:
  - `CheckOptions { cwd: string; base?: string; task?: string; taskFile?: string; testCmd?: string; noTests?: boolean; configPath?: string; configRef?: string; failOn?: FailOn; json?: boolean }`
  - `CheckIO { stdout: (s: string) => void; stderr: (s: string) => void }`
  - `UserError extends Error`
  - `runCheck(opts: CheckOptions, io: CheckIO): Promise<{ exitCode: number; receipt: Receipt }>`
  - `runCli(argv: string[], io?: CheckIO, cwd?: string): Promise<number>`

- [ ] **Step 1: 写失败测试 `test/check.test.ts`**

用 `createTempRepo()`，覆盖：
1. 无变更：`runCheck({ cwd, noTests: true }, io)` → `exitCode: 0`、`receipt.conclusion === "PASS"`、`summary.files === 0`，stdout 以 `<!-- agentreceipt -->` 开头。
2. 源码改动无测试：base 提交 `src/app.ts`，改一行后运行（`noTests: true`）→ `conclusion: "NEEDS REVIEW"`、`exitCode: 0`、findings 含 `tests.missing`。
3. 越界 + 新依赖：base 提交 `src/auth/login.ts`、`src/billing/charge.ts`、`package.json`；修改三者（`package.json` 新增依赖）；`task: "add rate limit to auth login"`，`noTests: true` → findings 含 `scope.out-of-scope` 与 `deps.new-dependency`；再传 `failOn: "medium"` → `conclusion: "FAIL"`、`exitCode: 1`。
4. `testCmd` 失败命令（`node -e "process.exit(1)"`）→ findings 含 `tests.failed`、`conclusion: "FAIL"`、`exitCode: 1`。
5. `testCmd` 通过命令（`node -e "console.log('2 passed')"`）→ `testEvidence.status === "passed"`、`passed: 2`。
6. `noTests: true` → `testEvidence.status === "skipped"`，不执行命令。
7. `json: true` → stdout 可 `JSON.parse`，`schemaVersion === 1`。
8. `taskFile`：临时目录外写任务文件，读取后 `receipt.task` 与之匹配。
9. 不存在的 base：`base: "no-such-ref"` → reject，错误信息含 `Base ref not found`。
10. 非 git 目录：reject，错误信息含 `Not a git repository`。
11. 配置文件来自 `configRef`：base 分支 `.agentreceipt.yml` 设 `fail_on: never`，工作区版本设 `fail_on: high`，有 high finding 时用 `configRef: "HEAD"` 跑 → 结论不是 FAIL。

- [ ] **Step 2: 写失败测试 `test/cli.test.ts`**

覆盖：
1. `runCli(["--version"], io)` → 返回 0，stdout 含 `0.1.0`。
2. 非 git 目录里 `runCli(["check", "--no-tests"], io, dir)` → 返回 2，stderr 含 `Not a git repository`。
3. 无效配置（`.agentreceipt.yml` 写 `fail_on: [oops`）→ 返回 2，stderr 含 `Invalid config`。
4. 正常仓库 `runCli(["check", "--no-tests", "--json", "--out", "receipt.json"], io, repo.dir)` → 返回 0，stdout 是合法 JSON，`repo.dir/receipt.json` 存在且可解析。
5. `--fail-on medium` 在有 medium finding 的仓库 → 返回 1。
6. `--no-tests` 时 `receipt.testEvidence.status === "skipped"`（通过 `--json` 输出断言）。

- [ ] **Step 3: 运行确认失败**

Run: `npx vitest run test/check.test.ts test/cli.test.ts`
Expected: FAIL。

- [ ] **Step 4: 实现 `src/check.ts`**

要点（签名见 Interfaces）：
1. `task`：`opts.task ?? (opts.taskFile ? await readFile(path.resolve(opts.cwd, opts.taskFile), "utf8") : undefined)`；读取失败抛 `UserError(\`Cannot read task file: ...\`)`；`task?.trim()` 为空则视为 `null`。
2. `loaded = await loadConfig({ cwd: opts.cwd, configPath: opts.configPath, ref: opts.configRef })`；每条 warning 写 `io.stderr(\`warning: ${w}\n\`)`。
3. `config = opts.failOn ? { ...loaded.config, fail_on: opts.failOn } : loaded.config`。
4. `baseSha = await resolveBase(opts.cwd, opts.base)`（错误信息原样向上抛，CLI 统一处理）。
5. `raw = await collectChanges(opts.cwd, baseSha)`。
6. 测试证据：`noTests` → `{ status: "skipped" }`；否则 `command = opts.testCmd ?? config.tests.command ?? await detectTestCommand(opts.cwd)`；`command` 存在 → `await runTests({ cwd, command, timeoutMs: config.tests.timeout_seconds * 1000 })`；否则 `{ status: "not-found" }`。
7. `receipt = buildReceipt({ base: baseSha, head: await headShort(opts.cwd), task, rawChanges: raw, config, testEvidence, toolVersion: VERSION })`。
8. 输出：`const output = opts.json ? renderJson(receipt) : renderMarkdown(receipt); io.stdout(output.endsWith("\n") ? output : output + "\n");`。
9. `exitCode = receipt.conclusion === "FAIL" ? 1 : 0`；返回 `{ exitCode, receipt }`。

- [ ] **Step 5: 实现 `src/cli.ts` 与 `src/bin.ts`**

`src/cli.ts` 要点：
```ts
export async function runCli(
  argv: string[],
  io: CheckIO = { stdout: (s) => process.stdout.write(s), stderr: (s) => process.stderr.write(s) },
  cwd: string = process.cwd(),
): Promise<number>
```
- 每次调用新建 `new Command()`；`program.exitOverride()`；`program.configureOutput({ writeOut: (s) => io.stdout(s), writeErr: (s) => io.stderr(s) })`；`.name("agentreceipt").description(...).version(VERSION)`。
- `check` 子命令选项：`--base <ref>`、`--task <text>`、`--task-file <path>`、`--test-cmd <cmd>`、`--no-tests`、`--config <path>`、`--config-ref <ref>`、`--json`、`--out <path>`、`--fail-on <level>`。action：调用 `runCheck`，`noTests: opts.tests === false`；若 `--out` 则 `writeFile(path.resolve(cwd, out), output)`（与 stdout 相同内容）；返回 `exitCode`。
- `post` 子命令在 Task 9 添加。
- 捕获异常：`ConfigError`、`UserError`、`resolveBase` 抛出的普通 `Error`（错误信息以 `Base ref not found`、`Not a git repository`、`Could not determine base branch` 开头）→ `io.stderr(\`error: ${message}\n\`)`，返回 2；`CommanderError` 且 `exitCode === 0`（`--help`/`--version`）→ 返回 0；其他 `CommanderError` → 返回 2；其他未预期错误 → 打印 `error: ${message}` 并返回 2。
- `src/bin.ts`：
```ts
import { runCli } from "./cli.js";

runCli(process.argv.slice(2)).then((code) => {
  process.exitCode = code;
});
```

- [ ] **Step 6: 运行测试、类型检查、构建与冒烟**

Run: `npx vitest run test/check.test.ts test/cli.test.ts && npm run typecheck && npm run build`
再运行：
```bash
node dist/cli.js --version
node dist/cli.js check --help
```
Expected: 测试 PASS；版本输出 `0.1.0`；help 列出 check 选项；`dist/cli.js` 首行是 shebang。

- [ ] **Step 7: 提交**

```bash
git add src/check.ts src/cli.ts src/bin.ts test/check.test.ts test/cli.test.ts
git commit -m "add check command and full cli"
```

---

### Task 9: `post` 命令与 GitHub Action

**Files:**
- Create: `src/post.ts`, `action.yml`
- Modify: `src/cli.ts`（添加 `post` 子命令）
- Test: `test/post.test.ts`, `test/action.test.ts`

**Interfaces:**
- Consumes: `Receipt`、`renderMarkdown`、`COMMENT_MARKER`、`UserError`、`ConfigError`
- Produces:
  - `PostContext { token?: string; repo?: string; prNumber?: number; headRepo?: string; eventName?: string; apiUrl: string; summaryPath?: string }`
  - `PostOptions extends PostContext { receiptPath: string; exitCode?: number; cwd?: string }`
  - `resolvePostContext(env: NodeJS.ProcessEnv, event?: unknown): PostContext`
  - `upsertPrComment(args: { token: string; apiUrl: string; repo: string; prNumber: number; body: string; fetchImpl?: typeof fetch }): Promise<"created" | "updated">`
  - `runPost(opts: PostOptions, fetchImpl?: typeof fetch, io?: { stdout: (s: string) => void; stderr: (s: string) => void }): Promise<number>`

- [ ] **Step 1: 写失败测试 `test/post.test.ts`**

覆盖：
1. `resolvePostContext`：env 有 `GITHUB_TOKEN`、`GITHUB_REPOSITORY=o/r`、`GITHUB_EVENT_NAME=pull_request`、`GITHUB_STEP_SUMMARY=/tmp/s`，event 为 `{ pull_request: { number: 7, head: { repo: { full_name: "fork/r" } } } }` → 返回对应字段，`apiUrl` 默认 `https://api.github.com`；env 有 `GITHUB_API_URL` 时使用它。
2. `upsertPrComment` 创建：fake fetch 第一次返回 `{ ok: true, json: async () => [] }`，第二次返回 `{ ok: true, json: async () => ({ id: 1 }) }`；断言返回 `"created"`，第二次调用为 POST 且 body JSON 的 `body` 含 `<!-- agentreceipt -->`。
3. `upsertPrComment` 更新：第一次返回 `[{ id: 99, body: "x\n<!-- agentreceipt -->" }]` → 返回 `"updated"`，第二次调用 URL 以 `/issues/comments/99` 结尾且 method 为 PATCH。
4. `upsertPrComment` API 返回 `ok: false` → reject，错误信息含状态码。
5. `runPost` 写 step summary：传 `summaryPath` 指向临时文件，返回 `exitCode`（如 1），文件内容含渲染后的 Markdown。
6. `runPost` fork PR：`headRepo !== repo` → 不调用 fetch，返回 `exitCode`，stdout 提示跳过评论。
7. `runPost` 无 token / 无 prNumber / 非 `pull_request` 事件 → 不调用 fetch，返回 `exitCode`。
8. `runPost` 评论失败：fake fetch reject → 返回 `exitCode`，stderr 含 `warning`，summary 仍然写入。
9. `runCli(["post", "--receipt", file, "--exit-code", "1"], io, dir)` 在没有 GITHUB_* 环境变量的情况下（测试里临时删掉/传入空 env 不好控制，直接断言无 token 时不发请求）返回 1。

- [ ] **Step 2: 写失败测试 `test/action.test.ts`**

读取并 `parseYaml` `action.yml`，断言：
- `runs.using === "composite"`。
- `inputs` 含 `task`、`run_tests`、`fail_on`、`version`，且 `run_tests.default === "false"`。
- 至少一个 step 的 `run` 含 `--config-ref`、`--base`、`--no-tests`、`--task-file`、`--out`、`--json`。
- 至少一个 step 的 `run` 含 `post --receipt` 与 `--exit-code`。
- 有 step 使用 `actions/setup-node@v4`。
- 最后一个 step 的 `env.GITHUB_TOKEN` 是 `${{ github.token }}`。

- [ ] **Step 3: 运行确认失败**

Run: `npx vitest run test/post.test.ts test/action.test.ts`
Expected: FAIL。

- [ ] **Step 4: 实现 `src/post.ts`**

要点：
- `resolvePostContext(env, event)`：`token = env.GITHUB_TOKEN || undefined`；`repo = env.GITHUB_REPOSITORY || undefined`；`eventName = env.GITHUB_EVENT_NAME || undefined`；`apiUrl = env.GITHUB_API_URL || "https://api.github.com"`；`summaryPath = env.GITHUB_STEP_SUMMARY || undefined`；`prNumber = (event as any)?.pull_request?.number`；`headRepo = (event as any)?.pull_request?.head?.repo?.full_name`。
- `upsertPrComment`：headers：`Authorization: Bearer <token>`、`Accept: application/vnd.github+json`、`X-GitHub-Api-Version: 2022-11-28`、`User-Agent: agentreceipt`、`Content-Type: application/json`。GET `${apiUrl}/repos/${repo}/issues/${prNumber}/comments?per_page=100`；非 ok 抛 `Error(\`GitHub API ${res.status}\`)`；在返回数组中找 `body` 含 `COMMENT_MARKER` 的评论；找到 → PATCH `${apiUrl}/repos/${repo}/issues/comments/${id}`；否则 POST `${apiUrl}/repos/${repo}/issues/${prNumber}/comments`；检查响应 ok，非 ok 抛同样错误；返回 `"updated"` / `"created"`。
- `runPost`：读 `path.resolve(opts.cwd ?? process.cwd(), opts.receiptPath)` 解析为 `Receipt`（失败抛 `UserError(\`Cannot read receipt: ...\`)`）；`body = renderMarkdown(receipt)`；`summaryPath` 存在 → `appendFile(summaryPath, body + "\n")`；判断 `canComment = token && repo && prNumber && eventName === "pull_request" && (!headRepo || headRepo === repo)`；可评论 → try `upsertPrComment`，成功 stdout `posted receipt to ${repo}#${prNumber} (${action})\n`，失败 stderr `warning: could not post PR comment: ${message}\n`；`eventName === "pull_request" && headRepo && repo && headRepo !== repo` → stdout `fork PR: skipping PR comment; receipt written to job summary only\n`；返回 `opts.exitCode ?? 0`。

- [ ] **Step 5: 在 `src/cli.ts` 添加 `post` 子命令**

`command("post")`，选项 `--receipt <path>`（required）、`--exit-code <n>`（默认 `"0"`）。action：
- 读 `process.env.GITHUB_EVENT_PATH` 指向的 JSON 作为 event（读取/解析失败则 `undefined`）。
- `ctx = resolvePostContext(process.env, event)`。
- `code = await runPost({ ...ctx, receiptPath: receipt, exitCode: Number(opts.exitCode) || 0, cwd }, undefined, io)`；返回 `code`。

- [ ] **Step 6: 写 `action.yml`**

```yaml
name: AgentReceipt
description: Add an acceptance receipt to pull requests created by AI coding agents.
branding:
  icon: shield
  color: green
inputs:
  task:
    description: Task description used for scope checks. Defaults to the PR title and body.
    required: false
  run_tests:
    description: Run the repository test command in CI.
    required: false
    default: "false"
  fail_on:
    description: Severity threshold that fails the check (high, medium, never).
    required: false
  version:
    description: agentreceipt npm version to run.
    required: false
    default: latest
runs:
  using: composite
  steps:
    - uses: actions/setup-node@v4
      with:
        node-version: 20
    - id: check
      shell: bash
      env:
        INPUT_TASK: ${{ inputs.task }}
        INPUT_RUN_TESTS: ${{ inputs.run_tests }}
        INPUT_FAIL_ON: ${{ inputs.fail_on }}
        INPUT_VERSION: ${{ inputs.version }}
      run: |
        set -u
        TASK_FILE="$RUNNER_TEMP/agentreceipt-task.txt"
        TASK="$INPUT_TASK"
        if [ -z "$TASK" ]; then
          TASK="$(node -e "const e=require(process.env.GITHUB_EVENT_PATH);const p=e.pull_request||{};process.stdout.write([p.title||'',p.body||''].filter(Boolean).join('\n\n'))")"
        fi
        printf '%s' "$TASK" > "$TASK_FILE"
        ARGS=(check --base "${{ github.event.pull_request.base.sha }}" --config-ref "${{ github.event.pull_request.base.sha }}" --task-file "$TASK_FILE" --out "$RUNNER_TEMP/agentreceipt.json" --json)
        if [ "$INPUT_RUN_TESTS" != "true" ]; then ARGS+=(--no-tests); fi
        if [ -n "$INPUT_FAIL_ON" ]; then ARGS+=(--fail-on "$INPUT_FAIL_ON"); fi
        set +e
        npx --yes "agentreceipt@$INPUT_VERSION" "${ARGS[@]}"
        echo "exit_code=$?" >> "$GITHUB_OUTPUT"
    - shell: bash
      env:
        GITHUB_TOKEN: ${{ github.token }}
        INPUT_VERSION: ${{ inputs.version }}
      run: npx --yes "agentreceipt@$INPUT_VERSION" post --receipt "$RUNNER_TEMP/agentreceipt.json" --exit-code "${{ steps.check.outputs.exit_code }}"
```

- [ ] **Step 7: 运行测试、类型检查、构建**

Run: `npx vitest run test/post.test.ts test/action.test.ts test/cli.test.ts && npm run typecheck && npm run build`
Expected: PASS。

- [ ] **Step 8: 提交**

```bash
git add src/post.ts src/cli.ts action.yml test/post.test.ts test/action.test.ts
git commit -m "add post command and github action"
```

---

### Task 10: README、真实示例验收单与最终验证

**Files:**
- Create: `README.md`
- Modify: 无（除非验证发现问题）

**Interfaces:**
- Consumes: 构建产物 `dist/cli.js`、全部 CLI 选项
- Produces: 英文 README（含安装、本地用法、GitHub Action 用法、真实示例验收单、规则表、配置参考、限制、开发命令、License）

- [ ] **Step 1: 构建并在临时演示仓库生成真实验收单**

```bash
export PATH="$HOME/.capy/work/tools/node-v24.24.0-win-x64:$PATH"
npm run build
DEMO="$HOME/.capy/work/agentreceipt-demo"
rm -rf "$DEMO" && mkdir -p "$DEMO" && cd "$DEMO"
git init -q -b main
git config user.name "AgentReceipt Demo"
git config user.email "demo@example.com"
git config core.autocrlf false
mkdir -p src/auth src/billing
printf 'export function login() {\n  return true;\n}\n' > src/auth/login.ts
printf 'export function charge() {\n  return 0;\n}\n' > src/billing/charge.ts
printf '{\n  "name": "demo",\n  "version": "1.0.0",\n  "scripts": { "test": "node -e \\"console.log(\\x272 passed\\x27)\\"" },\n  "dependencies": { "zod": "^3.0.0" }\n}\n' > package.json
git add -A && git commit -q -m "base"
printf 'export function login() {\n  return false;\n}\n' > src/auth/login.ts
printf 'export function charge() {\n  return 1;\n}\n' > src/billing/charge.ts
printf '{\n  "name": "demo",\n  "version": "1.0.0",\n  "scripts": { "test": "node -e \\"console.log(\\x272 passed\\x27)\\"" },\n  "dependencies": { "zod": "^3.0.0", "picomatch": "^4.0.0" }\n}\n' > package.json
printf 'import { login } from "./login";\nif (login() !== false) throw new Error("bad");\nconsole.log("2 passed");\n' > src/auth/login.test.ts
node "<repo>/dist/cli.js" check --task "add rate limit to auth login" --out "$HOME/.capy/work/agentreceipt-demo-receipt.md"
```
（把 `<repo>` 换成本工作区绝对路径；预期输出结论 `NEEDS REVIEW`，包含 `scope.out-of-scope`、`deps.new-dependency`，测试证据为 passed，退出码 0。）

- [ ] **Step 2: 写 `README.md`（英文）**

必须包含：
- 标题与一句话定位；"Why" 段（三个问题：改了什么、是否越界、测试证据）。
- Quick start：`npx agentreceipt check --task "..."`、`npx agentreceipt check --help`。
- 示例验收单（直接粘贴 Step 1 的真实输出）。
- GitHub Action 用法示例：
```yaml
name: AgentReceipt
on: [pull_request]
permissions:
  pull-requests: write
  contents: read
jobs:
  verdict:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with: { fetch-depth: 0 }
      - uses: MyTrazen/agentreceipt@v1
```
（说明 fork PR 只写 job summary、不发评论；`run_tests: true` 才跑测试；配置以 base 分支为准。）
- 规则表：9 条规则 id、默认级别、检查内容。
- 配置参考：`.agentreceipt.yml` 示例（与 spec 5.5 一致）与字段说明。
- CLI 选项表（check 的全部选项与 post）。
- 限制（启发式规则、非 LLM、scope 需要任务里出现路径/模块名、最多分析 300 个文件、不解析 agent 会话日志）。
- Development：`npm install`、`npm test`、`npm run typecheck`、`npm run build`。
- License: MIT。

- [ ] **Step 3: 最终验证**

```bash
export PATH="$HOME/.capy/work/tools/node-v24.24.0-win-x64:$PATH"
npm test
npm run typecheck
npm run build
node dist/cli.js --version
node dist/cli.js --help
npm pack --dry-run
```
Expected：全部测试通过；typecheck 无错；build 成功；版本 `0.1.0`；`npm pack --dry-run` 列表包含 `dist/cli.js`、`action.yml`、`README.md`、`LICENSE`、`package.json`，不包含 `test/`、`docs/`、`node_modules/`。
再在真实仓库自检一次（对第一个提交到工作区）：
```bash
node dist/cli.js check --base "$(git rev-list --max-parents=0 HEAD)" --no-tests --out "$HOME/.capy/work/agentreceipt-self-receipt.md"
```
Expected：正常生成验收单且退出码 0 或 1（有 `tests.deleted` 之外的 finding 也可接受），不崩溃。

- [ ] **Step 4: 提交**

```bash
git add README.md
git commit -m "add readme with real receipt example"
```

---

## Self-Review 记录

- **Spec coverage**：产品形态（5.1–5.2）→ Task 7/8；检查项（5.3）→ Task 4/5；CLI（5.4）→ Task 8；配置（5.5）→ Task 1；Action（5.6）→ Task 9；技术选型（5.7）→ Task 1/2–9；数据流（5.8）→ Task 8；免费/付费边界与验证门槛（第 6、7 节）→ 非 MVP 代码范围，README 不承诺付费功能；风险（第 8 节）→ 规则可配置、`--no-tests`、超时、验证门槛已写入设计与计划；留给实现者的决定（第 9 节）→ 依赖数量保持 3 个运行时依赖，名字定为 `agentreceipt`。
- **Step scan**：每个测试步骤给出测试名与断言，每个实现步骤给出签名与关键规则；无 TBD。
- **Type consistency**：`RawChangedFile`（含 diff/before/after）→ `ChangedFile`（加 category）→ `ReceiptChange`（去掉 diff/before/after）；`RuleContext`、`Rule`、`Finding` 在 Task 4 定义、Task 5/7 复用；`runCheck` 返回 `{ exitCode, receipt }` 在 Task 8 测试与 CLI 中使用。
- **Review Focus**：5 条均有对应测试（Task 3/8、Task 3/8、Task 3、Task 1/8、Task 6）。
- **Proportion**：计划以接口、规则和测试断言为主，未粘贴完整实现代码。
