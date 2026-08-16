# Submission

## What did you investigate first, and why?

I ran two commands to see where validation passes and where it fails:

```
npm run inspector -- review --repo . --validate "echo ok"   -> report written
npm run inspector -- review --repo . --validate "exit 3"    -> stack trace, no report
```

I wanted to know what actually breaks before deciding which file to open. From there I
followed the failure: run -> crash -> `validation.ts` -> `report.ts` -> `types.ts` ->
`mcp-server.ts`.

The crash came from `validation.ts`, where a failing command throws an error instead of
returning a failed result. When fixing that I checked how a failure would actually show
up in the report, and found the report never prints a status at all. That gave me
something to look for: things the code says it does but doesn't. `types.ts` had three,
a failed status nothing can produce, an untracked one `git diff` can't report, and a
json format that gets read from the command line and then ignored. The same thing was
true at the MCP boundary, where the schema says `repo_path` and the handler reads
`repoPath`, so every call reviews whatever directory the server started in and never
fails while doing it.

## What did you choose to implement or fix?

- Validation: a command that exits non-zero now comes back as a failed result with its
  exit code instead of throwing, so one failing check no longer kills the whole run.
  Commands that time out, produce too much output, or can't start are handled the same
  way.
- Report: prints pass/fail and the exit code, which it never did before, with a summary
  at the top. Command output goes inside a code block, and if the output itself
  contained backticks it used to close that block early and the rest of the report
  turned into live markdown. The block now opens with more backticks than appear
  anywhere in the output.
- Git: works out the base branch (`origin/HEAD`, then `main`, then `master`) instead of
  assuming `main`, so repos on `master` work. Reads git's output in null-separated mode
  rather than the default, so renamed files and names with spaces or accents come
  through correctly. Refs starting with `-` are rejected, because git treats those as
  options and one of them can make it write a file.
- CLI: no longer cuts `--repo` off at the first space, rejects flags it doesn't
  recognise instead of silently ignoring them, gives a usage message when a flag is
  missing its value, and adds `--help` and `--output`. `--format json` now actually
  produces JSON.
- MCP: fixed the parameter mismatch, and typed the input properly instead of `any`,
  which is what stopped the compiler catching it. Limited the tool to inspection.
- Build: `bin` pointed at `dist/cli.js`, but the build was writing `dist/src/cli.js`.
- Tests: 1 -> 61.

## What did you intentionally not do?

- Left `--validate` running through a shell, for the reason in the interface decision
  below. Splitting the command up myself would also break things like
  `npm test && npm run lint` for no real gain.
- Left the `@hono/node-server` override alone. It looks like someone pinned a
  dependency to the wrong version, but that usually means they were getting away from a
  security advisory, and removing it could bring the vulnerability back.
- No untracked or working-tree support. `git diff` can't report those files at all, and
  adding them would change what "changed files" means. That's a product decision, not a
  bug fix.
- No async git, linting or CI changes.

## Interface decision

- Decision: CLI-first, with the MCP server kept but inspection only.
- Primary user and execution environment: a developer or CI at a terminal, on repos they already control.
- Trust boundary and allowed capabilities: the person using the CLI already has a shell, so running their commands gives them nothing they didn't already have. An MCP caller is an agent that decides what to run based on text it reads, including the repo it is reviewing, so it gets inspection and never execution. There is no flag to turn that on: if the agent can already run commands another way, adding it here is pointless, and if it can't, I would be handing it something its host deliberately withheld.
- Reliability, discoverability, latency/context, and output tradeoffs: a failing check has to produce a report rather than a crash. On the CLI you find out what it does from `--help` and from it rejecting flags it doesn't know; over MCP the agent finds out from the schema, so the schema has to be right. Report size only matters over MCP, where it goes into a limited context window, so it's capped there. JSON exists because CI is one of the users I named.
- How supported interfaces remain consistent: both go through the same core and the same report code, so the same repo and base ref give the same findings either way. The only difference is what each one is allowed to do.
- Evidence that would change this decision: finding that the main caller is an agent running in a sandbox where commands can't do damage. Then MCP becomes co-primary and validation moves behind that sandbox instead of being withheld.

## How did you use an AI coding agent?

I used it to find and draft, and kept scope and verification for myself. Nothing counted
until it was reproduced, so each one got a failing case built for it first. It drafted
the fixes and tests; I reviewed each diff and ran the tests and typecheck myself. On the
interface decision I made it argue for MCP-first before I took CLI-first, so it wasn't
just the first answer it gave me.

## Where did you check, correct, or reject an AI suggestion? (required)

Asked whether the MCP interface could be made safe and got two options: only allow a
fixed list of commands, or build a sandbox. Both are bad, and the framing was quietly
pushing me toward dropping MCP altogether. I rejected the framing instead of picking one
and asked what else there was, which produced inspection-only.

It also recommended dropping MCP entirely for a smaller diff. I didn't take that: it
leaves the worst bug in the repo unfixed while calling it good scope judgment.

## Commands used to verify the result, with outcomes

```
npm run typecheck   clean
npm test            61 passed (was 1)
npm run build       emits dist/cli.js, which is what bin points at
```

Ran it end to end on a fixture repo on `master` with a renamed file and a path
containing a space: `--validate "echo something-broke; exit 3"` wrote the report, showed
FAILED with exit code 3, and kept both paths intact. Before the fix it printed a stack
trace and wrote nothing.

For MCP I talked to the server directly over stdio rather than reading the code.
`tools/list` shows it takes `repo_path` and `base_ref` and no commands, and `tools/call`
reports on the repo you asked for instead of "undefined".

## A blocker you hit and how you approached it

Split the work across agents, one per file, since the files didn't overlap. They
deadlocked anyway. The TDD hook keeps its state in a single file with no locking, so
each test run overwrote the last one and agents kept getting blocked by results that
belonged to a different file. The real problem underneath was that the hook reads test
results from a file and the thing that writes that file was never installed here, so it
was blocking edits based on no data at all.

I fixed the scheduling rather than the hook, since the hook was doing its job. It
blocked me twice for writing code before writing a test, and it was right both times.
The files were independent but the tooling wasn't.

I also thought the git parsing was broken because `git diff main...HEAD` came back
empty. HEAD is main on this repo, so it genuinely was. That's what made me add the
empty-state text to the report.

## Known limitations and the next three things you would do

Only committed changes are reported, so the `untracked` status can never happen.
Validation isn't sandboxed. Renamed files are reported at their new path as `modified`.

1. Sandbox validation properly. It's the only one of these that reopens the interface
   decision rather than just adding a feature.
2. Decide the untracked question. "Changed files" currently means what's been committed;
   including untracked files would make it mean your working folder instead. A flag
   should pick one so it isn't ambiguous.
3. A test that starts the MCP server and talks to it directly, so its input contract is
   checked end to end instead of through the shared core.

## Approximate focused-work time

- Start: August 15 9:00pm
- Finish: August 15 10:30pm
