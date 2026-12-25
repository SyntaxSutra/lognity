import { defineConfig } from "vitest/config";

// The test files share one database, so run them one after another.
export default defineConfig({ test: { fileParallelism: false, testTimeout: 15_000 } });
