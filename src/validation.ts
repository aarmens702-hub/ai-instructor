import { exec } from "node:child_process";
import type { ExecException } from "node:child_process";
import type { ValidationResult } from "./types.js";

/**
 * Runs the validation commands a reviewer asked for, turning every outcome —
 * success, non-zero exit, timeout, output overflow, or a command that never
 * started — into a `ValidationResult`. Nothing here rejects: a failing
 * validation command is ordinary input for a review tool, not an exceptional
 * condition, and a rejection would abort the review and lose the report.
 *
 * DELIBERATE DESIGN DECISION — shell execution via `exec` is a feature.
 * These commands come from the developer running the tool, on their own
 * machine, from a shell they already control. Shell syntax is part of the
 * contract: `npm test && npm run lint`, `pytest -k "not slow"`, pipes and
 * redirection all have to keep working. Swapping `exec` for `execFile` plus a
 * hand-rolled tokenizer would break quoted arguments and shell operators while
 * adding no real security, since the caller can already run anything they like.
 * If commands ever start arriving from a less-trusted source, the fix belongs at
 * that boundary — an allowlist there — not in a tokenizer here.
 */

/** Wall-clock budget for a single validation command. */
export const DEFAULT_TIMEOUT_MS = 120_000;

/** How long a command may take to die from SIGTERM before it is force-killed. */
export const DEFAULT_KILL_GRACE_MS = 2_000;

/** Capture limit for stdout + stderr, per command (10 MiB). */
export const DEFAULT_MAX_BUFFER_BYTES = 10 * 1024 * 1024;

/** Node's error code when captured output exceeds `maxBuffer`. */
const MAXBUFFER_ERROR_CODE = "ERR_CHILD_PROCESS_STDIO_MAXBUFFER";

/** Marks the lines this module adds to a command's own output. */
const NOTE_PREFIX = "[validation]";

export type ValidationOptions = {
  /** Milliseconds before a command is terminated. Defaults to 120000. */
  timeoutMs?: number;
  /** Milliseconds between SIGTERM and SIGKILL for a command that ignores it. */
  killGraceMs?: number;
  /** Maximum bytes of output captured per command. Defaults to 10 MiB. */
  maxBuffer?: number;
};

/**
 * Runs one validation command.
 *
 * Resolves with a `ValidationResult`, or with `null` when there is nothing to
 * run: an empty, whitespace-only, or non-string command. A trailing
 * `--validate` flag with no value arrives here as `undefined`, and handing that
 * to the shell would manufacture a bogus failure instead of being ignored.
 */
export function runValidation(
  command: string,
  cwd: string,
  options: ValidationOptions = {},
): Promise<ValidationResult | null> {
  if (typeof command !== "string" || command.trim().length === 0) {
    return Promise.resolve(null);
  }

  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const killGraceMs = options.killGraceMs ?? DEFAULT_KILL_GRACE_MS;
  const maxBuffer = options.maxBuffer ?? DEFAULT_MAX_BUFFER_BYTES;

  return new Promise((resolve) => {
    let escalation: NodeJS.Timeout | undefined;
    let seenStdout = "";
    let seenStderr = "";

    const child = exec(
      command,
      { cwd, timeout: timeoutMs, maxBuffer },
      (error, stdout, stderr) => {
        clearTimeout(escalation);
        // On failure Node passes the captured output through these callback
        // arguments rather than through the error object.
        const output = combineOutput(stdout, stderr);
        resolve(
          error
            ? describeFailure(command, output, error, timeoutMs, maxBuffer)
            : { command, status: "passed", output, exitCode: 0 },
        );
      },
    );

    // `exec` hands over its buffers only once the child's streams close, which a
    // killed command's surviving children can delay well past the timeout — so
    // mirror the output as it arrives to have something to report.
    child.stdout?.on("data", (chunk: string) => {
      seenStdout += chunk;
    });
    child.stderr?.on("data", (chunk: string) => {
      seenStderr += chunk;
    });

    // Force-kill and report, rather than waiting forever for a callback that a
    // command surviving SIGTERM will never trigger.
    escalation = setTimeout(() => {
      child.kill("SIGKILL");
      resolve({
        command,
        status: "failed",
        output: withNote(
          combineOutput(seenStdout, seenStderr),
          `Command timed out after ${timeoutMs} ms and was killed; ` +
            `the output above may be incomplete.`,
        ),
      });
    }, timeoutMs + killGraceMs);
  });
}

/**
 * Runs validation commands in order, returning one result per runnable command.
 * Never rejects: a failing command yields a `failed` result and the remaining
 * commands still run. Blank and non-string entries are skipped and produce no
 * result.
 */
export async function runValidations(
  commands: string[],
  cwd: string,
  options: ValidationOptions = {},
): Promise<ValidationResult[]> {
  // The MCP adapter forwards its input untyped: a bare string would otherwise
  // be iterated one character at a time into a shell.
  if (!Array.isArray(commands)) return [];

  const results: ValidationResult[] = [];
  for (const command of commands) {
    const result = await runValidation(command, cwd, options);
    if (result !== null) results.push(result);
  }
  return results;
}

/** Explains a failure in the command's own output, since that is what a reader sees. */
function describeFailure(
  command: string,
  output: string,
  error: ExecException,
  timeoutMs: number,
  maxBuffer: number,
): ValidationResult {
  const result: ValidationResult = {
    command,
    status: "failed",
    output: annotateFailure(output, error, timeoutMs, maxBuffer),
  };

  // Absent rather than invented: a killed command never chose an exit code.
  if (typeof error.code === "number") result.exitCode = error.code;
  return result;
}

function annotateFailure(
  output: string,
  error: ExecException,
  timeoutMs: number,
  maxBuffer: number,
): string {
  // `code` is typed as a number, but Node also puts string codes here
  // (`ERR_CHILD_PROCESS_STDIO_MAXBUFFER`, `ENOENT`, ...) and `null` for signals.
  if (String(error.code) === MAXBUFFER_ERROR_CODE) {
    return withNote(
      output,
      `Command produced more than ${maxBuffer} bytes of output and was ` +
        `terminated; the output above is truncated.`,
    );
  }

  if (error.killed) {
    return withNote(
      output,
      `Command timed out after ${timeoutMs} ms and was terminated; ` +
        `the output above may be incomplete.`,
    );
  }

  if (typeof error.code !== "number") {
    // The command never started (bad cwd, unusable shell) or died from a signal.
    // Node's message is the only diagnostic there is, so dropping it leaves a
    // failure with nothing to read.
    return withNote(output, error.message);
  }

  return output;
}

/**
 * Joins stdout and stderr into one blob, stdout first. Both matter: stderr
 * usually carries the actual diagnostic — stack traces, compiler errors — even
 * when stdout is non-empty, so neither may be dropped.
 */
function combineOutput(stdout: string, stderr: string): string {
  return [stdout, stderr]
    .map((part) => part.replace(/[\r\n]+$/, ""))
    .filter((part) => part.length > 0)
    .join("\n");
}

/** Appends this module's own explanation below whatever the command printed. */
function withNote(output: string, message: string): string {
  return [output, `${NOTE_PREFIX} ${message}`].filter((part) => part.length > 0).join("\n\n");
}
