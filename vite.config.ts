import { defineConfig } from "vite";

// The app is served from the APK's assets, so every path is relative.
export default defineConfig({
  base: "./",
  build: {
    outDir: "dist",
    target: "es2022",
  },
  server: {
    // Vite must read reference/theme/theme.css, which sits outside src/.
    fs: { allow: ["."] },
  },
});
