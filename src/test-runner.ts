import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";
import type { TestEvidence } from "./types.js";

async function exists(filePath: string): Promise<boolean> {
  try {
    await stat(filePath);
    return true;
  } catch {
    return false;
  }
}

export async function detectTestCommand(cwd: string): Promise<string | null> {
  try {
    const pkg = JSON.parse(await readFile(path.join(cwd, "package.json"), "utf8")) as {
      scripts?: Record<string, unknown>;
    };
    const testScript = pkg.scripts?.test;
    if (typeof testScript === "string" && testScript.trim() !== "" && !testScript.includes("no test specified")) {
      if (await exists(path.join(cwd, "pnpm-lock.yaml"))) return "pnpm test";
      if (await exists(path.join(cwd, "yarn.lock"))) return "yarn test";
      if ((await exists(path.join(cwd, "bun.lock"))) || (await exists(path.join(cwd, "bun.lockb")))) {
        return "bun run test";
      }
      return "npm test";
    }
  } catch {
    // no usable package.json
  }

  if (await exists(path.join(cwd, "go.mod"))) return "go test ./...";
  if (await exists(path.join(cwd, "Cargo.toml"))) return "cargo test";
  if (await exists(path.join(cwd, "pom.xml"))) return "mvn test";
  if ((await exists(path.join(cwd, "build.gradle"))) || (await exists(path.join(cwd, "build.gradle.kts")))) {
    return (await exists(path.join(cwd, "gradlew"))) ? "./gradlew test" : "gradle test";
  }

  let hasPytest = await exists(path.join(cwd, "pytest.ini"));
  if (!hasPytest) {
    try {
      hasPytest = (await readFile(path.join(cwd, "pyproject.toml"), "utf8")).includes("[tool.pytest");
    } catch {
      hasPytest = false;
    }
  }
  if (!hasPytest) {
    try {
      const files = await readdir(path.join(cwd, "tests"));
      hasPytest = files.some((file) => /^test_.+\.py$/.test(file));
    } catch {
      hasPytest = false;
    }
  }
  if (hasPytest) return "pytest -q";

  try {
    const makefile = await readFile(path.join(cwd, "Makefile"), "utf8");
    if (/^test\s*:/m.test(makefile)) return "make test";
  } catch {
    // no Makefile
  }

  return null;
}

export function parseTestCounts(output: string): { passed?: number; failed?: number } {
  const result: { passed?: number; failed?: number } = {};
  const passed = output.match(/(\d+)\s+passed/i);
  if (passed) result.passed = Number(passed[1]);
  const failed = output.match(/(\d+)\s+failed/i);
  if (failed) result.failed = Number(failed[1]);
  return result;
}

export function runTests(opts: { cwd: string; command: string | null; timeoutMs: number }): Promise<TestEvidence> {
  if (!opts.command) return Promise.resolve({ status: "not-found" });
  const command = opts.command;
  return new Promise((resolve) => {
    const startedAt = Date.now();
    const child = spawn(command, {
      cwd: opts.cwd,
      shell: true,
      windowsHide: true,
      detached: process.platform !== "win32",
    });
    let output = "";
    let timedOut = false;
    let settled = false;
    let fallbackTimer: NodeJS.Timeout | undefined;

    const finish = (evidence: TestEvidence) => {
      if (settled) return;
      settled = true;
      if (fallbackTimer) clearTimeout(fallbackTimer);
      resolve(evidence);
    };
    const summarize = () => {
      const lines = output
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
      return lines.length > 0 ? lines[lines.length - 1].slice(0, 200) : undefined;
    };
    const outputEvidence = () => {
      if (output === "") return {};
      const hash = createHash("sha256").update(output).digest("hex");
      const trimmed = output.replace(/\r\n/g, "\n").trimEnd();
      const tail = trimmed.length > 2000 ? trimmed.slice(trimmed.length - 2000) : trimmed;
      return { outputHash: `sha256:${hash}`, outputTail: tail };
    };

    const timer = setTimeout(() => {
      timedOut = true;
      if (process.platform === "win32" && child.pid) {
        spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true });
      } else if (child.pid) {
        try {
          process.kill(-child.pid, "SIGKILL");
        } catch {
          child.kill("SIGKILL");
        }
      }
      fallbackTimer = setTimeout(() => {
        finish({ status: "timeout", command, durationMs: Date.now() - startedAt, summary: summarize(), ...outputEvidence() });
      }, 1500);
    }, opts.timeoutMs);

    child.stdout?.setEncoding("utf8");
    child.stderr?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      output += chunk;
    });
    child.stderr?.on("data", (chunk: string) => {
      output += chunk;
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      finish({
        status: "failed",
        command,
        exitCode: 127,
        durationMs: Date.now() - startedAt,
        summary: err.message.slice(0, 200),
      });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      const durationMs = Date.now() - startedAt;
      if (timedOut) {
        finish({ status: "timeout", command, durationMs, summary: summarize(), ...outputEvidence() });
        return;
      }
      const counts = parseTestCounts(output);
      finish({
        status: code === 0 ? "passed" : "failed",
        command,
        exitCode: code ?? 1,
        durationMs,
        ...counts,
        summary: summarize(),
        ...outputEvidence(),
      });
    });
  });
}
