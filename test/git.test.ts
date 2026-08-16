import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { changedFiles } from "../src/git.js";
import type { ChangedFile } from "../src/types.js";

const createdDirs: string[] = [];

function makeTempDir(): string {
  // realpath: on macOS os.tmpdir() is a symlink (/var -> /private/var) and git
  // reports the resolved path, which would break filesystem comparisons.
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "git-test-"));
  createdDirs.push(dir);
  return dir;
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

/** Local identity + no signing, so commits work on a bare CI machine. */
function configureIdentity(repo: string): void {
  git(repo, "config", "user.email", "test@example.com");
  git(repo, "config", "user.name", "Test User");
  git(repo, "config", "commit.gpgsign", "false");
}

/** Creates an empty repository whose default branch is `defaultBranch`. */
function initRepo(defaultBranch: string): string {
  const dir = makeTempDir();
  git(dir, "init", "-q", "-b", defaultBranch);
  configureIdentity(dir);
  return dir;
}

function write(repo: string, relativePath: string, contents: string): void {
  const target = path.join(repo, relativePath);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, contents);
}

function commitAll(repo: string, message: string): void {
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", message);
}

afterAll(() => {
  for (const dir of createdDirs) fs.rmSync(dir, { recursive: true, force: true });
});

describe("changedFiles", () => {
  it("does not throw when the default branch is master rather than main", () => {
    const repo = initRepo("master");
    write(repo, "seed.txt", "seed\n");
    commitAll(repo, "base");
    git(repo, "checkout", "-q", "-b", "feature");
    write(repo, "added.txt", "new file\n");
    commitAll(repo, "feature work");

    expect(changedFiles(repo)).toEqual([{ path: "added.txt", status: "added" }]);
  });

  it("uses the remote default branch when it is neither main nor master", () => {
    const origin = initRepo("trunk");
    write(origin, "seed.txt", "seed\n");
    commitAll(origin, "seed");

    const clone = path.join(makeTempDir(), "clone");
    execFileSync("git", ["clone", "-q", origin, clone], { stdio: ["ignore", "pipe", "pipe"] });
    configureIdentity(clone);
    git(clone, "checkout", "-q", "-b", "feature");
    write(clone, "from-feature.txt", "hi\n");
    commitAll(clone, "feature work");

    expect(changedFiles(clone)).toEqual([{ path: "from-feature.txt", status: "added" }]);
  });

  it("throws a readable error naming every candidate when no base ref resolves", () => {
    const repo = initRepo("wibble");
    write(repo, "seed.txt", "seed\n");
    commitAll(repo, "seed");

    expect(() => changedFiles(repo)).toThrowError(/origin\/HEAD[\s\S]*main[\s\S]*master/);
  });

  it("throws a readable error, not a raw git dump, for a base ref that does not exist", () => {
    const repo = initRepo("main");
    write(repo, "seed.txt", "seed\n");
    commitAll(repo, "seed");

    expect(() => changedFiles(repo, "no-such-branch")).toThrowError(
      /base ref "no-such-branch" does not exist/i,
    );
  });

  it("rejects an option-shaped base ref instead of letting git write a file", () => {
    const repo = initRepo("main");
    write(repo, "seed.txt", "seed\n");
    commitAll(repo, "seed");
    git(repo, "checkout", "-q", "-b", "feature");
    write(repo, "later.txt", "later\n");
    commitAll(repo, "more");

    const target = path.join(makeTempDir(), "should-not-exist");

    expect(() => changedFiles(repo, `--output=${target}`)).toThrowError(/may not begin with "-"/);

    // git would write `<target>...HEAD`: the whole argv token becomes the value
    // of --output once "...HEAD" is appended to it.
    expect(fs.existsSync(target)).toBe(false);
    expect(fs.existsSync(`${target}...HEAD`)).toBe(false);
  });

  describe("parsing a feature branch with a mix of changes", () => {
    let files: ChangedFile[];

    beforeAll(() => {
      const repo = initRepo("master");
      // Pin rename detection: a global diff.renames=false would hide R records.
      git(repo, "config", "diff.renames", "true");
      write(repo, "untouched.txt", "same\n");
      write(repo, "modify me.txt", "before\n");
      write(repo, "delete-me.txt", "doomed\n");
      write(repo, "old-name.txt", "l1\nl2\nl3\nl4\n");
      commitAll(repo, "base");

      git(repo, "checkout", "-q", "-b", "feature");
      write(repo, "added.txt", "new\n");
      write(repo, "café.txt", "unicode\n");
      write(repo, "modify me.txt", "after\n");
      fs.rmSync(path.join(repo, "delete-me.txt"));
      git(repo, "mv", "old-name.txt", "new-name.txt");
      commitAll(repo, "feature work");

      files = changedFiles(repo);
    });

    it("reports added, modified and deleted files with the right status", () => {
      const statuses = Object.fromEntries(files.map((file) => [file.path, file.status]));
      expect(statuses["added.txt"]).toBe("added");
      expect(statuses["modify me.txt"]).toBe("modified");
      expect(statuses["delete-me.txt"]).toBe("deleted");
      expect(statuses["untouched.txt"]).toBeUndefined();
    });

    it("keeps a path containing a space intact", () => {
      expect(files.map((file) => file.path)).toContain("modify me.txt");
    });

    it("reports a non-ASCII filename by its real name, not C-quoted octal", () => {
      const paths = files.map((file) => file.path.normalize("NFC"));
      expect(paths).toContain("café.txt");
      expect(paths).not.toContain('"caf\\303\\251.txt"');
    });

    it("reports a renamed file under its new path only", () => {
      const paths = files.map((file) => file.path);
      expect(paths).toContain("new-name.txt");
      expect(paths).not.toContain("old-name.txt");
      expect(paths).not.toContain("old-name.txt\tnew-name.txt");
      expect(files.find((file) => file.path === "new-name.txt")?.status).toBe("modified");
    });

    it("reports exactly the changed paths and nothing malformed", () => {
      const normalised = files
        .map((file) => ({ path: file.path.normalize("NFC"), status: file.status }))
        .sort((a, b) => a.path.localeCompare(b.path));

      expect(normalised).toEqual([
        { path: "added.txt", status: "added" },
        { path: "café.txt", status: "added" },
        { path: "delete-me.txt", status: "deleted" },
        { path: "modify me.txt", status: "modified" },
        { path: "new-name.txt", status: "modified" },
      ]);
    });
  });
});
