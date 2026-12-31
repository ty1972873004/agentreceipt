import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { ChangeStatus, RawChangedFile } from "./types.js";

export interface GitResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

const MAX_TEXT_BYTES = 512 * 1024;
const MAX_DETAILED_FILES = 300;

export function runGit(cwd: string, args: string[]): Promise<GitResult> {
  return new Promise((resolve) => {
    const child = spawn("git", ["-c", "core.quotepath=false", ...args], { cwd, windowsHide: true });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.on("error", (err) => {
      resolve({ stdout, stderr: err.message, exitCode: 127 });
    });
    child.on("close", (code) => {
      resolve({ stdout, stderr, exitCode: code ?? 1 });
    });
  });
}

export const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

export async function resolveBase(cwd: string, baseRef?: string): Promise<string> {
  const inside = await runGit(cwd, ["rev-parse", "--is-inside-work-tree"]);
  if (inside.exitCode !== 0 || inside.stdout.trim() !== "true") {
    throw new Error(`Not a git repository: ${cwd}`);
  }
  if (baseRef) {
    const res = await runGit(cwd, ["rev-parse", "--verify", `${baseRef}^{commit}`]);
    if (res.exitCode !== 0) throw new Error(`Base ref not found: ${baseRef}`);
    return res.stdout.trim();
  }
  const headRes = await runGit(cwd, ["rev-parse", "--verify", "HEAD^{commit}"]);
  if (headRes.exitCode !== 0 || !headRes.stdout.trim()) return EMPTY_TREE;
  const headSha = headRes.stdout.trim();

  for (const candidate of ["origin/main", "origin/master"]) {
    const res = await runGit(cwd, ["merge-base", "HEAD", candidate]);
    if (res.exitCode === 0 && res.stdout.trim()) return res.stdout.trim();
  }
  for (const candidate of ["main", "master"]) {
    const res = await runGit(cwd, ["merge-base", "HEAD", candidate]);
    if (res.exitCode !== 0 || !res.stdout.trim()) continue;
    const base = res.stdout.trim();
    if (base !== headSha) return base;
    const status = await runGit(cwd, ["status", "--porcelain"]);
    if (status.exitCode === 0 && status.stdout.trim() !== "") return headSha;
    const parent = await runGit(cwd, ["rev-parse", "--verify", "HEAD~1^{commit}"]);
    if (parent.exitCode === 0 && parent.stdout.trim()) return parent.stdout.trim();
    return headSha;
  }
  throw new Error("Could not determine base branch; pass --base <ref>");
}

export async function headShort(cwd: string): Promise<string> {
  const res = await runGit(cwd, ["rev-parse", "--short", "HEAD"]);
  return res.exitCode === 0 && res.stdout.trim() ? res.stdout.trim() : "working-tree";
}

export async function readFileAtRef(cwd: string, ref: string, filePath: string): Promise<string | null> {
  const res = await runGit(cwd, ["show", `${ref}:${filePath}`]);
  return res.exitCode === 0 ? res.stdout : null;
}

interface NameStatusEntry {
  path: string;
  oldPath?: string;
  status: ChangeStatus;
}

export function parseNameStatus(stdout: string): NameStatusEntry[] {
  const tokens = stdout.split("\0").filter((token) => token.length > 0);
  const entries: NameStatusEntry[] = [];
  let i = 0;
  while (i < tokens.length) {
    const code = tokens[i++];
    const letter = code[0];
    if (letter === "R" || letter === "C") {
      const oldPath = tokens[i++];
      const newPath = tokens[i++];
      entries.push({ path: newPath, oldPath, status: letter === "R" ? "renamed" : "copied" });
    } else {
      const filePath = tokens[i++];
      const status: ChangeStatus = letter === "A" ? "added" : letter === "D" ? "deleted" : "modified";
      entries.push({ path: filePath, status });
    }
  }
  return entries;
}

interface NumstatEntry {
  additions: number;
  deletions: number;
  binary: boolean;
}

export function parseNumstat(stdout: string): Map<string, NumstatEntry> {
  const tokens = stdout.split("\0");
  if (tokens.length > 0 && tokens[tokens.length - 1] === "") tokens.pop();
  const result = new Map<string, NumstatEntry>();
  let i = 0;
  while (i < tokens.length) {
    const parts = tokens[i++].split("\t");
    const addStr = parts[0] ?? "0";
    const delStr = parts[1] ?? "0";
    let filePath = parts[2] ?? "";
    if (filePath === "") {
      i++;
      filePath = tokens[i++] ?? "";
    }
    const binary = addStr === "-" || delStr === "-";
    result.set(filePath, {
      additions: binary ? 0 : Number(addStr),
      deletions: binary ? 0 : Number(delStr),
      binary,
    });
  }
  return result;
}

function isBinaryBuffer(buf: Buffer): boolean {
  const limit = Math.min(buf.length, 8000);
  for (let i = 0; i < limit; i++) {
    if (buf[i] === 0) return true;
  }
  return false;
}

function countLines(text: string): number {
  if (text === "") return 0;
  const lines = text.split(/\r?\n/);
  if (lines[lines.length - 1] === "") lines.pop();
  return lines.length;
}

function plusDiff(text: string): string {
  if (text === "") return "";
  const lines = text.split(/\r?\n/);
  if (lines[lines.length - 1] === "") lines.pop();
  return lines.map((line) => `+${line}`).join("\n");
}

const INTERNAL_DIRS = [".agentreceipt/", ".agentverdict/"];

function isInternalReceiptPath(filePath: string): boolean {
  return INTERNAL_DIRS.some((dir) => filePath.startsWith(dir));
}

export async function collectChanges(cwd: string, baseSha: string): Promise<RawChangedFile[]> {
  const [nameStatusRes, numstatRes, untrackedRes] = await Promise.all([
    runGit(cwd, ["diff", "--name-status", "-z", "-M", baseSha]),
    runGit(cwd, ["diff", "--numstat", "-z", "-M", baseSha]),
    runGit(cwd, ["ls-files", "--others", "--exclude-standard", "-z"]),
  ]);

  const entries = new Map<string, NameStatusEntry & NumstatEntry & { untracked: boolean }>();
  const numstats = parseNumstat(numstatRes.stdout);
  for (const entry of parseNameStatus(nameStatusRes.stdout)) {
    const stats = numstats.get(entry.path) ?? { additions: 0, deletions: 0, binary: false };
    entries.set(entry.path, { ...entry, ...stats, untracked: false });
  }

  const untrackedPaths = untrackedRes.exitCode === 0 ? untrackedRes.stdout.split("\0").filter(Boolean) : [];
  for (const filePath of untrackedPaths) {
    if (entries.has(filePath)) continue;
    let binary = false;
    let additions = 0;
    try {
      const buf = await readFile(path.join(cwd, filePath));
      binary = isBinaryBuffer(buf);
      additions = binary ? 0 : countLines(buf.toString("utf8"));
    } catch {
      binary = false;
    }
    entries.set(filePath, { path: filePath, status: "added", additions, deletions: 0, binary, untracked: true });
  }

  const sorted = [...entries.values()]
    .filter((entry) => !isInternalReceiptPath(entry.path))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const detailed = sorted.slice(0, MAX_DETAILED_FILES);

  const results: RawChangedFile[] = [];
  for (const entry of detailed) {
    const base: RawChangedFile = {
      path: entry.path,
      ...(entry.oldPath ? { oldPath: entry.oldPath } : {}),
      status: entry.status,
      additions: entry.additions,
      deletions: entry.deletions,
      binary: entry.binary,
      diff: "",
    };
    if (entry.binary) {
      results.push(base);
      continue;
    }

    let after: string | null | undefined;
    if (entry.status === "deleted") {
      after = null;
    } else {
      try {
        const buf = await readFile(path.join(cwd, entry.path));
        after = buf.length > MAX_TEXT_BYTES ? undefined : buf.toString("utf8");
      } catch {
        after = undefined;
      }
    }

    let before: string | null | undefined;
    if (entry.status === "added") {
      before = null;
    } else if (after === undefined) {
      before = undefined;
    } else {
      const text = await readFileAtRef(cwd, baseSha, entry.oldPath ?? entry.path);
      before = text === null ? null : text.length > MAX_TEXT_BYTES ? undefined : text;
    }

    let diff = "";
    if (after !== undefined) {
      if (entry.untracked) {
        diff = plusDiff(after ?? "");
      } else {
        const res = await runGit(cwd, ["diff", "-M", "--no-color", "--unified=3", baseSha, "--", entry.path]);
        diff = res.exitCode === 0 && res.stdout.length <= MAX_TEXT_BYTES ? res.stdout : "";
      }
    }

    results.push({ ...base, diff, before, after });
  }

  for (const entry of sorted.slice(MAX_DETAILED_FILES)) {
    results.push({
      path: entry.path,
      ...(entry.oldPath ? { oldPath: entry.oldPath } : {}),
      status: entry.status,
      additions: entry.additions,
      deletions: entry.deletions,
      binary: entry.binary,
      diff: "",
    });
  }

  return results;
}
