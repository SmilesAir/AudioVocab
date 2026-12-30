import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import { defineConfig } from "vitest/config";

const version = `${new Date().toISOString().slice(0, 16).replace("T", " ")} ${(process.env.GITHUB_SHA ?? "local").slice(0, 7)}`;

export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify(version) },
  base: "./", // Works under any path, including GitHub Pages' /<repo>/.
  plugins: [
    react(),
    VitePWA({
      registerType: "autoUpdate",
      manifest: {
        name: "AudioVocab",
        short_name: "AudioVocab",
        description: "Say Spanish phrases, hear the English, and practice them later.",
        display: "standalone",
        orientation: "portrait",
        start_url: "./",
        scope: "./",
        theme_color: "#1d3fa6",
        background_color: "#f3f6fc",
        icons: [
          { src: "icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "icon-512.png", sizes: "512x512", type: "image/png" },
          { src: "icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      workbox: {
        globPatterns: ["**/*.{js,css,html,svg,png}"],
        runtimeCaching: [
          {
            urlPattern: ({ url, request }) => request.destination === "image" && url.hostname.endsWith(".wikimedia.org"),
            handler: "CacheFirst",
            options: { cacheName: "pictures", expiration: { maxEntries: 3000 }, cacheableResponse: { statuses: [200] } },
          },
        ],
      },
    }),
  ],
  test: { include: ["tests/**/*.test.ts"], setupFiles: ["fake-indexeddb/auto"] },
});
