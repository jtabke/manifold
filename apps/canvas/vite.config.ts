import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { config } from "../../scripts/dev-config.mjs";

const { apiPort, devPort } = config();

export default defineConfig({
  plugins: [react(), offlineReport()],
  build: {
    reportCompressedSize: !process.env.CI,
  },
  resolve: {
    alias: {
      // Mermaid's default core entry fans out to ~4,000 raw node_modules files
      // (elk, cytoscape, d3, lodash-es) on every Rollup build; its pre-bundled
      // ESM entry preserves lazy diagram chunks while cutting build time ~4x.
      mermaid: "mermaid/dist/mermaid.esm.min.mjs",
    },
  },
  server: {
    host: "127.0.0.1",
    port: devPort,
    strictPort: true,
    proxy: { "/api": `http://127.0.0.1:${apiPort}` },
  },
});

// Produce a self-contained reader only when Share is requested in development.
// Production ships the reader as a lazy chunk, separate from the canvas.
function offlineReport(): Plugin {
  const name = "virtual:study-viewer";
  return {
    name: "manifold-study-viewer",
    resolveId(id) {
      if (id === name) return "\0" + name;
    },
    async load(id) {
      if (id !== "\0" + name) return;
      const result = await build({
        absWorkingDir: fileURLToPath(new URL(".", import.meta.url)),
        entryPoints: ["src/regions/studyViewer.tsx"],
        bundle: true,
        write: false,
        outdir: "report",
        minify: true,
        metafile: true,
        platform: "browser",
        target: "es2022",
        jsx: "automatic",
        format: "iife",
        define: { "process.env.NODE_ENV": '"production"' },
      });
      for (const file of Object.keys(result.metafile.inputs))
        if (file.startsWith("src/"))
          this.addWatchFile(fileURLToPath(new URL(file, import.meta.url)));
      const code = (extension: string) =>
        JSON.stringify(
          result.outputFiles.find((f) => f.path.endsWith(extension))!.text,
        );
      return "export const js=" + code(".js") + ",css=" + code(".css") + ";";
    },
  };
}
