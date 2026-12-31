export type Severity = "info" | "low" | "medium" | "high";
export type Conclusion = "PASS" | "NEEDS REVIEW" | "FAIL";
export type FileCategory = "source" | "test" | "docs" | "config" | "deps" | "generated" | "other";
export type ChangeStatus = "added" | "modified" | "deleted" | "renamed" | "copied";
export type TestStatus = "passed" | "failed" | "skipped" | "not-found" | "timeout";

export interface RawChangedFile {
  path: string;
  oldPath?: string;
  status: ChangeStatus;
  additions: number;
  deletions: number;
  binary: boolean;
  diff: string;
  before?: string | null;
  after?: string | null;
}

export interface ChangedFile extends RawChangedFile {
  category: FileCategory;
}

export interface ReceiptChange {
  path: string;
  oldPath?: string;
  status: ChangeStatus;
  additions: number;
  deletions: number;
  binary: boolean;
  category: FileCategory;
}

export interface RuleFinding {
  title: string;
  message: string;
  files?: string[];
}

export interface Finding extends RuleFinding {
  ruleId: string;
  severity: Severity;
}

export interface TestEvidence {
  status: TestStatus;
  command?: string;
  exitCode?: number | null;
  durationMs?: number;
  passed?: number;
  failed?: number;
  summary?: string;
  outputHash?: string;
  outputTail?: string;
}

export interface CategorySummary {
  files: number;
  additions: number;
  deletions: number;
}

export interface SessionSummary {
  source: string;
  file?: string;
  sessionId?: string;
  model?: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  reasoningTokens?: number;
  totalTokens: number;
  estimatedCostUsd?: number;
  costSource?: "authoritative" | "pricing";
  toolCalls?: number;
  commands?: string[];
  durationMs?: number;
  startedAt?: string;
  endedAt?: string;
}

export interface Integrity {
  algorithm: "sha256";
  digest: string;
}

export interface Receipt {
  schemaVersion: 1;
  toolVersion: string;
  generatedAt: string;
  base: string;
  head: string;
  task: string | null;
  summary: {
    files: number;
    additions: number;
    deletions: number;
    byCategory: Record<FileCategory, CategorySummary>;
  };
  changes: ReceiptChange[];
  scope: { assessed: boolean; note?: string; anchors?: string[]; outOfScope?: string[] };
  testEvidence: TestEvidence;
  session?: SessionSummary;
  findings: Finding[];
  conclusion: Conclusion;
  reasons: string[];
  integrity: Integrity;
}
