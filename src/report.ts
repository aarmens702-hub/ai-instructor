import type { ChangedFile, ValidationResult } from "./types.js";

export type ReportInput = {
  repositoryPath: string;
  changedFiles: ChangedFile[];
  validationResults: ValidationResult[];
};

/**
 * Wraps validation output in a code fence longer than the longest backtick run
 * the content contains, so the content cannot close its own block and have the
 * remainder rendered as live Markdown. CommonMark allows fences of three or
 * more backticks, and a closing fence must be at least as long as the opener.
 *
 * Backslash-escaping the backticks instead would not work: escapes are not
 * processed inside fenced code, so it would corrupt the output byte-for-byte
 * while leaving the breakout intact.
 */
function fencedBlock(content: string): string[] {
  let longestRun = 0;
  for (const run of content.match(/`+/g) ?? []) {
    longestRun = Math.max(longestRun, run.length);
  }
  const fence = "`".repeat(Math.max(3, longestRun + 1));
  return [fence, content, fence];
}

/**
 * Flattens untrusted text that is rendered inline (headings, list items). A
 * newline there would let the value open a new Markdown block - the same
 * breakout `fencedBlock` prevents for output, by a different route.
 */
function inline(value: string): string {
  return value.replace(/[\r\n]+/g, " ");
}

export type ReportSummary = {
  overallStatus: "passed" | "failed" | "no-validations";
  changedFileCount: number;
  validationCount: number;
  passed: number;
  failed: number;
};

/**
 * Single source of the verdict, so the two renderers can never disagree about
 * whether a review passed.
 */
function summarize(input: ReportInput): ReportSummary {
  const validationCount = input.validationResults.length;
  const failed = input.validationResults.filter((result) => result.status === "failed").length;
  return {
    overallStatus: validationCount === 0 ? "no-validations" : failed > 0 ? "failed" : "passed",
    changedFileCount: input.changedFiles.length,
    validationCount,
    passed: validationCount - failed,
    failed,
  };
}

/**
 * Machine-readable report for CI consumers: structured data, not the Markdown
 * string wrapped in JSON, so a pipeline can branch on individual results.
 */
export function jsonReport(input: ReportInput): string {
  return JSON.stringify(
    {
      repositoryPath: input.repositoryPath,
      changedFiles: input.changedFiles.map((file) => ({
        path: file.path,
        status: file.status,
      })),
      validationResults: input.validationResults.map((result) => ({
        command: result.command,
        status: result.status,
        output: result.output,
        ...(result.exitCode === undefined ? {} : { exitCode: result.exitCode }),
      })),
      summary: summarize(input),
    },
    null,
    2,
  );
}

export function markdownReport(input: ReportInput): string {
  const { overallStatus, changedFileCount, validationCount, passed, failed } = summarize(input);
  const lines = [
    `# Review Report: ${inline(input.repositoryPath)}`,
    "",
    "## Summary",
    "",
    overallStatus === "no-validations"
      ? "**Overall: NOT VALIDATED** (no validations were run)"
      : overallStatus === "failed"
        ? `**Overall: FAILED** (${failed} of ${validationCount} validations failed)`
        : `**Overall: PASSED** (all ${validationCount} validations passed)`,
    "",
    `- Changed files: ${changedFileCount}`,
    `- Validations: ${validationCount} (passed: ${passed}, failed: ${failed})`,
    "",
    "## Changed files",
    "",
  ];
  if (changedFileCount === 0) {
    lines.push("_No changed files were detected._");
  }
  for (const file of input.changedFiles) {
    lines.push(`- ${inline(file.path)} (${file.status})`);
  }
  lines.push("", "## Validation output", "");
  if (validationCount === 0) {
    lines.push("_No validations were run._");
  }
  for (const result of input.validationResults) {
    const status = result.status.toUpperCase();
    lines.push(
      `### ${inline(result.command)} - ${status}`,
      "",
      `- Status: ${status}`,
      result.exitCode === undefined
        ? "- Exit code: not reported (command did not exit)"
        : `- Exit code: ${result.exitCode}`,
      "",
      ...fencedBlock(result.output),
      "",
    );
  }
  return lines.join("\n");
}