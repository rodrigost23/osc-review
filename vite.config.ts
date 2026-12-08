import { defineConfig } from "vitest/config";

export default defineConfig({
  // relative paths so the build works on GitHub Pages sub-paths
  base: "./",
  test: {
    environment: "jsdom",
  },
});
