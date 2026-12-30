import path from "path";
import { fileURLToPath } from "url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  return {
    plugins: [react(), tailwindcss()],
    // The browser game and WebSocket server share the same Render origin.
    // NetClient derives wss://<current-host>/ws at runtime when no override is set.
    define: {
      "process.env.NEXT_PUBLIC_WS_URL": JSON.stringify(env.PUBLIC_WS_URL ?? process.env.PUBLIC_WS_URL ?? ""),
      "process.env.NEXT_PUBLIC_NO_RELAY": JSON.stringify("1"),
    },
    build: {
      outDir: "dist",
      emptyOutDir: true,
      chunkSizeWarningLimit: 1200,
    },
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "src"),
      },
    },
  };
});
