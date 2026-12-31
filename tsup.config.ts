import { defineConfig } from "tsup";

export default defineConfig({
  entry: { cli: "src/bin.ts", index: "src/index.ts" },
  format: ["esm"],
  target: "node20",
  clean: true,
  sourcemap: false,
  banner: { js: "#!/usr/bin/env node" },
});
