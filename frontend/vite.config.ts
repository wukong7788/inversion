import { reactRouter } from "@react-router/dev/vite";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";
import path from "path";

const usePolling = process.env.VITE_USE_POLLING === "1";

export default defineConfig({
  plugins: [tailwindcss(), reactRouter()],
  server: usePolling
    ? {
        watch: {
          usePolling: true,
          interval: 1000,
        },
      }
    : undefined,
  resolve: {
    alias: {
      "~": path.resolve(import.meta.dirname, "app"),
    },
  },
});
