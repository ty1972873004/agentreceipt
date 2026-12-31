import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { Command, CommanderError } from "commander";
import { runCheck, UserError, type CheckIO } from "./check.js";
import { ConfigError, type FailOn } from "./config.js";
import { resolvePostContext, runPost } from "./post.js";
import { renderJson, renderMarkdown } from "./render.js";
import { runVerify } from "./verify.js";
import { VERSION } from "./version.js";

export async function runCli(
  argv: string[],
  io: CheckIO = { stdout: (s) => process.stdout.write(s), stderr: (s) => process.stderr.write(s) },
  cwd: string = process.cwd(),
): Promise<number> {
  let resultCode = 0;
  const program = new Command();
  program.exitOverride();
  program.configureOutput({ writeOut: (s) => io.stdout(s), writeErr: (s) => io.stderr(s) });
  program
    .name("agentreceipt")
    .description("Acceptance receipts for AI coding agents: changes, scope, test evidence, and cost")
    .version(VERSION);

  program
    .command("check")
    .description("Generate an acceptance receipt for the current changes")
    .option("--base <ref>", "base ref to compare against")
    .option("--task <text>", "task description used for scope checks")
    .option("--task-file <path>", "read the task description from a file")
    .option("--test-cmd <cmd>", "test command to run")
    .option("--no-tests", "do not run tests")
    .option("--config <path>", "path to a config file")
    .option("--config-ref <ref>", "read .agentreceipt.yml from a git ref")
    .option("--json", "output JSON instead of Markdown")
    .option("--out <path>", "also write the receipt to a file")
    .option("--fail-on <level>", "severity that fails the check (high, medium, never)")
    .option("--session-log <path>", "agent session JSONL to attach cost evidence from, or \"auto\" for the latest session")
    .option("--no-session", "do not attach session or cost evidence")
    .action(async (opts) => {
      const { receipt, exitCode } = await runCheck(
        {
          cwd,
          base: opts.base,
          task: opts.task,
          taskFile: opts.taskFile,
          testCmd: opts.testCmd,
          noTests: opts.tests === false,
          configPath: opts.config,
          configRef: opts.configRef,
          failOn: opts.failOn as FailOn | undefined,
          json: Boolean(opts.json),
          sessionLog: opts.sessionLog,
          noSession: opts.session === false,
        },
        io,
      );
      if (opts.out) {
        const output = opts.json ? renderJson(receipt) : renderMarkdown(receipt);
        const target = path.resolve(cwd, opts.out);
        await mkdir(path.dirname(target), { recursive: true });
        await writeFile(target, output.endsWith("\n") ? output : `${output}\n`);
      }
      resultCode = exitCode;
    });

  program
    .command("verify")
    .description("Re-check a saved receipt against the current repository state and test evidence")
    .requiredOption("--receipt <path>", "path to the receipt JSON file to verify")
    .option("--base <ref>", "base ref to compare against (default: the receipt's base)")
    .option("--test-cmd <cmd>", "test command to re-run (default: the receipt's recorded command)")
    .option("--no-tests", "do not re-run tests; compare changes and scope only")
    .option("--config <path>", "path to a config file")
    .option("--fail-on <level>", "override fail_on: high, medium, or never")
    .option("--json", "output JSON instead of Markdown")
    .action(async (opts) => {
      const { exitCode } = await runVerify(
        {
          cwd,
          receiptPath: opts.receipt,
          base: opts.base,
          testCmd: opts.testCmd,
          noTests: opts.tests === false,
          configPath: opts.config,
          failOn: opts.failOn as FailOn | undefined,
          json: Boolean(opts.json),
        },
        io,
      );
      resultCode = exitCode;
    });

  program
    .command("post")
    .description("Write the receipt to the job summary and post it as a PR comment")
    .requiredOption("--receipt <path>", "path to the receipt JSON file")
    .option("--exit-code <n>", "exit code to propagate from the check step", "0")
    .action(async (opts) => {
      let event: unknown;
      const eventPath = process.env.GITHUB_EVENT_PATH;
      if (eventPath) {
        try {
          event = JSON.parse(await readFile(eventPath, "utf8"));
        } catch {
          event = undefined;
        }
      }
      const ctx = resolvePostContext(process.env, event);
      resultCode = await runPost(
        { ...ctx, receiptPath: opts.receipt, exitCode: Number(opts.exitCode) || 0, cwd },
        undefined,
        io,
      );
    });

  try {
    await program.parseAsync(argv, { from: "user" });
    return resultCode;
  } catch (err) {
    if (err instanceof CommanderError) {
      return err.exitCode === 0 ? 0 : 2;
    }
    if (err instanceof ConfigError || err instanceof UserError) {
      io.stderr(`error: ${err.message}\n`);
      return 2;
    }
    const message = err instanceof Error ? err.message : String(err);
    io.stderr(`error: ${message}\n`);
    return 2;
  }
}
