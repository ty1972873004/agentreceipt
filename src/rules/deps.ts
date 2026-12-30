import type { ChangedFile } from "../types.js";
import type { Rule } from "./types.js";

function npmDeps(text: string | null | undefined): string[] {
  if (!text) return [];
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>;
    const names: string[] = [];
    for (const section of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]) {
      const value = parsed[section];
      if (value && typeof value === "object" && !Array.isArray(value)) {
        for (const name of Object.keys(value as Record<string, unknown>)) names.push(name);
      }
    }
    return names;
  } catch {
    return [];
  }
}

function requirementsDeps(text: string | null | undefined): string[] {
  if (!text) return [];
  const names: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || line.startsWith("-")) continue;
    const name = line.split(/[<>=!~;@[\]\s]/)[0]?.toLowerCase();
    if (name) names.push(name);
  }
  return names;
}

function goModDeps(text: string | null | undefined): string[] {
  if (!text) return [];
  const names: string[] = [];
  let inRequireBlock = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (/^require\s*\($/.test(line)) {
      inRequireBlock = true;
      continue;
    }
    if (inRequireBlock && line === ")") {
      inRequireBlock = false;
      continue;
    }
    const match = inRequireBlock
      ? raw.match(/^\s*([A-Za-z0-9._~\-/]+)\s+v\S+/)
      : raw.match(/^require\s+([A-Za-z0-9._~\-/]+)\s+v\S+/);
    if (match) names.push(match[1]);
  }
  return names;
}

function cargoDeps(text: string | null | undefined): string[] {
  if (!text) return [];
  const names: string[] = [];
  let section = "";
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith("[") && line.endsWith("]")) {
      section = line.slice(1, -1).trim();
      const tableMatch = section.match(/^(?:workspace\.)?(?:dev-|build-)?dependencies\.(.+)$/);
      if (tableMatch) names.push(tableMatch[1].replace(/^["']|["']$/g, ""));
      continue;
    }
    if (!section) continue;
    const isDepsSection =
      ["dependencies", "dev-dependencies", "build-dependencies", "workspace.dependencies"].includes(section) ||
      section.endsWith(".dependencies");
    if (!isDepsSection) continue;
    const match = line.match(/^([A-Za-z0-9_-]+)\s*=/);
    if (match) names.push(match[1]);
  }
  return names;
}

export function detectNewDependencies(file: ChangedFile): string[] {
  if (file.category !== "deps") return [];
  const base = file.path.replace(/\\/g, "/").split("/").pop()?.toLowerCase() ?? "";
  const before = file.before ?? null;
  const after = file.after ?? null;
  let beforeNames: string[];
  let afterNames: string[];
  if (base === "package.json") {
    beforeNames = npmDeps(before);
    afterNames = npmDeps(after);
  } else if (/^requirements.*\.txt$/.test(base)) {
    beforeNames = requirementsDeps(before);
    afterNames = requirementsDeps(after);
  } else if (base === "go.mod") {
    beforeNames = goModDeps(before);
    afterNames = goModDeps(after);
  } else if (base === "cargo.toml") {
    beforeNames = cargoDeps(before);
    afterNames = cargoDeps(after);
  } else {
    return [];
  }
  const beforeSet = new Set(beforeNames);
  return afterNames.filter((name, index) => !beforeSet.has(name) && afterNames.indexOf(name) === index);
}

export const depsRules: Rule[] = [
  {
    id: "deps.new-dependency",
    defaultSeverity: "medium",
    evaluate(ctx) {
      const parts: string[] = [];
      const files: string[] = [];
      for (const file of ctx.changes) {
        const deps = detectNewDependencies(file);
        if (deps.length === 0) continue;
        parts.push(`${file.path}: ${deps.join(", ")}`);
        files.push(file.path);
      }
      if (parts.length === 0) return [];
      return [{ title: "New dependencies added", message: parts.join("; "), files }];
    },
  },
];
