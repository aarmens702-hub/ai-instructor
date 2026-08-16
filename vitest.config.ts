import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Only source tests. Without this, a previous `npm run build` leaves compiled
    // copies under dist/ that vitest would collect and run a second time.
    include: ["test/**/*.test.ts"],
  },
});
