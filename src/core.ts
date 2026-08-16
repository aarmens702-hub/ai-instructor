import { changedFiles } from "./git.js";
import { jsonReport, markdownReport, type ReportInput } from "./report.js";
import type { ReviewRequest } from "./types.js";
import { runValidations } from "./validation.js";

/**
 * Gathers the review facts once, then renders them in the requested format.
 *
 * Both adapters call this, so the CLI and the MCP server report the same
 * findings for the same repository and base ref. They differ only in
 * capability: the MCP server never supplies validation commands.
 *
 * A failing validation is reported rather than thrown - it is the information
 * the caller asked for. A failing `changedFiles` still throws, because if git
 * cannot produce a diff there is no review to write; the adapters render that
 * as a readable message rather than a stack trace.
 */
export async function reviewRepository(request: ReviewRequest): Promise<string> {
  const files = changedFiles(request.repositoryPath, request.baseRef);
  const validations = await runValidations(
    request.validationCommands ?? [],
    request.repositoryPath,
  );

  const input: ReportInput = {
    repositoryPath: request.repositoryPath,
    changedFiles: files,
    validationResults: validations,
  };

  return request.format === "json" ? jsonReport(input) : markdownReport(input);
}
