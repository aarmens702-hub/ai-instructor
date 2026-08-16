import { describe, expect, it } from "vitest";
import { MAX_REPORT_CHARS, bound } from "../src/mcp-server.js";

describe("bound", () => {
  it("closes a code fence the truncation cut through", () => {
    // A report whose fenced block is still open at the cut point: slicing by
    // character count alone leaves the fence unclosed, so everything after it
    // renders as live Markdown - the same breakout the report renderer's
    // variable-length fences exist to prevent.
    const report = `# Review Report\n\n\`\`\`\n${"x".repeat(MAX_REPORT_CHARS)}\n\`\`\`\n`;

    const fences = bound(report).match(/^`{3,}$/gm) ?? [];

    expect(fences.length % 2).toBe(0);
  });

  it("closes a long fence with one at least as long", () => {
    // report.ts opens with more than three backticks when the output itself
    // contains a fence. CommonMark requires a closing fence at least as long
    // as its opener, so a three-backtick closer leaves this block open.
    const report = `# Review Report\n\n\`\`\`\`\n${"x".repeat(MAX_REPORT_CHARS)}\n\`\`\`\`\n`;

    const longFences = bound(report).match(/^`{4,}$/gm) ?? [];

    expect(longFences.length % 2).toBe(0);
  });
});
