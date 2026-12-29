import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const at = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  root: at("."),
  plugins: [react()],
  resolve: { alias: { "@": at("../src") } },
  css: { postcss: {} },
  define: {
    "process.env.NEXT_PUBLIC_WS_URL": JSON.stringify(process.env.VITE_WS_URL ?? ""),
    "process.env.NEXT_PUBLIC_NO_RELAY": JSON.stringify("1"),
  },
  build: { outDir: at("../dist-netlify"), emptyOutDir: true, chunkSizeWarningLimit: 900 },
});
