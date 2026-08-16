import { describe, expect, it, vi } from "vitest";
import { CliUsageError, defaultOutputPath, main, parseArgs, USAGE } from "../src/cli.js";

describe("parseArgs", () => {
  it("keeps a repository path that contains spaces intact", () => {
    const args = parseArgs(["review", "--repo", "/Users/me/My Projects/app"]);

    expect(args.command).toBe("review");
    expect(args.repositoryPath).toBe("/Users/me/My Projects/app");
  });

  it("rejects --validate with no following value instead of storing undefined", () => {
    expect(() => parseArgs(["review", "--repo", "./repo", "--validate"])).toThrow(CliUsageError);
    expect(() => parseArgs(["review", "--repo", "./repo", "--validate"])).toThrow(
      /Missing value for --validate/,
    );
  });

  it("treats a following flag as a missing value", () => {
    expect(() => parseArgs(["review", "--validate", "--repo", "./repo"])).toThrow(
      /Missing value for --validate/,
    );
  });

  it.each(["--repo", "--base-ref", "--format", "--validate", "--output"])(
    "rejects a trailing %s with no value",
    (flag) => {
      expect(() => parseArgs(["review", flag])).toThrow(CliUsageError);
      expect(() => parseArgs(["review", flag])).toThrow(new RegExp(`Missing value for \\${flag}`));
    },
  );

  it("rejects an unknown flag rather than silently ignoring it", () => {
    expect(() => parseArgs(["review", "--repo", "./repo", "--base_ref", "v1.0"])).toThrow(
      CliUsageError,
    );
    expect(() => parseArgs(["review", "--repo", "./repo", "--base_ref", "v1.0"])).toThrow(
      /Unknown option "--base_ref"\. Did you mean "--base-ref"\?/,
    );
  });

  it("reports an unknown flag with no near match plainly", () => {
    expect(() => parseArgs(["review", "--nope"])).toThrow(/Unknown option "--nope"\.$/);
  });

  it("rejects an unexpected positional argument", () => {
    expect(() => parseArgs(["review", "extra"])).toThrow(/Unexpected argument "extra"/);
  });

  it.each(["markdown", "json"] as const)("accepts --format %s", (format) => {
    expect(parseArgs(["review", "--repo", "./repo", "--format", format]).format).toBe(format);
  });

  it("rejects an unsupported --format value", () => {
    expect(() => parseArgs(["review", "--repo", "./repo", "--format", "xml"])).toThrow(
      CliUsageError,
    );
    expect(() => parseArgs(["review", "--repo", "./repo", "--format", "xml"])).toThrow(
      /Invalid value "xml" for --format.*markdown, json/,
    );
  });

  it("accumulates multiple --validate flags in order", () => {
    const args = parseArgs([
      "review",
      "--repo",
      "./repo",
      "--validate",
      "npm test",
      "--validate",
      "npm run lint",
    ]);

    expect(args.validations).toEqual(["npm test", "npm run lint"]);
  });

  it("parses --output, including paths with spaces", () => {
    const args = parseArgs(["review", "--repo", "./repo", "--output", "reports/my report.md"]);

    expect(args.outputPath).toBe("reports/my report.md");
  });

  it("uses the first positional token as the command", () => {
    expect(parseArgs(["review"]).command).toBe("review");
    expect(parseArgs([]).command).toBe("");
  });

  it.each(["--help", "-h"])("recognises %s anywhere on the line", (flag) => {
    expect(parseArgs([flag]).help).toBe(true);
    expect(parseArgs(["review", flag]).help).toBe(true);
    expect(parseArgs(["review", "--repo", "./repo"]).help).toBe(false);
  });
});

describe("USAGE", () => {
  it("documents every supported flag", () => {
    for (const flag of ["--repo", "--base-ref", "--format", "--validate", "--output", "--help"]) {
      expect(USAGE).toContain(flag);
    }
    expect(USAGE).toContain("review");
  });
});

describe("main", () => {
  it("prints usage and exits 0 for --help", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      await expect(main(["--help"])).resolves.toBe(0);
      expect(log).toHaveBeenCalledWith(USAGE);
    } finally {
      log.mockRestore();
    }
  });
});

describe("defaultOutputPath", () => {
  it("keeps the historical markdown filename and follows the format otherwise", () => {
    expect(defaultOutputPath(undefined)).toBe("review-report.md");
    expect(defaultOutputPath("markdown")).toBe("review-report.md");
    expect(defaultOutputPath("json")).toBe("review-report.json");
  });
});
