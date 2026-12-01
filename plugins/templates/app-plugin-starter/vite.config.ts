import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// One HTML page per frame: index.html is the Selection Summary dialog and
// sidebar.html is the metadata sidebar panel (see manifest.json).
export default defineConfig({
  // Relative asset paths: refern serves the plugin from its own folder.
  base: "./",
  plugins: [react()],
  // No PostCSS: plain CSS and the prebuilt @refern/plugin-sdk/ui.css.
  css: { postcss: { plugins: [] } },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    // The oldest WebView refern runs in (Safari 15 on macOS).
    target: "safari15",
    rollupOptions: {
      input: { index: "index.html", sidebar: "sidebar.html" },
      // React and the SDK, shared by both pages.
      output: { chunkFileNames: "assets/shared-[hash].js" },
    },
  },
});
