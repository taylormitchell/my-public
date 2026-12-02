import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const apiProxyTarget = process.env.VITE_API_PROXY_TARGET ?? "http://127.0.0.1:3011";

export default defineConfig({
  plugins: [
    react(),
    {
      // The interface chunk is imported dynamically so the entry can start loading data first; fetching it in parallel keeps that from adding a round trip.
      name: "preload-interface",
      transformIndexHtml: (_html, context) => {
        const chunk = Object.values(context.bundle ?? {}).find((file) => file.type === "chunk" && file.name === "main");
        return chunk ? [{ tag: "link", attrs: { rel: "modulepreload", crossorigin: true, href: `/${chunk.fileName}` }, injectTo: "head" }] : [];
      },
    },
  ],
  root: fileURLToPath(new URL("src/web", import.meta.url)),
  server: {
    proxy: {
      "/api": { target: apiProxyTarget, changeOrigin: true },
    },
  },
  build: {
    outDir: "../../dist/web",
    emptyOutDir: true,
  },
});
