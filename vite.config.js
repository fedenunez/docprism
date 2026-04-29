import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  base: "./",
  plugins: [react()],
  server: {
    proxy: {
      "/api": "http://localhost:3456",
      "/ws": {
        target: "ws://localhost:3456",
        ws: true
      }
    }
  },
  test: {
    include: ["src/**/*.test.{js,jsx}", "shared/**/*.test.{js,jsx}", "electron/**/*.test.{js,jsx}"],
    exclude: ["e2e/**", "node_modules/**"]
  }
});
