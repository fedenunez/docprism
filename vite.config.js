import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  base: "./",
  plugins: [react()],
  test: {
    include: ["src/**/*.test.{js,jsx}", "electron/**/*.test.{js,jsx}"],
    exclude: ["e2e/**", "node_modules/**"]
  }
});
