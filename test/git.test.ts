import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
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

  it("collects untracked files as added", async () => {
    repo = await createTempRepo();
    await repo.write("README.md", "hello\n");
    await repo.commit("base");
    const base = await resolveBase(repo.dir);
    await repo.write("src/new.ts", "a\nb\n");
    const files = await collectChanges(repo.dir, base);
    const added = files.find((f) => f.path === "src/new.ts");
    expect(added).toMatchObject({ status: "added", before: null, additions: 2, deletions: 0, binary: false });
    expect(added?.after).toBe("a\nb\n");
    expect(added?.diff.split("\n").filter(Boolean).every((line) => line.startsWith("+"))).toBe(true);
  });

  it("collects deleted files", async () => {
    repo = await createTempRepo();
    await repo.write("src/gone.ts", "x\ny\n");
    await repo.commit("base");
    const base = await resolveBase(repo.dir);
    await repo.remove("src/gone.ts");
    const files = await collectChanges(repo.dir, base);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatchObject({ path: "src/gone.ts", status: "deleted", after: null, deletions: 2 });
  });

  it("collects renamed files", async () => {
    repo = await createTempRepo();
    await repo.write("src/old.ts", "1\n2\n3\n");
    await repo.commit("base");
    const base = await resolveBase(repo.dir);
    await repo.git("mv", "src/old.ts", "src/renamed.ts");
    await repo.commit("rename");
    const files = await collectChanges(repo.dir, base);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatchObject({ path: "src/renamed.ts", oldPath: "src/old.ts", status: "renamed" });
  });

  it("marks binary files and omits before/after", async () => {
    repo = await createTempRepo();
    await repo.write("README.md", "hello\n");
    await repo.commit("base");
    const base = await resolveBase(repo.dir);
    await repo.write("assets/logo.bin", Buffer.from([0, 1, 2, 3]));
    const files = await collectChanges(repo.dir, base);
    const bin = files.find((f) => f.path === "assets/logo.bin");
    expect(bin?.binary).toBe(true);
    expect(bin?.before).toBeUndefined();
    expect(bin?.after).toBeUndefined();
  });

  it("keeps spaces and non-ASCII paths intact", async () => {
    repo = await createTempRepo();
    await repo.write("docs/我的 笔记.md", "old\n");
    await repo.commit("base");
    const base = await resolveBase(repo.dir);
    await repo.write("docs/我的 笔记.md", "new\n");
    const files = await collectChanges(repo.dir, base);
    expect(files.map((f) => f.path)).toContain("docs/我的 笔记.md");
  });

  it("returns an empty list when nothing changed", async () => {
    repo = await createTempRepo();
    await repo.write("README.md", "hello\n");
    await repo.commit("base");
    const base = await resolveBase(repo.dir);
    expect(await collectChanges(repo.dir, base)).toEqual([]);
  });
});

describe("resolveBase", () => {
  it("uses the previous commit on a clean local main branch and honors explicit refs", async () => {
    repo = await createTempRepo();
    await repo.write("a.txt", "one\n");
    await repo.commit("first");
    const first = (await repo.git("rev-parse", "HEAD")).trim();
    await repo.write("a.txt", "two\n");
    await repo.commit("second");
    const second = (await repo.git("rev-parse", "HEAD")).trim();

    expect(await resolveBase(repo.dir)).toBe(first);
    expect(await resolveBase(repo.dir, "HEAD~1")).toBe(first);
    expect(await resolveBase(repo.dir, "HEAD")).toBe(second);
    await expect(resolveBase(repo.dir, "no-such-ref")).rejects.toThrow(/Base ref not found/);
  });

  it("uses HEAD on local main when the working tree is dirty", async () => {
    repo = await createTempRepo();
    await repo.write("a.txt", "one\n");
    await repo.commit("first");
    await repo.write("a.txt", "two\n");
    await repo.commit("second");
    const second = (await repo.git("rev-parse", "HEAD")).trim();
    await repo.write("a.txt", "three\n");
    expect(await resolveBase(repo.dir)).toBe(second);
  });

  it("uses the merge-base on a feature branch", async () => {
    repo = await createTempRepo();
    await repo.write("a.txt", "one\n");
    await repo.commit("first");
    await repo.git("switch", "-q", "-c", "feature");
    await repo.write("b.txt", "two\n");
    await repo.commit("feature work");
    const first = (await repo.git("rev-parse", "main")).trim();
    expect(await resolveBase(repo.dir)).toBe(first);
  });

  it("returns the empty tree for a repository with no commits", async () => {
    repo = await createTempRepo();
    await repo.write("src/new.ts", "export const x = 1;\n");
    const base = await resolveBase(repo.dir);
    expect(base).toBe("4b825dc642cb6eb9a060e54bf8d69288fbee4904");
    const files = await collectChanges(repo.dir, base);
    expect(files.map((f) => f.path)).toContain("src/new.ts");
  });

  it("rejects outside a git repository, with or without an explicit base ref", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "agentverdict-nogit-"));
    try {
      await expect(resolveBase(dir)).rejects.toThrow(/Not a git repository/);
      await expect(resolveBase(dir, "main")).rejects.toThrow(/Not a git repository/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("readFileAtRef", () => {
  it("returns file contents at a ref and null when missing", async () => {
    repo = await createTempRepo();
    await repo.write("config.txt", "hello\n");
    await repo.commit("base");
    expect(await readFileAtRef(repo.dir, "HEAD", "config.txt")).toContain("hello");
    expect(await readFileAtRef(repo.dir, "HEAD", "missing.txt")).toBeNull();
  });
});

describe("headShort", () => {
  it("returns a short sha, or working-tree outside a repo", async () => {
    repo = await createTempRepo();
    await repo.write("a.txt", "one\n");
    await repo.commit("first");
    expect(await headShort(repo.dir)).toMatch(/^[0-9a-f]{4,}$/);

    const dir = await mkdtemp(path.join(os.tmpdir(), "agentverdict-nogit-"));
    try {
      expect(await headShort(dir)).toBe("working-tree");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
