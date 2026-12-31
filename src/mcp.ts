import { createInterface } from "node:readline";
import { runCheck, type CheckIO } from "./check.js";
import type { FailOn } from "./config.js";
import { runUsage } from "./usage.js";
import { runVerify } from "./verify.js";
import { VERSION } from "./version.js";

export interface McpOptions {
  cwd: string;
  home?: string;
  stdin?: NodeJS.ReadableStream;
  stdout?: NodeJS.WritableStream;
}

export interface JsonRpcMessage {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: unknown;
}

export interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export const MCP_TOOLS: ToolDefinition[] = [
  {
    name: "agentreceipt_check",
    description:
      "Generate an acceptance receipt for the current repository changes: files changed, scope, test evidence, findings, conclusion, and session cost. Use before reporting a coding task as done.",
    inputSchema: {
      type: "object",
      properties: {
        task: { type: "string", description: "The task the user asked for, used for scope checks." },
        base: { type: "string", description: "Git base ref to compare against (default: merge-base with origin/main)." },
        testCmd: { type: "string", description: "Test command to run (default: auto-detect)." },
        noTests: { type: "boolean", description: "Skip running tests; the receipt will report tests.not-run." },
        failOn: { type: "string", enum: ["high", "medium", "never"], description: "Severity threshold for FAIL." },
        sessionLog: { type: "string", description: "Session log path, or 'auto' for the latest Claude Code / Codex / DSH session." },
        noSession: { type: "boolean", description: "Do not attach session cost evidence." },
        json: { type: "boolean", description: "Return the JSON receipt as text instead of Markdown." },
      },
    },
  },
  {
    name: "agentreceipt_verify",
    description:
      "Re-check a saved receipt JSON against the current repository: verifies the receipt integrity digest, changed files, scope, recorded tests, and conclusion.",
    inputSchema: {
      type: "object",
      properties: {
        receipt: { type: "string", description: "Path to the saved receipt JSON file." },
        base: { type: "string", description: "Override the base ref to compare against." },
        testCmd: { type: "string", description: "Override the test command to re-run." },
        noTests: { type: "boolean", description: "Do not re-run tests; compare changes and scope only." },
        failOn: { type: "string", enum: ["high", "medium", "never"], description: "Override the fail_on threshold." },
        json: { type: "boolean", description: "Return the JSON verification report as text." },
      },
      required: ["receipt"],
    },
  },
  {
    name: "agentreceipt_usage",
    description:
      "Summarize local AI coding agent session logs (Claude Code, Codex, DeepSeek Harness, generic JSONL) by day, model, and source, with tokens and estimated cost.",
    inputSchema: {
      type: "object",
      properties: {
        since: { type: "string", description: "Start of range: 7d, 24h, 2w, YYYY-MM-DD, or ISO timestamp." },
        until: { type: "string", description: "End of range: YYYY-MM-DD or ISO timestamp." },
        sessionLog: { type: "string", description: "Session log file or directory, or 'auto' (default)." },
        json: { type: "boolean", description: "Return JSON instead of Markdown." },
      },
    },
  },
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function optionalString(args: Record<string, unknown>, key: string): string | undefined {
  const value = args[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") throw new Error(`${key} must be a string`);
  return value;
}

function optionalBoolean(args: Record<string, unknown>, key: string): boolean | undefined {
  const value = args[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "boolean") throw new Error(`${key} must be a boolean`);
  return value;
}

function optionalFailOn(args: Record<string, unknown>, key: string): FailOn | undefined {
  const value = optionalString(args, key);
  if (value === undefined) return undefined;
  if (value !== "high" && value !== "medium" && value !== "never") {
    throw new Error(`${key} must be one of high, medium, never`);
  }
  return value;
}

function captureIO(): { io: CheckIO; stdout: () => string; stderr: () => string } {
  let out = "";
  let err = "";
  return {
    io: {
      stdout: (chunk: string) => {
        out += chunk;
      },
      stderr: (chunk: string) => {
        err += chunk;
      },
    },
    stdout: () => out,
    stderr: () => err,
  };
}

export interface ToolCallResult {
  content: Array<{ type: "text"; text: string }>;
  structuredContent?: Record<string, unknown>;
  isError: boolean;
}

async function callTool(name: string, args: Record<string, unknown>, opts: McpOptions): Promise<ToolCallResult> {
  const capture = captureIO();
  if (name === "agentreceipt_check") {
    const { receipt, exitCode } = await runCheck(
      {
        cwd: opts.cwd,
        task: optionalString(args, "task"),
        base: optionalString(args, "base"),
        testCmd: optionalString(args, "testCmd"),
        noTests: optionalBoolean(args, "noTests"),
        failOn: optionalFailOn(args, "failOn"),
        sessionLog: optionalString(args, "sessionLog"),
        noSession: optionalBoolean(args, "noSession"),
        json: optionalBoolean(args, "json"),
      },
      capture.io,
    );
    const text = `${capture.stdout()}${capture.stderr()}`.trimEnd();
    return {
      content: [{ type: "text", text: `${text}\n\n(exit code ${exitCode})` }],
      structuredContent: receipt as unknown as Record<string, unknown>,
      isError: false,
    };
  }
  if (name === "agentreceipt_verify") {
    const receipt = optionalString(args, "receipt");
    if (!receipt) throw new Error("receipt is required");
    const { report, exitCode } = await runVerify(
      {
        cwd: opts.cwd,
        receiptPath: receipt,
        base: optionalString(args, "base"),
        testCmd: optionalString(args, "testCmd"),
        noTests: optionalBoolean(args, "noTests"),
        failOn: optionalFailOn(args, "failOn"),
        json: optionalBoolean(args, "json"),
      },
      capture.io,
    );
    const text = `${capture.stdout()}${capture.stderr()}`.trimEnd();
    return {
      content: [{ type: "text", text: `${text}\n\n(exit code ${exitCode})` }],
      structuredContent: report as unknown as Record<string, unknown>,
      isError: false,
    };
  }
  if (name === "agentreceipt_usage") {
    const { report } = await runUsage(
      {
        cwd: opts.cwd,
        home: opts.home,
        since: optionalString(args, "since"),
        until: optionalString(args, "until"),
        sessionLog: optionalString(args, "sessionLog"),
        json: optionalBoolean(args, "json"),
      },
      capture.io,
    );
    const text = `${capture.stdout()}${capture.stderr()}`.trimEnd();
    return {
      content: [{ type: "text", text }],
      structuredContent: report as unknown as Record<string, unknown>,
      isError: false,
    };
  }
  throw new Error(`Unknown tool: ${name}`);
}

export async function handleMcpMessage(message: unknown, opts: McpOptions): Promise<JsonRpcResponse | null> {
  if (!isRecord(message) || typeof message.method !== "string") {
    return { jsonrpc: "2.0", id: isRecord(message) && (typeof message.id === "string" || typeof message.id === "number") ? message.id : null, error: { code: -32600, message: "Invalid Request" } };
  }
  const request = message as JsonRpcMessage;
  const id = request.id !== undefined ? request.id : null;
  const isNotification = request.id === undefined;
  const method = request.method as string;
  const params = isRecord(request.params) ? request.params : {};

  if (method === "notifications/initialized" || method.startsWith("notifications/")) {
    return null;
  }
  if (method === "initialize") {
    const requested = typeof params.protocolVersion === "string" ? params.protocolVersion : "2024-11-05";
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: requested,
        capabilities: { tools: {} },
        serverInfo: { name: "agentreceipt", version: VERSION },
      },
    };
  }
  if (method === "ping") {
    return { jsonrpc: "2.0", id, result: {} };
  }
  if (method === "tools/list") {
    return { jsonrpc: "2.0", id, result: { tools: MCP_TOOLS } };
  }
  if (method === "tools/call") {
    const name = typeof params.name === "string" ? params.name : "";
    const args = isRecord(params.arguments) ? params.arguments : {};
    if (!MCP_TOOLS.some((tool) => tool.name === name)) {
      return { jsonrpc: "2.0", id, error: { code: -32602, message: `Unknown tool: ${name}` } };
    }
    try {
      const result = await callTool(name, args, opts);
      return { jsonrpc: "2.0", id, result };
    } catch (err) {
      const text = err instanceof Error ? err.message : String(err);
      return { jsonrpc: "2.0", id, result: { content: [{ type: "text", text: `error: ${text}` }], isError: true } };
    }
  }
  if (isNotification) return null;
  return { jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${method}` } };
}

export async function runMcpServer(opts: McpOptions): Promise<void> {
  const input = opts.stdin ?? process.stdin;
  const output = opts.stdout ?? process.stdout;
  const rl = createInterface({ input, crlfDelay: Infinity });
  const write = (response: JsonRpcResponse) => {
    output.write(`${JSON.stringify(response)}\n`);
  };
  for await (const line of rl) {
    const trimmed = line.trim();
    if (trimmed === "") continue;
    let message: unknown;
    try {
      message = JSON.parse(trimmed);
    } catch {
      write({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
      continue;
    }
    try {
      const response = await handleMcpMessage(message, opts);
      if (response !== null) write(response);
    } catch (err) {
      const text = err instanceof Error ? err.message : String(err);
      const id = isRecord(message) && (typeof message.id === "string" || typeof message.id === "number") ? message.id : null;
      write({ jsonrpc: "2.0", id, error: { code: -32603, message: text } });
    }
  }
}
