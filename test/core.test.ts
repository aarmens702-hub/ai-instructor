import { describe, expect, it, vi } from "vitest";

// core's own job is selection: gather the facts once, then render them in the
// requested format. Git inspection and validation execution are covered by
// their own suites, so they are stubbed here to keep this about the choice.
vi.mock("../src/git.js", () => ({
  changedFiles: () => [{ path: "src/index.ts", status: "modified" }],
}));

vi.mock("../src/validation.js", () => ({
  runValidations: async () => [],
}));

const { reviewRepository } = await import("../src/core.js");

describe("reviewRepository", () => {
  it("renders JSON when the requested format is json", async () => {
    const output = await reviewRepository({
      repositoryPath: "/tmp/example",
      format: "json",
    });

    const parsed = JSON.parse(output);
    expect(parsed.repositoryPath).toBe("/tmp/example");
  });
});
