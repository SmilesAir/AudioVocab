import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  use: { ...devices["Pixel 7"], baseURL: "http://localhost:4179" },
  webServer: { command: "npx vite preview --port 4179 --strictPort", url: "http://localhost:4179" },
});
