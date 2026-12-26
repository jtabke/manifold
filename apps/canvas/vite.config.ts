import { build } from "esbuild";
import { readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { config } from "../../scripts/dev-config.mjs";

const { apiPort, devPort } = config();

const mathjsPlugin = prebundleMathjs();

export default defineConfig({
  plugins: [
    react(),
    offlineReport(),
    mathjsPlugin,
    prebundleLucide(),
    prebundleWorkers(),
  ],
  worker: {
    plugins: () => [mathjsPlugin],
  },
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

// Rollup otherwise parses ~2,500 raw mathjs ESM files 15 times (main + 14 Web Workers).
// Pre-bundling the 7 symbols scientific.ts imports once via esbuild cuts build time ~5x.
function prebundleMathjs(): Plugin {
  const virtualId = "\0manifold-mathjs";
  let cached: Promise<string> | undefined;
  return {
    name: "manifold-prebundle-mathjs",
    enforce: "pre",
    apply: "build",
    resolveId(id) {
      if (id === "mathjs") return virtualId;
    },
    load(id) {
      if (id !== virtualId) return;
      cached ??= build({
        absWorkingDir: fileURLToPath(new URL(".", import.meta.url)),
        stdin: {
          contents: `export {
  create,
  unitDependencies,
  createUnitDependencies,
  floorDependencies,
  ceilDependencies,
  roundDependencies,
  isUnit,
} from "mathjs";`,
          resolveDir: fileURLToPath(new URL(".", import.meta.url)),
        },
        bundle: true,
        write: false,
        format: "esm",
        platform: "browser",
        target: "es2022",
      }).then((res) => res.outputFiles[0].text);
      return cached;
    },
  };
}

// lucide-react's barrel exports ~1,550 individual icon modules that Rollup must
// parse on every build. Bundle only the icons referenced by src/ once via esbuild.
function prebundleLucide(): Plugin {
  const virtualId = "\0manifold-lucide-react";
  let cached: Promise<string> | undefined;
  const collectIcons = (dir: string, icons = new Set<string>()) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) collectIcons(full, icons);
      else if (/\.(?:ts|tsx)$/.test(entry.name)) {
        const text = readFileSync(full, "utf8");
        for (const match of text.matchAll(
          /import\s*\{([^}]+)\}\s*from\s*["']lucide-react["']/g,
        )) {
          for (const rawPart of match[1].split(",")) {
            const part = rawPart.trim();
            if (!part || /^type\s+/.test(part)) continue;
            const clean = part.split(/\s+as\s+/)[0].trim();
            if (clean) icons.add(clean);
          }
        }
      }
    }
    return [...icons].sort();
  };
  return {
    name: "manifold-prebundle-lucide",
    enforce: "pre",
    apply: "build",
    resolveId(id) {
      if (id === "lucide-react") return virtualId;
    },
    load(id) {
      if (id !== virtualId) return;
      const rootDir = fileURLToPath(new URL(".", import.meta.url));
      const names = collectIcons(join(rootDir, "src"));
      cached ??= build({
        absWorkingDir: rootDir,
        stdin: {
          contents: `export { ${names.join(", ")} } from "lucide-react";`,
          resolveDir: rootDir,
        },
        bundle: true,
        write: false,
        format: "esm",
        platform: "browser",
        target: "es2022",
        external: ["react"],
      }).then((res) => res.outputFiles[0].text);
      return cached;
    },
  };
}

// Vite spawns 14 separate Rollup sub-builds for our module Web Workers.
// Bundling each worker once with esbuild and emitting it as a hashed Rollup
// asset produces identical self-contained ES module workers in <1s total.
function prebundleWorkers(): Plugin {
  const cache = new Map<string, Promise<string>>();
  const pattern =
    /new\s+URL\(\s*["']([^"']+\.worker\.ts)["']\s*,\s*import\.meta\.url\s*\)/g;
  return {
    name: "manifold-prebundle-workers",
    enforce: "pre",
    apply: "build",
    buildStart() {
      cache.clear();
    },
    async transform(code, id) {
      if (!code.includes(".worker.ts")) return null;
      const cleanId = id.split("?")[0];
      const matches = [...code.matchAll(pattern)];
      if (!matches.length) return null;
      let out = code;
      for (const match of matches) {
        const entry = resolve(dirname(cleanId), match[1]);
        let bundle = cache.get(entry);
        if (!bundle) {
          bundle = build({
            entryPoints: [entry],
            bundle: true,
            write: false,
            minify: true,
            format: "esm",
            platform: "browser",
            target: "es2022",
          }).then((res) => res.outputFiles[0].text);
          cache.set(entry, bundle);
        }
        const source = await bundle;
        const refId = this.emitFile({
          type: "asset",
          name: basename(entry, ".ts") + ".js",
          source,
        });
        out = out.replace(match[0], `import.meta.ROLLUP_FILE_URL_${refId}`);
      }
      return { code: out, map: null };
    },
  };
}
