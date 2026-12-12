import { defineConfig } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

// The build inlines all JS and CSS into one dist/index.html, so the page can be
// hosted anywhere (GitHub Pages, an artifact viewer, or opened from disk).
export default defineConfig({
  base: "./",
  plugins: [viteSingleFile()],
  build: { target: "es2020" },
  test: {
    environment: "node",
    include: ["test/**/*.test.js"],
    coverage: { include: ["src/core/**", "src/sim/**"], reporter: ["text", "html"] },
  },
});
