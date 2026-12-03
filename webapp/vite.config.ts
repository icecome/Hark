import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

// The frontend is served by the Go binary from the same origin, so every API call is relative.
// During development the dev server proxies to the binary instead.
export default defineConfig({
  plugins: [react()],
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
  server: {
    port: 5273,
    // Vite defaults to `localhost`, which on Windows resolves to `::1` only, so the dev server is
    // unreachable at 127.0.0.1 — the address a tester or a screenshot tool is most likely to paste.
    // Binds IPv4 loopback explicitly rather than `host: true`, which would expose the dev server on
    // every interface. IPv6 loopback is not bound; use 127.0.0.1 or localhost.
    host: "127.0.0.1",
    strictPort: true,
    proxy: {
      "/api": "http://127.0.0.1:8099",
      "/better-auth": "http://127.0.0.1:8099",
      "/account": "http://127.0.0.1:8099",
      "/subscriptions": "http://127.0.0.1:8099",
      "/entries": "http://127.0.0.1:8099",
      "/reads": "http://127.0.0.1:8099",
      "/lists": "http://127.0.0.1:8099",
      "/categories": "http://127.0.0.1:8099",
      "/feeds": "http://127.0.0.1:8099",
      "/setup": "http://127.0.0.1:8099",
    },
  },
})
