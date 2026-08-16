#!/usr/bin/env node
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { reviewRepository } from "./core.js";

/**
 * MCP exposes inspection only.
 *
 * The CLI accepts arbitrary validation commands because the person typing them
 * already has a shell on that machine, so the tool grants no capability they
 * lacked. An MCP caller is an autonomous agent that decides what to run from
 * text it reads - including the contents of the repository under review - so
 * the same capability becomes a way for repository content to execute code.
 * Offering it here would be either redundant (the client already has a shell
 * tool, governed by its own approval policy) or dangerous (its host withheld
 * one deliberately), so there is no flag or environment variable to enable it.
 */

/** Reports returned over the wire land in a client's limited context window. */
export const MAX_REPORT_CHARS = 60_000;

export function bound(report: string): string {
  if (report.length <= MAX_REPORT_CHARS) return report;
  const body = report.slice(0, MAX_REPORT_CHARS);

  // Track which fence is open, not just how many there are: report.ts opens
  // with more than three backticks when the output itself contains a fence,
  // and CommonMark closes a fence only with one at least as long.
  let openFence = "";
  for (const line of body.split("\n")) {
    const fence = /^(`{3,})\s*$/.exec(line)?.[1];
    if (!fence) continue;
    if (!openFence) openFence = fence;
    else if (fence.length >= openFence.length) openFence = "";
  }

  const close = openFence ? `\n${openFence}` : "";
  return `${body}${close}\n\n[report truncated: ${report.length} characters total]`;
}

const server = new McpServer({ name: "repository-inspector", version: "2.0.0" });

server.tool(
  "review_repository",
  "Inspects a Git repository and reports which files changed against a base ref. Inspection only: this tool never executes commands.",
  {
    repo_path: z.string().describe("Path to the Git repository to inspect."),
    base_ref: z
      .string()
      .optional()
      .describe("Ref to diff against. Defaults to the repository's own default branch."),
  },
  async ({ repo_path, base_ref }) => {
    try {
      const report = await reviewRepository({
        repositoryPath: repo_path,
        baseRef: base_ref,
      });
      return { content: [{ type: "text" as const, text: bound(report) }] };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        content: [{ type: "text" as const, text: `Inspection failed: ${message}` }],
        isError: true,
      };
    }
  },
);

/** Importing this module must not start a server - tests need the helpers. */
function isEntryPoint(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(entry);
  } catch {
    return false;
  }
}

if (isEntryPoint()) {
  try {
    await server.connect(new StdioServerTransport());
  } catch (error) {
    console.error("Failed to start MCP server:", error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
