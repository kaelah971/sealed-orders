import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";

// The public REST API sends no CORS headers, so the browser reaches it through
// the dev (and preview) server: /lcd/* is forwarded to QORE_REST_PROXY_TARGET.
// In production, serve the app behind a proxy that does the same, or set
// VITE_QORE_REST_URL to an endpoint that allows your origin.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, ".", "");
  const target = env.QORE_REST_PROXY_TARGET || "http://localhost:1317";
  const proxy = {
    "/lcd": { target, changeOrigin: true, rewrite: (p: string) => p.replace(/^\/lcd/, "") },
    "/agent": { target: env.AGENT_URL || "http://127.0.0.1:8787", changeOrigin: true, rewrite: (p: string) => p.replace(/^\/agent/, "") },
    // the sandbox agent mounts its routes under /demo-agent, so the prefix is kept
    "/demo-agent": { target: env.DEMO_AGENT_URL || env.AGENT_URL || "http://127.0.0.1:8787", changeOrigin: true },
  };
  return {
    plugins: [react()],
    server: { port: 5173, proxy },
    preview: { proxy },
  };
});
