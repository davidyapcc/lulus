import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "cloudflare:workers": fileURLToPath(
        new URL("test/stubs/cloudflare-workers.ts", import.meta.url),
      ),
    },
  },
  test: {
    include: ["test/**/*.test.ts"],
    // The tests use a real database, which can be several times slower on a CI runner.
    testTimeout: 20_000,
    // Bundled by Vitest, so the alias above reaches its import.
    server: { deps: { inline: ["@cloudflare/workers-oauth-provider"] } },
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      reporter: ["text", "lcov"],
      thresholds: { 100: true },
    },
  },
});
