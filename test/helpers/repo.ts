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
