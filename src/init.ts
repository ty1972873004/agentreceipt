import { mkdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { CheckIO } from "./check.js";
import { CONFIG_FILE } from "./config.js";
import { VERSION } from "./version.js";

export interface InitOptions {
  cwd: string;
  configOnly?: boolean;
  workflowOnly?: boolean;
  force?: boolean;
}

export const WORKFLOW_FILE = ".github/workflows/agentreceipt.yml";

export function defaultConfigTemplate(): string {
  return `# AgentReceipt configuration
# Docs: https://github.com/ty1972873004/agentreceipt#configuration
fail_on: high

scope:
  max_files: 10
  max_lines: 500
  # ignore_paths: ["**/README.md", "**/*.lock"]
  # sensitive_paths: [".github/**", "**/.env*", "infra/**"]

tests:
  # command: npm test
  timeout_seconds: 600
  require_test_change: true

session:
  # log: auto
  # pricing:
  #   claude-sonnet-4-5: { input: 3, output: 15, cache_read: 0.3, cache_write: 3.75 }
  #   deepseek-v4.1-flash: { input: 0.28, output: 0.42, cache_read: 0.07 }
  pricing: {}
`;
}

export function defaultWorkflowTemplate(): string {
  return `name: AgentReceipt

on:
  pull_request:
    types: [opened, synchronize, reopened, edited]

permissions:
  contents: read
  pull-requests: write
  checks: write

jobs:
  receipt:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - uses: ty1972873004/agentreceipt@v${VERSION}
        with:
          run_tests: "true"
          fail_on: high
`;
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await stat(filePath);
    return true;
  } catch {
    return false;
  }
}

export async function runInit(opts: InitOptions, io: CheckIO): Promise<{ exitCode: number; written: string[]; skipped: string[] }> {
  const both = !opts.configOnly && !opts.workflowOnly;
  const targets: Array<{ relative: string; content: string }> = [];
  if (both || opts.configOnly) targets.push({ relative: CONFIG_FILE, content: defaultConfigTemplate() });
  if (both || opts.workflowOnly) targets.push({ relative: WORKFLOW_FILE, content: defaultWorkflowTemplate() });

  const written: string[] = [];
  const skipped: string[] = [];
  for (const target of targets) {
    const full = path.join(opts.cwd, target.relative);
    if (!opts.force && (await fileExists(full))) {
      io.stderr(`warning: ${target.relative} already exists; skipping (use --force to overwrite)\n`);
      skipped.push(target.relative);
      continue;
    }
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, target.content);
    io.stdout(`wrote ${target.relative}\n`);
    written.push(target.relative);
  }
  return { exitCode: 0, written, skipped };
}
