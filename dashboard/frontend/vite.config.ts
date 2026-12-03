import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The FastAPI server (dashboard/backend/main.py) runs on 127.0.0.1:8000; /api is proxied to it in dev.
export default defineConfig({
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    proxy: { "/api": "http://127.0.0.1:8000" },
  },
});
