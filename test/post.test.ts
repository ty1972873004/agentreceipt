import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runCli } from "../src/cli.js";
import { DEFAULT_CONFIG } from "../src/config.js";
import { buildReceipt } from "../src/engine.js";
import { resolvePostContext, runPost, upsertCheckRun, upsertPrComment } from "../src/post.js";

const dirs: string[] = [];
async function tmpDir() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "agentreceipt-post-"));
  dirs.push(dir);
  return dir;
}
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

function sampleReceiptJson(): string {
  const receipt = buildReceipt({
    base: "abc1234",
    head: "def5678",
    task: null,
    rawChanges: [],
    config: structuredClone(DEFAULT_CONFIG),
    testEvidence: { status: "skipped" },
    toolVersion: "0.1.0",
    now: new Date("2026-12-30T12:00:00.000Z"),
  });
  return JSON.stringify(receipt, null, 2);
}

interface Call {
  url: string;
  init?: RequestInit;
}

function fakeFetch(responses: Array<{ ok: boolean; status?: number; json: () => Promise<unknown> }>) {
  const calls: Call[] = [];
  let index = 0;
  const impl = (async (url: unknown, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    const response = responses[Math.min(index++, responses.length - 1)];
    return { ok: response.ok, status: response.status ?? (response.ok ? 200 : 500), json: response.json };
  }) as unknown as typeof fetch;
  return { impl, calls };
}

function makeIO() {
  const out: string[] = [];
  const err: string[] = [];
  return {
    io: { stdout: (s: string) => out.push(s), stderr: (s: string) => err.push(s) },
    out,
    err,
  };
}

describe("resolvePostContext", () => {
  it("reads context from env and the event payload", () => {
    const ctx = resolvePostContext(
      {
        GITHUB_TOKEN: "tok",
        GITHUB_REPOSITORY: "o/r",
        GITHUB_EVENT_NAME: "pull_request",
        GITHUB_STEP_SUMMARY: "/tmp/s",
      },
      { pull_request: { number: 7, head: { repo: { full_name: "fork/r" } } } },
    );
    expect(ctx).toEqual({
      token: "tok",
      repo: "o/r",
      eventName: "pull_request",
      summaryPath: "/tmp/s",
      apiUrl: "https://api.github.com",
      prNumber: 7,
      headRepo: "fork/r",
    });
  });

  it("honors GITHUB_API_URL", () => {
    const ctx = resolvePostContext({ GITHUB_API_URL: "https://ghe.example/api/v3" }, undefined);
    expect(ctx.apiUrl).toBe("https://ghe.example/api/v3");
  });

  it("reads the pull request head sha for check runs", () => {
    const ctx = resolvePostContext(
      { GITHUB_REPOSITORY: "o/r", GITHUB_EVENT_NAME: "pull_request" },
      { pull_request: { number: 7, head: { sha: "abc123", repo: { full_name: "o/r" } } } },
    );
    expect(ctx.headSha).toBe("abc123");
    expect(resolvePostContext({ GITHUB_SHA: "envsha" }, undefined).headSha).toBe("envsha");
  });
});

describe("upsertPrComment", () => {
  it("creates a comment when none exists", async () => {
    const { impl, calls } = fakeFetch([
      { ok: true, json: async () => [] },
      { ok: true, json: async () => ({ id: 1 }) },
    ]);
    const result = await upsertPrComment({
      token: "tok",
      apiUrl: "https://api.github.com",
      repo: "o/r",
      prNumber: 7,
      body: "<!-- agentreceipt -->\nhello",
      fetchImpl: impl,
    });
    expect(result).toBe("created");
    expect(calls).toHaveLength(2);
    expect(calls[1].init?.method).toBe("POST");
    expect(JSON.parse(String(calls[1].init?.body)).body).toContain("<!-- agentreceipt -->");
  });

  it("updates an existing comment with the marker", async () => {
    const { impl, calls } = fakeFetch([
      { ok: true, json: async () => [{ id: 99, body: "x\n<!-- agentreceipt -->" }] },
      { ok: true, json: async () => ({ id: 99 }) },
    ]);
    const result = await upsertPrComment({
      token: "tok",
      apiUrl: "https://api.github.com",
      repo: "o/r",
      prNumber: 7,
      body: "<!-- agentreceipt -->\nupdated",
      fetchImpl: impl,
    });
    expect(result).toBe("updated");
    expect(calls[1].url.endsWith("/issues/comments/99")).toBe(true);
    expect(calls[1].init?.method).toBe("PATCH");
  });

  it("follows pagination when looking for the existing comment", async () => {
    const calls: Call[] = [];
    const impl = (async (url: unknown, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      if (calls.length === 1) {
        return {
          ok: true,
          status: 200,
          headers: new Headers({
            link: '<https://api.github.com/repos/o/r/issues/7/comments?per_page=100&page=2>; rel="next"',
          }),
          json: async () => [{ id: 1, body: "other comment" }],
        };
      }
      if (calls.length === 2) {
        return {
          ok: true,
          status: 200,
          headers: new Headers(),
          json: async () => [{ id: 99, body: "x\n<!-- agentreceipt -->" }],
        };
      }
      return { ok: true, status: 200, headers: new Headers(), json: async () => ({ id: 99 }) };
    }) as unknown as typeof fetch;
    const result = await upsertPrComment({
      token: "tok",
      apiUrl: "https://api.github.com",
      repo: "o/r",
      prNumber: 7,
      body: "body",
      fetchImpl: impl,
    });
    expect(result).toBe("updated");
    expect(calls).toHaveLength(3);
    expect(calls[0].url).toContain("sort=created");
    expect(calls[0].url).toContain("direction=desc");
    expect(calls[1].url).toBe("https://api.github.com/repos/o/r/issues/7/comments?per_page=100&page=2");
    expect(calls[2].init?.method).toBe("PATCH");
  });

  it("rejects when the GitHub API fails", async () => {
    const { impl } = fakeFetch([{ ok: false, status: 500, json: async () => ({}) }]);
    await expect(
      upsertPrComment({
        token: "tok",
        apiUrl: "https://api.github.com",
        repo: "o/r",
        prNumber: 7,
        body: "body",
        fetchImpl: impl,
      }),
    ).rejects.toThrow(/GitHub API 500/);
  });
});

describe("upsertCheckRun", () => {
  it("creates a completed check run with the receipt summary", async () => {
    const { impl, calls } = fakeFetch([{ ok: true, json: async () => ({ id: 1 }) }]);
    const result = await upsertCheckRun({
      token: "tok",
      apiUrl: "https://api.github.com",
      repo: "o/r",
      headSha: "abc123",
      conclusion: "success",
      title: "AgentReceipt: PASS",
      summary: "<!-- agentreceipt -->\n# AgentReceipt",
      fetchImpl: impl,
    });
    expect(result).toBe("created");
    expect(calls[0].url).toBe("https://api.github.com/repos/o/r/check-runs");
    expect(calls[0].init?.method).toBe("POST");
    const body = JSON.parse(String(calls[0].init?.body));
    expect(body).toMatchObject({
      name: "AgentReceipt",
      head_sha: "abc123",
      status: "completed",
      conclusion: "success",
      output: { title: "AgentReceipt: PASS" },
    });
    expect(body.output.summary).toContain("# AgentReceipt");
  });

  it("rejects when the API fails", async () => {
    const { impl } = fakeFetch([{ ok: false, status: 403, json: async () => ({}) }]);
    await expect(
      upsertCheckRun({
        token: "tok",
        apiUrl: "https://api.github.com",
        repo: "o/r",
        headSha: "abc123",
        conclusion: "failure",
        title: "AgentReceipt: FAIL",
        summary: "x",
        fetchImpl: impl,
      }),
    ).rejects.toThrow(/GitHub API 403/);
  });
});

describe("runPost", () => {
  it("writes the step summary and returns the exit code", async () => {
    const dir = await tmpDir();
    const receiptPath = path.join(dir, "receipt.json");
    const summaryPath = path.join(dir, "summary.md");
    await writeFile(receiptPath, sampleReceiptJson());
    const { io, out } = makeIO();
    const { impl } = fakeFetch([{ ok: true, json: async () => ({}) }]);
    const code = await runPost({ receiptPath, exitCode: 1, summaryPath, apiUrl: "https://api.github.com" }, impl, io);
    expect(code).toBe(1);
    const summary = await readFile(summaryPath, "utf8");
    expect(summary).toContain("<!-- agentreceipt -->");
    expect(summary).toContain("# AgentReceipt");
    expect(out.join("")).toContain("skip");
  });

  it("skips comments for fork pull requests", async () => {
    const dir = await tmpDir();
    const receiptPath = path.join(dir, "receipt.json");
    await writeFile(receiptPath, sampleReceiptJson());
    const { io, out } = makeIO();
    let called = false;
    const impl = (async () => {
      called = true;
      throw new Error("should not be called");
    }) as unknown as typeof fetch;
    const code = await runPost(
      {
        receiptPath,
        exitCode: 0,
        token: "tok",
        repo: "o/r",
        prNumber: 7,
        eventName: "pull_request",
        headRepo: "fork/r",
        apiUrl: "https://api.github.com",
      },
      impl,
      io,
    );
    expect(code).toBe(0);
    expect(called).toBe(false);
    expect(out.join("")).toContain("fork PR");
  });

  it("does not call the API without token, PR number, or pull_request event", async () => {
    const dir = await tmpDir();
    const receiptPath = path.join(dir, "receipt.json");
    await writeFile(receiptPath, sampleReceiptJson());
    let called = false;
    const impl = (async () => {
      called = true;
      throw new Error("should not be called");
    }) as unknown as typeof fetch;
    const { io } = makeIO();

    expect(await runPost({ receiptPath, exitCode: 0, repo: "o/r", prNumber: 7, eventName: "pull_request", apiUrl: "https://api.github.com" }, impl, io)).toBe(0);
    expect(await runPost({ receiptPath, exitCode: 0, token: "tok", repo: "o/r", eventName: "pull_request", apiUrl: "https://api.github.com" }, impl, io)).toBe(0);
    expect(await runPost({ receiptPath, exitCode: 0, token: "tok", repo: "o/r", prNumber: 7, eventName: "push", apiUrl: "https://api.github.com" }, impl, io)).toBe(0);
    expect(called).toBe(false);
  });

  it("creates a check run when --check is enabled", async () => {
    const dir = await tmpDir();
    const receiptPath = path.join(dir, "receipt.json");
    await writeFile(receiptPath, sampleReceiptJson());
    const { io, out } = makeIO();
    const { impl, calls } = fakeFetch([
      { ok: true, json: async () => [] },
      { ok: true, json: async () => ({ id: 1 }) },
      { ok: true, json: async () => ({ id: 2 }) },
    ]);
    const code = await runPost(
      {
        receiptPath,
        exitCode: 1,
        token: "tok",
        repo: "o/r",
        prNumber: 7,
        headSha: "abc123",
        eventName: "pull_request",
        headRepo: "o/r",
        apiUrl: "https://api.github.com",
        check: true,
      },
      impl,
      io,
    );
    expect(code).toBe(1);
    expect(calls).toHaveLength(3);
    expect(calls[2].url).toBe("https://api.github.com/repos/o/r/check-runs");
    const body = JSON.parse(String(calls[2].init?.body));
    expect(body.conclusion).toBe("failure");
    expect(body.head_sha).toBe("abc123");
    expect(out.join("")).toContain("created check run");
  });

  it("warns but still writes the summary when commenting fails", async () => {
    const dir = await tmpDir();
    const receiptPath = path.join(dir, "receipt.json");
    const summaryPath = path.join(dir, "summary.md");
    await writeFile(receiptPath, sampleReceiptJson());
    const { io, err } = makeIO();
    const impl = (async () => {
      throw new Error("network down");
    }) as unknown as typeof fetch;
    const code = await runPost(
      {
        receiptPath,
        exitCode: 1,
        summaryPath,
        token: "tok",
        repo: "o/r",
        prNumber: 7,
        eventName: "pull_request",
        headRepo: "o/r",
        apiUrl: "https://api.github.com",
      },
      impl,
      io,
    );
    expect(code).toBe(1);
    expect(err.join("")).toContain("warning");
    expect(await readFile(summaryPath, "utf8")).toContain("# AgentReceipt");
  });
});

describe("post cli command", () => {
  it("returns the check exit code without GitHub env", async () => {
    const dir = await tmpDir();
    const receiptPath = path.join(dir, "receipt.json");
    await writeFile(receiptPath, sampleReceiptJson());
    const saved = { token: process.env.GITHUB_TOKEN, repo: process.env.GITHUB_REPOSITORY, event: process.env.GITHUB_EVENT_NAME };
    delete process.env.GITHUB_TOKEN;
    delete process.env.GITHUB_REPOSITORY;
    delete process.env.GITHUB_EVENT_NAME;
    try {
      const { io } = makeIO();
      expect(await runCli(["post", "--receipt", receiptPath, "--exit-code", "1"], io, dir)).toBe(1);
    } finally {
      if (saved.token !== undefined) process.env.GITHUB_TOKEN = saved.token;
      if (saved.repo !== undefined) process.env.GITHUB_REPOSITORY = saved.repo;
      if (saved.event !== undefined) process.env.GITHUB_EVENT_NAME = saved.event;
    }
  });
});
