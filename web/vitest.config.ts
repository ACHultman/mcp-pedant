import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["web/test/**/*.test.ts"],
    globalSetup: ["web/test/global-setup.ts"],
    testTimeout: 30_000,
  },
});
