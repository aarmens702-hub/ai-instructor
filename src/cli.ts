#!/usr/bin/env node
import { realpathSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { reviewRepository } from "./core.js";

const FORMATS = ["markdown", "json"] as const;
export type Format = (typeof FORMATS)[number];

export type Args = {
  command: string;
  help: boolean;
  repositoryPath?: string;
  baseRef?: string;
  format?: Format;
  outputPath?: string;
  validations: string[];
};

/** Thrown for anything the user can fix by retyping the command line. */
export class CliUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CliUsageError";
  }
}

/** A token like `-h` or `--repo`; a lone `-` is a value by convention. */
function isFlagLike(token: string): boolean {
  return token.startsWith("-") && token.length > 1;
}

const VALUE_HINTS: Record<string, string> = {
  "--repo": "<path>",
  "--base-ref": "<ref>",
  "--format": "<markdown|json>",
  "--validate": "<command>",
  "--output": "<path>",
};

const KNOWN_FLAGS = [...Object.keys(VALUE_HINTS), "--help"];

/**
 * Where the report lands when `--output` is not given. `review-report.md` is
 * the historical default and stays that way; only JSON gets its own extension.
 */
export function defaultOutputPath(format: Format | undefined): string {
  return format === "json" ? "review-report.json" : "review-report.md";
}

function parseFormat(value: string): Format {
  const format = FORMATS.find((candidate) => candidate === value);
  if (!format) {
    throw new CliUsageError(
      `Invalid value "${value}" for --format. Expected one of: ${FORMATS.join(", ")}`,
    );
  }
  return format;
}

/** Catches the common `--base_ref` / `--BASE-REF` style typos. */
function suggestionFor(token: string): string {
  const normalized = token.replace(/_/g, "-").toLowerCase();
  const match = KNOWN_FLAGS.find((flag) => flag === normalized);
  return match ? ` Did you mean "${match}"?` : "";
}

function missingValue(flag: string): CliUsageError {
  return new CliUsageError(`Missing value for ${flag}. Expected: ${flag} ${VALUE_HINTS[flag]}`);
}

export function parseArgs(argv: string[]): Args {
  const args: Args = { command: "", help: false, validations: [] };
  let commandSeen = false;

  for (let index = 0; index < argv.length; index++) {
    const token = argv[index];

    /** Consumes the next token as `token`'s value, or fails loudly. */
    const takeValue = (): string => {
      const value = argv[index + 1];
      if (value === undefined || isFlagLike(value)) throw missingValue(token);
      index++;
      return value;
    };

    if (token === "--help" || token === "-h") {
      args.help = true;
    } else if (token === "--repo") {
      args.repositoryPath = takeValue();
    } else if (token === "--base-ref") {
      args.baseRef = takeValue();
    } else if (token === "--format") {
      args.format = parseFormat(takeValue());
    } else if (token === "--validate") {
      args.validations.push(takeValue());
    } else if (token === "--output") {
      args.outputPath = takeValue();
    } else if (isFlagLike(token)) {
      throw new CliUsageError(`Unknown option "${token}".${suggestionFor(token)}`);
    } else if (!commandSeen) {
      args.command = token;
      commandSeen = true;
    } else {
      throw new CliUsageError(`Unexpected argument "${token}".`);
    }
  }
  return args;
}

export const USAGE = `inspector - review a Git repository and write a report.

Usage:
  inspector review --repo <path> [options]
  inspector --help

Options:
  --repo <path>             Repository to review. Required.
  --base-ref <ref>          Git ref to compare against.
  --format <markdown|json>  Report format (default: markdown).
  --validate <command>      Command to run inside the repository, using your
                            shell and your permissions. Repeatable.
  --output <path>           Where to write the report. Default:
                            ${defaultOutputPath("markdown")} (${defaultOutputPath("json")} with --format json).
  -h, --help                Show this help and exit.

Examples:
  inspector review --repo ./my-app
  inspector review --repo "./my app" --base-ref origin/main --validate "npm test"

Set INSPECTOR_DEBUG=1 to include stack traces in error output.`;

/** Prints a usage error the way a CLI should: what went wrong, then how to fix it. */
function fail(message: string): number {
  console.error(`Error: ${message}\n`);
  console.error(USAGE);
  return 1;
}

/** Returns the process exit code rather than setting it, so it stays testable. */
export async function main(argv: string[] = process.argv.slice(2)): Promise<number> {
  let args: Args;
  try {
    args = parseArgs(argv);
  } catch (error) {
    if (error instanceof CliUsageError) return fail(error.message);
    throw error;
  }

  if (args.help) {
    console.log(USAGE);
    return 0;
  }
  if (args.command === "") return fail("No command given.");
  if (args.command !== "review") return fail(`Unknown command "${args.command}".`);
  if (!args.repositoryPath) return fail("Missing required option --repo <path>.");

  const outputPath = args.outputPath ?? defaultOutputPath(args.format);
  const report = await reviewRepository({
    repositoryPath: args.repositoryPath,
    baseRef: args.baseRef,
    validationCommands: args.validations,
    format: args.format,
  });
  writeFileSync(outputPath, report, "utf8");
  console.log(`Review report written to ${outputPath}`);
  return 0;
}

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
  main()
    .then((exitCode) => {
      process.exitCode = exitCode;
    })
    .catch((error: unknown) => {
      console.error(`Error: ${error instanceof Error ? error.message : String(error)}`);
      if (process.env.INSPECTOR_DEBUG === "1") {
        if (error instanceof Error && error.stack) console.error(error.stack);
      } else {
        console.error("Re-run with INSPECTOR_DEBUG=1 for the full stack trace.");
      }
      process.exitCode = 1;
    });
}