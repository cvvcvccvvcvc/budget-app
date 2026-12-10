import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [
    react(),
    {
      name: "budget-offline",
      apply: "build",
      generateBundle: {
        order: "post",
        handler(_, bundle) {
          if (!bundle["index.html"]) throw new Error("Missing offline entry point");
          const entries = Object.entries(bundle);
          const fixed = [
            "/manifest.webmanifest",
            "/apple-touch-icon.png",
            "/icon-192.png",
            "/icon-512.png",
          ];
          const files = [...entries.map(([name]) => "/" + name), ...fixed];
          const hash = createHash("sha256");
          for (const [name, entry] of entries) {
            hash.update(name).update(entry.type === "chunk" ? entry.code : entry.source);
          }
          for (const url of fixed) hash.update(readFileSync("public" + url));
          const worker = readFileSync("src/client/data/service-worker.js", "utf8");
          hash.update(worker);
          const cache = "budget-shell-" + hash.digest("hex").slice(0, 16);
          this.emitFile({
            type: "asset",
            fileName: "sw.js",
            source: `const BUILD_CACHE = ${JSON.stringify(cache)};\nconst BUILD_FILES = ${JSON.stringify(files)};\n${worker}`,
          });
        },
      },
    },
  ],
});
