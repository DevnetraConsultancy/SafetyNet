import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

// onnxruntime-web's WebAssembly runtime (~30 MB) is loaded from a CDN at run time (see src/lib/detector.ts),
// so it is left out of the build. Cloudflare limits a single static file to 25 MB.
const dropOrtWasm = (): Plugin => ({
  name: "drop-ort-wasm",
  generateBundle(_, bundle) {
    for (const k of Object.keys(bundle)) if (/ort-wasm.*\.wasm$/.test(k)) delete bundle[k];
  },
});

// During `npm run dev`, API calls go to the local Cloudflare Worker (wrangler dev, port 8787).
export default defineConfig({
  plugins: [react(), dropOrtWasm()],
  define: { __BUILD_TIME__: JSON.stringify(new Date().toISOString()) },
  server: { proxy: { "/api": "http://localhost:8787" } },
  optimizeDeps: { exclude: ["onnxruntime-web"] },
  worker: { format: "es" },
  build: { chunkSizeWarningLimit: 1000 },
});
