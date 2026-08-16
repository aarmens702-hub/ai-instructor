import { describe, expect, it } from "vitest";
import type { ValidationOptions } from "../src/validation.js";
import { runValidation, runValidations } from "../src/validation.js";
import type { ValidationResult } from "../src/types.js";

const CWD = process.cwd();

/** Runs a command that is expected to be runnable, so tests can skip the null check. */
async function run(
  command: string,
  cwd: string = CWD,
  options?: ValidationOptions,
): Promise<ValidationResult> {
  const result = await runValidation(command, cwd, options);
  if (result === null) throw new Error(`expected a result for ${JSON.stringify(command)}`);
  return result;
}

describe("runValidation", () => {
  it("resolves a passing command with exitCode 0 and its output", async () => {
    const result = await run("echo all-good");

    expect(result.command).toBe("echo all-good");
    expect(result.status).toBe("passed");
    expect(result.exitCode).toBe(0);
    expect(result.output).toContain("all-good");
  });

  it("resolves a failing command with its exit code instead of rejecting", async () => {
    const result = await run("echo something-broke; exit 3");

    expect(result.status).toBe("failed");
    expect(result.exitCode).toBe(3);
    expect(result.output).toContain("something-broke");
  });

  it("captures stderr, not just stdout, when a command fails", async () => {
    const result = await run("echo on-stdout; echo on-stderr 1>&2; exit 1");

    expect(result.status).toBe("failed");
    expect(result.exitCode).toBe(1);
    expect(result.output).toContain("on-stdout");
    expect(result.output).toContain("on-stderr");
  });

  it("captures stdout and stderr together when a command passes", async () => {
    const result = await run("echo passing-stdout; echo passing-stderr 1>&2");

    expect(result.status).toBe("passed");
    expect(result.output).toContain("passing-stdout");
    expect(result.output).toContain("passing-stderr");
  });

  it("fails a timed-out command, keeping the output it produced first", async () => {
    const startedAt = Date.now();

    const result = await run("echo before-the-hang; sleep 2", CWD, {
      timeoutMs: 250,
      killGraceMs: 250,
    });

    expect(Date.now() - startedAt).toBeLessThan(2_000);
    expect(result.status).toBe("failed");
    expect(result.output).toContain("before-the-hang");
    expect(result.output).toMatch(/timed out/i);
    // The command never exited on its own, so there is no exit code to report.
    expect(result.exitCode).toBeUndefined();
  });

  it("still fails a timed-out command that ignores SIGTERM", async () => {
    const startedAt = Date.now();

    // `exec` only calls back once the child's output streams close, so a command
    // that survives SIGTERM would otherwise hang the whole review forever.
    const result = await run("trap '' TERM; sleep 1", CWD, {
      timeoutMs: 150,
      killGraceMs: 150,
    });

    expect(Date.now() - startedAt).toBeLessThan(1_000);
    expect(result.status).toBe("failed");
    expect(result.output).toMatch(/timed out/i);
    expect(result.exitCode).toBeUndefined();
  });

  it("fails gracefully when output exceeds the capture limit", async () => {
    const result = await run("yes hello | head -c 200000", CWD, { maxBuffer: 1024 });

    expect(result.status).toBe("failed");
    expect(result.output).toContain("hello");
    expect(result.output).toMatch(/truncat/i);
  });

  it("skips empty and whitespace-only commands", async () => {
    expect(await runValidation("", CWD)).toBeNull();
    expect(await runValidation("   ", CWD)).toBeNull();
    expect(await runValidation("\t\n ", CWD)).toBeNull();
  });

  it("skips a non-string command, such as --validate with no value", async () => {
    expect(await runValidation(undefined as unknown as string, CWD)).toBeNull();
    expect(await runValidation(null as unknown as string, CWD)).toBeNull();
  });

  it("fails instead of rejecting when the command cannot be started", async () => {
    const result = await run("echo hi", "/definitely/not/a/real/directory");

    expect(result.status).toBe("failed");
    expect(result.exitCode).toBeUndefined();
    expect(result.output.length).toBeGreaterThan(0);
  });
});

describe("runValidations", () => {
  it("returns a result per command and keeps going after a failure", async () => {
    const results = await runValidations(["echo first", "echo broke; exit 4", "echo third"], CWD);

    expect(results).toHaveLength(3);
    expect(results.map((result) => result.status)).toEqual(["passed", "failed", "passed"]);
    expect(results.map((result) => result.exitCode)).toEqual([0, 4, 0]);
    expect(results[1].output).toContain("broke");
    expect(results[2].output).toContain("third");
  });

  it("skips blank and non-string commands without dropping the real ones", async () => {
    const commands = ["", "   ", undefined as unknown as string, "echo kept"];

    const results = await runValidations(commands, CWD);

    expect(results).toHaveLength(1);
    expect(results[0].command).toBe("echo kept");
    expect(results[0].status).toBe("passed");
    await expect(runValidations([], CWD)).resolves.toEqual([]);
  });

  it("returns no results when given something that is not a list of commands", async () => {
    // The MCP handler forwards its input untyped, so a client sending a bare
    // string must not be iterated character by character into 8 shell commands.
    await expect(runValidations("npm test" as unknown as string[], CWD)).resolves.toEqual([]);
    await expect(runValidations(undefined as unknown as string[], CWD)).resolves.toEqual([]);
  });

  it("applies the caller's options to every command", async () => {
    const results = await runValidations(["sleep 5", "echo after-the-timeout"], CWD, {
      timeoutMs: 250,
    });

    expect(results).toHaveLength(2);
    expect(results[0].status).toBe("failed");
    expect(results[0].output).toMatch(/timed out/i);
    expect(results[1].status).toBe("passed");
    expect(results[1].output).toContain("after-the-timeout");
  });
});
