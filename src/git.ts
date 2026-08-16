import { execFileSync } from "node:child_process";
import type { ChangedFile } from "./types.js";

/**
 * Local base refs tried, in order, when the caller names none and the remote's
 * default branch (`origin/HEAD`) could not be resolved.
 */
const FALLBACK_BASE_REFS = ["main", "master"] as const;

function git(repositoryPath: string, args: string[]): string {
  return execFileSync("git", args, {
    cwd: repositoryPath,
    encoding: "utf8",
  }).trim();
}

function refExists(repositoryPath: string, ref: string): boolean {
  try {
    execFileSync("git", ["rev-parse", "--verify", "--quiet", ref], {
      cwd: repositoryPath,
      encoding: "utf8",
      // Keep stderr on a pipe: an expected miss must not leak onto the parent
      // process' stderr.
      stdio: ["ignore", "pipe", "pipe"],
    });
    return true;
  } catch {
    return false;
  }
}

/** Finds a usable base ref when the caller did not name one. */
function detectBaseRef(repositoryPath: string): string {
  // The remote's default branch, e.g. "origin/trunk". Repositories with no
  // "origin" remote (or an unresolved origin/HEAD symref) fall through here
  // rather than failing.
  let originHead: string | undefined;
  try {
    originHead = execFileSync(
      "git",
      ["rev-parse", "--verify", "--quiet", "--abbrev-ref", "origin/HEAD"],
      { cwd: repositoryPath, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    ).trim();
  } catch {
    originHead = undefined;
  }
  if (originHead && refExists(repositoryPath, originHead)) return originHead;

  for (const candidate of FALLBACK_BASE_REFS) {
    if (refExists(repositoryPath, candidate)) return candidate;
  }
  throw new Error(
    `Unable to determine a base ref for repository ${JSON.stringify(repositoryPath)}. ` +
      `Tried: ${["origin/HEAD", ...FALLBACK_BASE_REFS].join(", ")}. ` +
      "Pass an explicit base ref instead.",
  );
}

/**
 * Rejects refs git would parse as options. `--output=/tmp/pwned` interpolated
 * into `<base>...HEAD` becomes the argv token `--output=/tmp/pwned...HEAD`,
 * which git reads as an option and uses to WRITE A FILE. Git itself forbids
 * ref names starting with "-", so nothing legitimate is turned away.
 */
function assertRefIsNotAnOption(ref: string): void {
  if (ref.startsWith("-")) {
    throw new Error(
      `Refusing base ref ${JSON.stringify(ref)}: refs may not begin with "-", ` +
        "because git would parse it as a command-line option.",
    );
  }
}

function resolveBaseRef(repositoryPath: string, baseRef?: string): string {
  if (baseRef === undefined) return detectBaseRef(repositoryPath);
  assertRefIsNotAnOption(baseRef);
  if (!refExists(repositoryPath, baseRef)) {
    throw new Error(
      `Base ref ${JSON.stringify(baseRef)} does not exist in repository ` +
        `${JSON.stringify(repositoryPath)}.`,
    );
  }
  return baseRef;
}

/**
 * Lists the files that differ between `baseRef` — or the repository's detected
 * default branch — and HEAD, comparing from their merge base.
 */
export function changedFiles(repositoryPath: string, baseRef?: string): ChangedFile[] {
  const base = resolveBaseRef(repositoryPath, baseRef);
  const output = git(repositoryPath, [
    "diff",
    "--name-status",
    // -z emits every field NUL-terminated and verbatim: no C-quoting of
    // non-ASCII bytes ("caf\303\251.txt"), and no ambiguity from tabs.
    "-z",
    // Everything after this is an operand, never an option — so a base ref can
    // never be read as one. "--" then separates revisions from pathspecs.
    "--end-of-options",
    `${base}...HEAD`,
    "--",
  ]);

  const records = output.split("\0");
  const files: ChangedFile[] = [];
  let index = 0;
  while (index < records.length) {
    const code = records[index];
    index += 1;
    // git terminates rather than separates records, so the split leaves a
    // trailing empty string; empty output leaves nothing but that.
    if (!code) continue;

    if (code.startsWith("R") || code.startsWith("C")) {
      // Renames and copies span THREE records: "<code><score>", source,
      // destination. Report the destination — the source no longer exists
      // there — and consume both paths so the next status is read correctly.
      const destination = records[index + 1];
      index += 2;
      if (destination) files.push({ path: destination, status: "modified" });
      continue;
    }

    const path = records[index];
    index += 1;
    if (!path) continue;
    // M (modified), T (type change), U (unmerged), B (broken pairing) and
    // X (unknown) all describe a path present on both sides in some form, so
    // they collapse to "modified". "untracked" is never produced here: git
    // diff cannot report untracked files.
    const letter = code.charAt(0);
    const status = letter === "A" ? "added" : letter === "D" ? "deleted" : "modified";
    files.push({ path, status });
  }
  return files;
}