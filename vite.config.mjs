import { defineConfig } from "vite";
import tailwindcss from "@tailwindcss/vite";
import { globSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// The existing application uses classic scripts and inline event handlers.
// Keep their global scope and copy them verbatim into the Vite build.
// Copy the classic .js scripts recursively so adding a feature file needs only
// its script tag in index.html. The separately bundled ui.mjs is not copied.
const classicScripts = globSync("js/**/*.js", {
  cwd: fileURLToPath(new URL("./src/", import.meta.url)),
}).map((file) => file.replaceAll("\\", "/"));
function preserveClassicScripts() {
  return {
    name: "rk-classic-scripts",
    apply: "build",
    generateBundle() {
      for (const fileName of classicScripts) {
        this.emitFile({ type: "asset", fileName, source: readFileSync(new URL("./src/" + fileName, import.meta.url)) });
      }
    }
  };
}

export default defineConfig({
  root: fileURLToPath(new URL("./src", import.meta.url)),
  base: "./",
  plugins: [tailwindcss(), preserveClassicScripts()],
  server: { port: 5173, host: "localhost" },
  build: { outDir: "../dist", emptyOutDir: true }
});
