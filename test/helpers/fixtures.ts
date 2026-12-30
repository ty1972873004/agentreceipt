import type { ChangedFile } from "../../src/types.js";

export function change(path: string, overrides: Partial<ChangedFile> = {}): ChangedFile {
  return {
    path,
    status: "modified",
    additions: 1,
    deletions: 0,
    binary: false,
    diff: "",
    category: "source",
    ...overrides,
  };
}
