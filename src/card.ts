import type { Conclusion, FileCategory, Receipt, Severity } from "./types.js";

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatInt(value: number): string {
  return value.toLocaleString("en-US");
}

function formatUsd(value: number): string {
  return `$${value.toFixed(value > 0 && value < 0.01 ? 4 : 2)}`;
}

function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  if (minutes < 60) return rest > 0 ? `${minutes}m ${rest}s` : `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
}

const CONCLUSION_CLASS: Record<Conclusion, string> = {
  PASS: "pass",
  "NEEDS REVIEW": "review",
  FAIL: "fail",
};

const SEVERITY_CLASS: Record<Severity, string> = {
  info: "info",
  low: "low",
  medium: "medium",
  high: "high",
};

const CATEGORY_LABEL: Record<FileCategory, string> = {
  source: "source",
  test: "test",
  docs: "docs",
  config: "config",
  deps: "deps",
  generated: "generated",
  other: "other",
};

function renderChangeRows(receipt: Receipt): string {
  if (receipt.changes.length === 0) {
    return `<tr><td colspan="5" class="empty">No changes</td></tr>`;
  }
  const shown = receipt.changes.slice(0, 60);
  const rows = shown
    .map((change) => {
      const display = change.oldPath ? `${change.oldPath} → ${change.path}` : change.path;
      return `<tr>
        <td class="path">${escapeHtml(display)}</td>
        <td><span class="cat cat-${escapeHtml(change.category)}">${escapeHtml(CATEGORY_LABEL[change.category])}</span></td>
        <td class="muted">${escapeHtml(change.status)}</td>
        <td class="num add">+${change.additions}</td>
        <td class="num del">-${change.deletions}</td>
      </tr>`;
    })
    .join("");
  const more =
    receipt.changes.length > shown.length
      ? `<tr><td colspan="5" class="empty">+${receipt.changes.length - shown.length} more files</td></tr>`
      : "";
  return rows + more;
}

function renderFindings(receipt: Receipt): string {
  if (receipt.findings.length === 0) {
    return `<p class="no-findings">No findings.</p>`;
  }
  return `<ul class="findings">${receipt.findings
    .map(
      (finding) => `<li>
        <span class="sev sev-${SEVERITY_CLASS[finding.severity]}">${escapeHtml(finding.severity)}</span>
        <div class="finding-body">
          <div class="finding-title">${escapeHtml(finding.title)}</div>
          <div class="finding-rule">${escapeHtml(finding.ruleId)}</div>
          <div class="finding-msg">${escapeHtml(finding.message)}</div>
        </div>
      </li>`,
    )
    .join("")}</ul>`;
}

export function renderCardHtml(receipt: Receipt): string {
  const conclusionClass = CONCLUSION_CLASS[receipt.conclusion];
  const evidence = receipt.testEvidence;
  const session = receipt.session;
  const digest = receipt.integrity?.digest ?? "";
  const shortDigest = digest ? `${digest.slice(0, 23)}…` : "none";
  const task = receipt.task ? escapeHtml(receipt.task) : "(no task description)";
  const scopeLine = receipt.scope.assessed
    ? receipt.scope.outOfScope && receipt.scope.outOfScope.length > 0
      ? `Out of scope: ${receipt.scope.outOfScope.map((file) => escapeHtml(file)).join(", ")}`
      : "All changed files are within scope"
    : `Not assessed${receipt.scope.note ? ` — ${escapeHtml(receipt.scope.note)}` : ""}`;

  const testMeta: string[] = [`status <strong>${escapeHtml(evidence.status)}</strong>`];
  if (evidence.command) testMeta.push(`<code>${escapeHtml(evidence.command)}</code>`);
  if (evidence.exitCode !== undefined && evidence.exitCode !== null) testMeta.push(`exit ${evidence.exitCode}`);
  if (evidence.durationMs !== undefined) testMeta.push(formatDuration(evidence.durationMs));
  if (evidence.passed !== undefined) testMeta.push(`${formatInt(evidence.passed)} passed`);
  if (evidence.failed !== undefined) testMeta.push(`${formatInt(evidence.failed)} failed`);

  const costCard = session
    ? `<div class="stat">
        <span class="stat-label">Cost</span>
        <span class="stat-value">${session.estimatedCostUsd !== undefined ? formatUsd(session.estimatedCostUsd) : "n/a"}</span>
        <span class="stat-sub">${session.estimatedCostUsd !== undefined ? (session.costSource === "authoritative" ? "agent-reported" : "from pricing") : "no pricing"}</span>
      </div>`
    : `<div class="stat">
        <span class="stat-label">Cost</span>
        <span class="stat-value">n/a</span>
        <span class="stat-sub">no session log</span>
      </div>`;

  const sessionSection = session
    ? `<section class="block">
        <h2>Session &amp; cost</h2>
        <div class="kv">
          <div><span>Source</span><strong>${escapeHtml(session.source)}${session.model ? ` · ${escapeHtml(session.model)}` : ""}</strong></div>
          <div><span>Tokens</span><strong>${formatInt(session.inputTokens)} in / ${formatInt(session.outputTokens)} out${session.cacheReadTokens ? ` / ${formatInt(session.cacheReadTokens)} cache` : ""}${session.reasoningTokens ? ` / ${formatInt(session.reasoningTokens)} reasoning` : ""}</strong></div>
          ${session.toolCalls !== undefined ? `<div><span>Tool calls</span><strong>${session.toolCalls}</strong></div>` : ""}
          ${session.durationMs !== undefined ? `<div><span>Duration</span><strong>${formatDuration(session.durationMs)}</strong></div>` : ""}
          ${session.commands && session.commands.length > 0 ? `<div class="wide"><span>Commands run</span><strong>${session.commands.map((command) => `<code>${escapeHtml(command)}</code>`).join(" ")}</strong></div>` : ""}
        </div>
      </section>`
    : "";

  const testTail = evidence.outputTail
    ? `<details class="tail"><summary>Test output tail</summary><pre>${escapeHtml(evidence.outputTail)}</pre></details>`
    : "";

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>AgentReceipt — ${escapeHtml(receipt.conclusion)}</title>
<style>
  :root {
    --bg: #070b14; --panel: #0d1424; --panel-2: #111a2e; --line: rgba(148,163,184,0.16);
    --text: #e8eef8; --muted: #98a6bc; --faint: #6b7a92; --teal: #2dd4bf; --violet: #a78bfa;
    --green: #34d399; --amber: #fbbf24; --red: #f87171; --blue: #60a5fa;
    --mono: ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace;
    --sans: -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, "PingFang SC", "Microsoft YaHei", sans-serif;
  }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 32px 16px; background: radial-gradient(1200px 500px at 50% -10%, #13203c 0%, var(--bg) 60%); color: var(--text); font-family: var(--sans); line-height: 1.55; }
  .card { max-width: 860px; margin: 0 auto; background: linear-gradient(180deg, rgba(17,26,46,0.96), rgba(10,16,29,0.96)); border: 1px solid var(--line); border-radius: 20px; overflow: hidden; box-shadow: 0 24px 70px rgba(0,0,0,0.45); }
  .card-head { padding: 26px 28px 22px; border-bottom: 1px solid var(--line); display: flex; align-items: flex-start; justify-content: space-between; gap: 18px; flex-wrap: wrap; }
  .brand { font-family: var(--mono); font-size: 13px; letter-spacing: 0.12em; text-transform: uppercase; color: var(--teal); }
  h1 { margin: 6px 0 0; font-size: 26px; line-height: 1.25; letter-spacing: -0.02em; }
  .task { margin: 10px 0 0; color: var(--muted); font-size: 14px; max-width: 56em; }
  .pill { display: inline-flex; align-items: center; gap: 8px; padding: 8px 14px; border-radius: 999px; font-family: var(--mono); font-weight: 700; font-size: 13px; letter-spacing: 0.04em; white-space: nowrap; }
  .pill::before { content: ""; width: 8px; height: 8px; border-radius: 50%; background: currentColor; box-shadow: 0 0 12px currentColor; }
  .pill.pass { color: var(--green); background: rgba(52,211,153,0.12); border: 1px solid rgba(52,211,153,0.35); }
  .pill.review { color: var(--amber); background: rgba(251,191,36,0.12); border: 1px solid rgba(251,191,36,0.35); }
  .pill.fail { color: var(--red); background: rgba(248,113,113,0.12); border: 1px solid rgba(248,113,113,0.35); }
  .stats { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); border-bottom: 1px solid var(--line); }
  .stat { padding: 18px 22px; border-right: 1px solid var(--line); display: flex; flex-direction: column; gap: 2px; }
  .stat:last-child { border-right: 0; }
  .stat-label { font-family: var(--mono); font-size: 11px; text-transform: uppercase; letter-spacing: 0.1em; color: var(--faint); }
  .stat-value { font-family: var(--mono); font-size: 22px; font-weight: 700; color: var(--text); }
  .stat-sub { font-size: 12px; color: var(--muted); }
  .block { padding: 22px 28px; border-bottom: 1px solid var(--line); }
  .block:last-of-type { border-bottom: 0; }
  h2 { margin: 0 0 12px; font-size: 12px; font-family: var(--mono); text-transform: uppercase; letter-spacing: 0.14em; color: var(--muted); font-weight: 600; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th { text-align: left; font-family: var(--mono); font-size: 11px; text-transform: uppercase; letter-spacing: 0.08em; color: var(--faint); font-weight: 500; padding: 0 10px 8px 0; border-bottom: 1px solid var(--line); }
  td { padding: 9px 10px 9px 0; border-bottom: 1px solid rgba(148,163,184,0.08); vertical-align: top; }
  td.path { font-family: var(--mono); font-size: 12.5px; color: #cbd5e1; word-break: break-all; }
  td.num { font-family: var(--mono); text-align: right; white-space: nowrap; }
  .add { color: var(--green); } .del { color: var(--red); } .muted { color: var(--muted); }
  .empty { text-align: center; color: var(--faint); padding: 16px 0; }
  .cat { font-family: var(--mono); font-size: 11px; padding: 2px 8px; border-radius: 999px; background: rgba(148,163,184,0.12); color: var(--muted); white-space: nowrap; }
  .cat-source { color: var(--blue); background: rgba(96,165,250,0.12); }
  .cat-test { color: var(--green); background: rgba(52,211,153,0.12); }
  .cat-deps { color: var(--violet); background: rgba(167,139,250,0.12); }
  .cat-config { color: var(--amber); background: rgba(251,191,36,0.12); }
  .kv { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px 22px; }
  .kv > div { display: flex; flex-direction: column; gap: 3px; font-size: 13.5px; }
  .kv > div.wide { grid-column: 1 / -1; }
  .kv span { font-family: var(--mono); font-size: 11px; text-transform: uppercase; letter-spacing: 0.08em; color: var(--faint); }
  .kv strong { font-weight: 500; color: #dbe5f3; word-break: break-word; }
  code { font-family: var(--mono); font-size: 12px; color: #cbd5e1; background: rgba(148,163,184,0.1); padding: 1px 6px; border-radius: 5px; }
  .scope { font-size: 13.5px; color: #dbe5f3; }
  .findings { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 10px; }
  .findings li { display: flex; gap: 12px; align-items: flex-start; padding: 12px 14px; background: rgba(7,11,20,0.5); border: 1px solid var(--line); border-radius: 12px; }
  .sev { font-family: var(--mono); font-size: 10.5px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; padding: 3px 8px; border-radius: 6px; flex-shrink: 0; }
  .sev-high { color: var(--red); background: rgba(248,113,113,0.14); }
  .sev-medium { color: var(--amber); background: rgba(251,191,36,0.14); }
  .sev-low { color: var(--blue); background: rgba(96,165,250,0.14); }
  .sev-info { color: var(--muted); background: rgba(148,163,184,0.14); }
  .finding-title { font-size: 13.5px; font-weight: 600; }
  .finding-rule { font-family: var(--mono); font-size: 11px; color: var(--faint); }
  .finding-msg { margin-top: 4px; font-size: 12.5px; color: var(--muted); word-break: break-word; }
  .no-findings { margin: 0; font-size: 13.5px; color: var(--green); }
  .tail { margin-top: 12px; }
  .tail summary { cursor: pointer; font-family: var(--mono); font-size: 11.5px; color: var(--muted); }
  .tail pre { margin: 10px 0 0; padding: 12px; background: #070b14; border: 1px solid var(--line); border-radius: 10px; overflow: auto; font-family: var(--mono); font-size: 11.5px; color: #cbd5e1; max-height: 260px; }
  .card-foot { padding: 16px 28px; border-top: 1px solid var(--line); display: flex; justify-content: space-between; gap: 12px; flex-wrap: wrap; font-family: var(--mono); font-size: 11.5px; color: var(--faint); }
  @media (max-width: 640px) {
    body { padding: 16px 10px; }
    .card-head, .block, .card-foot { padding-left: 18px; padding-right: 18px; }
    .stats { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .stat:nth-child(2) { border-right: 0; }
    .stat:nth-child(-n + 2) { border-bottom: 1px solid var(--line); }
    .kv { grid-template-columns: minmax(0, 1fr); }
  }
</style>
</head>
<body>
<main class="card">
  <header class="card-head">
    <div>
      <div class="brand">AgentReceipt</div>
      <h1>${escapeHtml(receipt.conclusion === "PASS" ? "Ready to accept." : receipt.conclusion === "FAIL" ? "Do not accept yet." : "Review before accepting.")}</h1>
      <p class="task"><strong>Task:</strong> ${task}</p>
    </div>
    <span class="pill ${conclusionClass}">${escapeHtml(receipt.conclusion)}</span>
  </header>

  <section class="stats" aria-label="Summary">
    <div class="stat"><span class="stat-label">Files</span><span class="stat-value">${receipt.summary.files}</span><span class="stat-sub">+${receipt.summary.additions} / -${receipt.summary.deletions}</span></div>
    <div class="stat"><span class="stat-label">Tests</span><span class="stat-value">${escapeHtml(evidence.status)}</span><span class="stat-sub">${evidence.command ? escapeHtml(evidence.command) : "no command"}</span></div>
    <div class="stat"><span class="stat-label">Findings</span><span class="stat-value">${receipt.findings.length}</span><span class="stat-sub">${receipt.findings.filter((finding) => finding.severity === "high").length} high · ${receipt.findings.filter((finding) => finding.severity === "medium").length} medium</span></div>
    ${costCard}
  </section>

  <section class="block">
    <h2>What changed</h2>
    <table>
      <thead><tr><th>File</th><th>Category</th><th>Status</th><th style="text-align:right">+</th><th style="text-align:right">-</th></tr></thead>
      <tbody>${renderChangeRows(receipt)}</tbody>
    </table>
  </section>

  <section class="block">
    <h2>Scope</h2>
    <p class="scope">${scopeLine}</p>
  </section>

  <section class="block">
    <h2>Test evidence</h2>
    <div class="kv">
      <div class="wide"><span>Evidence</span><strong>${testMeta.join(" · ")}</strong></div>
      ${evidence.summary ? `<div class="wide"><span>Summary</span><strong>${escapeHtml(evidence.summary)}</strong></div>` : ""}
      ${evidence.outputHash ? `<div class="wide"><span>Output hash</span><strong><code>${escapeHtml(evidence.outputHash)}</code></strong></div>` : ""}
    </div>
    ${testTail}
  </section>

  ${sessionSection}

  <section class="block">
    <h2>Findings</h2>
    ${renderFindings(receipt)}
  </section>

  <section class="block">
    <h2>Conclusion basis</h2>
    <ul class="findings">${receipt.reasons.map((reason) => `<li><span class="sev sev-info">why</span><div class="finding-body"><div class="finding-msg">${escapeHtml(reason)}</div></div></li>`).join("")}</ul>
  </section>

  <footer class="card-foot">
    <span>agentreceipt ${escapeHtml(receipt.toolVersion)} · ${escapeHtml(receipt.generatedAt)}</span>
    <span title="${escapeHtml(digest)}">digest ${escapeHtml(shortDigest)}</span>
  </footer>
</main>
</body>
</html>
`;
}
