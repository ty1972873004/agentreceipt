import type { FileCategory } from "./types.js";

const DEPS_FILES = new Set([
  "package.json",
  "package-lock.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "bun.lock",
  "bun.lockb",
  "pyproject.toml",
  "poetry.lock",
  "uv.lock",
  "pipfile",
  "pipfile.lock",
  "go.mod",
  "go.sum",
  "cargo.toml",
  "cargo.lock",
]);

const GENERATED_SEGMENTS = new Set(["dist", "build", "out", "coverage", ".next", ".nuxt", "target"]);
const TEST_SEGMENTS = new Set(["test", "tests", "__tests__", "spec", "specs", "e2e", "cypress"]);
const DOCS_SEGMENTS = new Set(["docs", "doc"]);
const DOCS_FILES = new Set(["license", "license.md", "changelog.md", "contributing.md"]);
const CONFIG_SEGMENTS = new Set([".github", ".circleci", "infra", "k8s", "terraform", "deploy"]);
const CONFIG_EXTS = new Set([".yml", ".yaml", ".toml", ".ini", ".cfg", ".pem", ".key", ".crt"]);
const SOURCE_EXTS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".mts",
  ".cts",
  ".py",
  ".go",
  ".rs",
  ".java",
  ".kt",
  ".swift",
  ".rb",
  ".php",
  ".cs",
  ".c",
  ".cc",
  ".cpp",
  ".h",
  ".hpp",
  ".vue",
  ".svelte",
  ".html",
  ".css",
  ".scss",
  ".less",
  ".sql",
  ".sh",
  ".ps1",
  ".lua",
  ".dart",
]);

export function classifyFile(filePath: string, binary = false): FileCategory {
  if (binary) return "other";
  const normalized = filePath.replace(/\\/g, "/");
  const lower = normalized.toLowerCase();
  const segments = lower.split("/").filter(Boolean);
  const base = segments[segments.length - 1] ?? "";
  const dot = base.lastIndexOf(".");
  const ext = dot > 0 ? base.slice(dot) : "";

  if (DEPS_FILES.has(base) || /^requirements.*\.txt$/.test(base)) return "deps";

  if (
    segments.slice(0, -1).some((s) => GENERATED_SEGMENTS.has(s)) ||
    ext === ".map" ||
    ext === ".snap" ||
    base.endsWith(".min.js") ||
    base.endsWith(".min.css") ||
    base.includes(".generated.")
  ) {
    return "generated";
  }

  if (
    segments.some((s) => TEST_SEGMENTS.has(s)) ||
    /\.(test|spec)\.[cm]?[jt]sx?$/.test(base) ||
    /^test_.+\.py$/.test(base) ||
    /^.+_test\.(py|go)$/.test(base)
  ) {
    return "test";
  }

  if (
    segments.some((s) => DOCS_SEGMENTS.has(s)) ||
    [".md", ".mdx", ".rst", ".txt"].includes(ext) ||
    DOCS_FILES.has(base)
  ) {
    return "docs";
  }

  if (
    segments.some((s) => CONFIG_SEGMENTS.has(s)) ||
    base.startsWith(".env") ||
    base.startsWith("dockerfile") ||
    base.startsWith("docker-compose") ||
    base === "makefile" ||
    /^tsconfig.*\.json$/.test(base) ||
    base.includes(".config.") ||
    /^\.\w*rc/.test(base) ||
    /^\.(gitignore|gitattributes|editorconfig)$/.test(base) ||
    CONFIG_EXTS.has(ext)
  ) {
    return "config";
  }

  if (SOURCE_EXTS.has(ext)) return "source";

  return "other";
}
