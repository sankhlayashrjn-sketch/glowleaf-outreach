import { defineConfig } from "vitest/config";
export default defineConfig({
  resolve: { alias: { "@": __dirname } },
  test: { setupFiles: ["tests/setup.ts"] }, // live tests only ever use TEST_DATABASE_URL
});
