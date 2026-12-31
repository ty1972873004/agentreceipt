import { PassThrough } from "node:stream";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runCli } from "../src/cli.js";
import { runCheck } from "../src/check.js";
import { renderJson } from "../src/render.js";
import { handleMcpMessage, MCP_TOOLS, runMcpServer } from "../src/mcp.js";
import { createTempRepo, type TempRepo } from "./helpers/repo.js";

let repo: TempRepo | null = null;
afterEach(async () => {
  await repo?.cleanup();
  repo = null;
});

function makeIO() {
  const out: string[] = [];
  const err: string[] = [];
  return { io: { stdout: (s: string) => out.push(s), stderr: (s: string) => err.push(s) }, out, err };
}

async function setupRepo(): Promise<TempRepo> {
  repo = await createTempRepo();
  await repo.write("src/app.ts", "export const a = 1;\n");
  await repo.commit("base");
  await repo.write("src/app.ts", "export const a = 2;\n");
  return repo;
}

describe("MCP tools", () => {
  it("advertises check, verify and usage tools", () => {
    expect(MCP_TOOLS.map((tool) => tool.name)).toEqual([
      "agentreceipt_check",
      "agentreceipt_verify",
      "agentreceipt_usage",
    ]);
  });

  it("answers initialize, ping and tools/list", async () => {
    const r = await setupRepo();
    const init = await handleMcpMessage(
      { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } } },
      { cwd: r.dir },
    );
    expect(init?.result).toMatchObject({
      protocolVersion: "2025-06-18",
      capabilities: { tools: {} },
      serverInfo: { name: "agentreceipt" },
    });
    expect(await handleMcpMessage({ jsonrpc: "2.0", method: "notifications/initialized" }, { cwd: r.dir })).toBeNull();
    expect((await handleMcpMessage({ jsonrpc: "2.0", id: 2, method: "ping" }, { cwd: r.dir }))?.result).toEqual({});
    const list = await handleMcpMessage({ jsonrpc: "2.0", id: 3, method: "tools/list" }, { cwd: r.dir });
    const tools = (list?.result as { tools: Array<{ name: string }> }).tools;
    expect(tools.map((tool) => tool.name)).toContain("agentreceipt_check");
  });

  it("runs a check and returns structured content plus markdown text", async () => {
    const r = await setupRepo();
    const response = await handleMcpMessage(
      {
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: { name: "agentreceipt_check", arguments: { task: "update app", noTests: true } },
      },
      { cwd: r.dir },
    );
    const result = response?.result as { content: Array<{ text: string }>; structuredContent: Record<string, unknown>; isError: boolean };
    expect(result.isError).toBe(false);
    expect(result.content[0].text).toContain("# AgentReceipt");
    expect(result.content[0].text).toContain("exit code 0");
    expect(result.structuredContent.conclusion).toBe("NEEDS REVIEW");
    expect((result.structuredContent.findings as Array<{ ruleId: string }>).map((f) => f.ruleId)).toContain("tests.not-run");
  });

  it("verifies a saved receipt and flags tampering", async () => {
    const r = await setupRepo();
    const { io } = makeIO();
    const { receipt } = await runCheck({ cwd: r.dir, task: "update app", noTests: true }, io);
    await mkdir(path.join(r.dir, ".agentreceipt"), { recursive: true });
    await writeFile(path.join(r.dir, ".agentreceipt", "receipt.json"), renderJson(receipt));
    const ok = await handleMcpMessage(
      {
        jsonrpc: "2.0",
        id: 5,
        method: "tools/call",
        params: { name: "agentreceipt_verify", arguments: { receipt: ".agentreceipt/receipt.json", noTests: true } },
      },
      { cwd: r.dir },
    );
    expect((ok?.result as { structuredContent: { result: string } }).structuredContent.result).toBe("VERIFIED");

    await writeFile(
      path.join(r.dir, ".agentreceipt", "tampered.json"),
      JSON.stringify({ ...receipt, conclusion: "PASS" }),
    );
    const bad = await handleMcpMessage(
      {
        jsonrpc: "2.0",
        id: 6,
        method: "tools/call",
        params: { name: "agentreceipt_verify", arguments: { receipt: ".agentreceipt/tampered.json", noTests: true } },
      },
      { cwd: r.dir },
    );
    expect((bad?.result as { structuredContent: { result: string } }).structuredContent.result).toBe("FAILED");
  });

  it("returns tool errors for invalid arguments and unknown tools", async () => {
    const r = await setupRepo();
    const unknown = await handleMcpMessage(
      { jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "nope", arguments: {} } },
      { cwd: r.dir },
    );
    expect(unknown?.error?.code).toBe(-32602);

    const invalid = await handleMcpMessage(
      { jsonrpc: "2.0", id: 8, method: "tools/call", params: { name: "agentreceipt_verify", arguments: {} } },
      { cwd: r.dir },
    );
    const result = invalid?.result as { isError: boolean; content: Array<{ text: string }> };
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("receipt is required");
  });

  it("speaks newline-delimited JSON-RPC over stdio", async () => {
    const r = await setupRepo();
    const input = new PassThrough();
    const output = new PassThrough();
    let data = "";
    output.on("data", (chunk: Buffer) => {
      data += chunk.toString("utf8");
    });
    const server = runMcpServer({ cwd: r.dir, stdin: input, stdout: output });
    input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} })}\n`);
    input.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
    input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" })}\n`);
    input.write("not json\n");
    input.end();
    await server;
    const messages = data.trim().split("\n").map((line) => JSON.parse(line));
    expect(messages).toHaveLength(3);
    expect(messages[0].result.serverInfo.name).toBe("agentreceipt");
    expect(messages[1].result.tools).toHaveLength(3);
    expect(messages[2].error.code).toBe(-32700);
  });

  it("is exposed through the CLI mcp command", async () => {
    const r = await setupRepo();
    const saved = { stdin: process.stdin, stdout: process.stdout };
    const input = new PassThrough();
    const output = new PassThrough();
    let data = "";
    output.on("data", (chunk: Buffer) => {
      data += chunk.toString("utf8");
    });
    input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" })}\n`);
    input.end();
    const originalStdin = Object.getOwnPropertyDescriptor(process, "stdin");
    const originalStdout = Object.getOwnPropertyDescriptor(process, "stdout");
    Object.defineProperty(process, "stdin", { value: input, configurable: true });
    Object.defineProperty(process, "stdout", { value: output, configurable: true });
    try {
      const { io } = makeIO();
      const code = await runCli(["mcp"], io, r.dir);
      expect(code).toBe(0);
    } finally {
      if (originalStdin) Object.defineProperty(process, "stdin", originalStdin);
      if (originalStdout) Object.defineProperty(process, "stdout", originalStdout);
      void saved;
    }
    expect(data).toContain('"result":{}');
  });
});
