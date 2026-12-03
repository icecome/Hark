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
    proxy: {
      "/api": "http://127.0.0.1:8080",
      "/better-auth": "http://127.0.0.1:8080",
      "/account": "http://127.0.0.1:8080",
      "/subscriptions": "http://127.0.0.1:8080",
      "/entries": "http://127.0.0.1:8080",
      "/reads": "http://127.0.0.1:8080",
      "/lists": "http://127.0.0.1:8080",
      "/categories": "http://127.0.0.1:8080",
      "/feeds": "http://127.0.0.1:8080",
      "/setup": "http://127.0.0.1:8080",
    },
  },
})
