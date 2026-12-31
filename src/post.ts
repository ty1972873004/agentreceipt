import { appendFile, readFile } from "node:fs/promises";
import path from "node:path";
import { UserError } from "./check.js";
import { COMMENT_MARKER, renderMarkdown } from "./render.js";
import type { Receipt } from "./types.js";

export interface PostContext {
  token?: string;
  repo?: string;
  prNumber?: number;
  headRepo?: string;
  eventName?: string;
  apiUrl: string;
  summaryPath?: string;
}

export interface PostOptions extends PostContext {
  receiptPath: string;
  exitCode?: number;
  cwd?: string;
}

interface EventPayload {
  pull_request?: {
    number?: number;
    head?: { repo?: { full_name?: string } };
  };
}

export function resolvePostContext(env: NodeJS.ProcessEnv, event?: unknown): PostContext {
  const pullRequest = (event as EventPayload | undefined)?.pull_request;
  return {
    token: env.GITHUB_TOKEN || undefined,
    repo: env.GITHUB_REPOSITORY || undefined,
    eventName: env.GITHUB_EVENT_NAME || undefined,
    apiUrl: env.GITHUB_API_URL || "https://api.github.com",
    summaryPath: env.GITHUB_STEP_SUMMARY || undefined,
    prNumber: pullRequest?.number,
    headRepo: pullRequest?.head?.repo?.full_name,
  };
}

export async function upsertPrComment(args: {
  token: string;
  apiUrl: string;
  repo: string;
  prNumber: number;
  body: string;
  fetchImpl?: typeof fetch;
}): Promise<"created" | "updated"> {
  const doFetch = args.fetchImpl ?? fetch;
  const headers: Record<string, string> = {
    Authorization: `Bearer ${args.token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "agentreceipt",
    "Content-Type": "application/json",
  };
  const base = `${args.apiUrl.replace(/\/$/, "")}/repos/${args.repo}/issues`;
  let nextUrl: string | undefined = `${base}/${args.prNumber}/comments?per_page=100&sort=created&direction=desc`;
  let existing: { id: number; body?: string } | undefined;
  for (let page = 0; page < 10 && nextUrl; page++) {
    const listRes: Response = await doFetch(nextUrl, { headers });
    if (!listRes.ok) throw new Error(`GitHub API ${listRes.status}`);
    const comments = (await listRes.json()) as Array<{ id: number; body?: string }>;
    if (Array.isArray(comments)) {
      existing = comments.find((comment) => typeof comment.body === "string" && comment.body.includes(COMMENT_MARKER));
    }
    if (existing) break;
    const link: string = listRes.headers?.get?.("link") ?? "";
    const match: RegExpMatchArray | null = link.match(/<([^>]+)>;\s*rel="next"/);
    nextUrl = match ? match[1] : undefined;
  }
  if (existing) {
    const res = await doFetch(`${base}/comments/${existing.id}`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ body: args.body }),
    });
    if (!res.ok) throw new Error(`GitHub API ${res.status}`);
    return "updated";
  }
  const res = await doFetch(`${base}/${args.prNumber}/comments`, {
    method: "POST",
    headers,
    body: JSON.stringify({ body: args.body }),
  });
  if (!res.ok) throw new Error(`GitHub API ${res.status}`);
  return "created";
}

export async function runPost(
  opts: PostOptions,
  fetchImpl: typeof fetch = fetch,
  io: { stdout: (s: string) => void; stderr: (s: string) => void } = {
    stdout: (s) => process.stdout.write(s),
    stderr: (s) => process.stderr.write(s),
  },
): Promise<number> {
  const receiptPath = path.resolve(opts.cwd ?? process.cwd(), opts.receiptPath);
  let receipt: Receipt;
  try {
    receipt = JSON.parse(await readFile(receiptPath, "utf8")) as Receipt;
  } catch (err) {
    throw new UserError(`Cannot read receipt: ${(err as Error).message}`);
  }

  const body = renderMarkdown(receipt);
  if (opts.summaryPath) {
    await appendFile(opts.summaryPath, `${body}\n`);
  }

  const isFork = Boolean(
    opts.eventName === "pull_request" && opts.repo && opts.headRepo && opts.headRepo !== opts.repo,
  );
  const canComment = Boolean(
    opts.token &&
      opts.repo &&
      opts.prNumber &&
      opts.eventName === "pull_request" &&
      (!opts.headRepo || opts.headRepo === opts.repo),
  );

  if (canComment) {
    try {
      const action = await upsertPrComment({
        token: opts.token as string,
        apiUrl: opts.apiUrl,
        repo: opts.repo as string,
        prNumber: opts.prNumber as number,
        body,
        fetchImpl,
      });
      io.stdout(`posted receipt to ${opts.repo}#${opts.prNumber} (${action})\n`);
    } catch (err) {
      io.stderr(`warning: could not post PR comment: ${(err as Error).message}\n`);
    }
  } else if (isFork) {
    io.stdout("fork PR: skipping PR comment; receipt written to job summary only\n");
  } else {
    io.stdout("no pull_request context: skipping PR comment\n");
  }

  return opts.exitCode ?? 0;
}
