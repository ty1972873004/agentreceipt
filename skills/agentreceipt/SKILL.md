---
name: agentreceipt
description: Produce an acceptance receipt for your own work before reporting done — what changed, whether it stayed in scope, which tests actually ran, and what the session cost. Use when finishing a coding task, before committing or opening a PR, or whenever the user asks for proof, evidence, or a receipt for agent-written code.
---

# AgentReceipt

Generate a deterministic acceptance receipt for the changes you just made, read it honestly, and include it with your final answer.

## When to use

- You finished a coding task (or a meaningful milestone) and are about to report back.
- The user asks for proof, evidence, a summary of changes, or a receipt.
- Before committing, opening a PR, or handing work to a reviewer.

## Workflow

1. From the repository root, run:

   ```bash
   npx --yes agentreceipt@latest check \
     --task "<the task the user asked for>" \
     --session-log auto \
     --json --out .agentreceipt/receipt.json \
     --html .agentreceipt/card.html
   ```

   - `--task` should quote the user's original request (or a faithful one-line summary).
   - `--session-log auto` attaches token, model, duration, and cost evidence from the latest Claude Code, Codex, or DeepSeek Harness session; drop the flag (or pass `--no-session`) if session logs are unavailable or private.
   - Add `--test-cmd "<command>"` if the repository's test command cannot be auto-detected. Prefer running tests; `--no-tests` produces a `tests.not-run` finding and cannot yield `PASS` when source or test files changed.
   - `--html` writes a self-contained, shareable HTML card for the receipt.
   - The command exits `0` for `PASS` / `NEEDS REVIEW`, `1` for `FAIL`, and `2` for tool errors.

2. Read the receipt (the JSON is in `.agentreceipt/receipt.json`, Markdown is printed by default if you omit `--json`):

   - **FAIL** — fix the high-severity findings (failing tests, deleted tests, sensitive files, out-of-scope edits) and run `check` again before reporting done. Do not report a task as complete while the receipt is `FAIL`.
   - **Receipt integrity:** every receipt carries `integrity.digest` (SHA-256 over the canonical body). Never edit a saved receipt to change its conclusion, findings, or counts — `verify` will report `FAILED` with an Integrity mismatch.
   - **NEEDS REVIEW** — do not hide the findings. Summarize them for the user: which files are out of scope, which source changes lack tests, what new dependencies were added, what the session cost.
   - **PASS** — proceed.

3. Include the Markdown receipt in your final response (or at least: conclusion, changed files summary, scope result, test command + status, and cost if present). Keep it verbatim — do not edit numbers or drop findings.

4. If you want to prove a saved receipt still holds after further edits (or in CI), run:

   ```bash
   npx --yes agentreceipt@latest verify --receipt .agentreceipt/receipt.json
   ```

   `VERIFIED` (exit 0) means the integrity digest matches and changes, scope, tests, and conclusion still match the receipt; `DRIFTED` or `FAILED` (exit 1) means the receipt is stale, was edited, or the code no longer passes.

5. If you need a shareable artifact, run `npx --yes agentreceipt@latest card --receipt .agentreceipt/receipt.json --out .agentreceipt/card.html`. To see local agent usage and cost across Claude Code, Codex, and DSH, run `npx --yes agentreceipt@latest usage --since 7d`.

6. If the user has not set up CI yet, suggest `npx --yes agentreceipt@latest init` to create `.agentreceipt.yml` and a pull_request workflow.

## Rules

- Never edit `.agentreceipt.yml` to silence findings in the same task that produced them. If a finding is a false positive, explain why in your final answer instead.
- Do not claim tests passed unless `agentreceipt` actually ran them (or the user ran them) — the receipt reports the command it executed and its exit code.
- `.agentreceipt/` is reserved for receipt artifacts and is ignored by change collection.

## Output format

The Markdown receipt has these sections: **Conclusion**, **What changed**, **Scope**, **Test evidence**, **Session & cost** (when a session log is attached), **Findings**, **Conclusion basis**. Quote it as-is in a fenced block or as Markdown.
