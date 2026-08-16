# Repository Inspector

This is a small TypeScript developer tool that inspects changes in a Git
repository, runs optional validation commands, and produces a Markdown or JSON
report. It is CLI-first: the command line is the full-capability interface. An
MCP server is also provided for AI clients, limited to inspection — see
[MCP](#mcp) for why.

## Your task

Investigate the repository and improve it as you judge best. The starter works
for a narrow happy path, but production use may expose correctness, safety,
reliability, contract, output, documentation, or testing weaknesses.

You are not expected to finish everything. We care about how you investigate,
prioritize, implement, verify, and explain a meaningful scope.

## Product decision

This tool may be used directly by developers and by AI coding agents. Decide
whether its production interface should be **CLI-first**, **MCP-first**, or
**hybrid**. Implement improvements consistent with your decision.

There is no preferred label. Explain:

- The primary user and execution environment you assumed.
- The trust boundary and allowed capabilities.
- Reliability, discoverability, latency/context, and output-size tradeoffs.
- How the interfaces you continue to advertise stay behaviorally consistent.
- What evidence would change your decision.

## Time and rules

- Maximum **90 focused minutes** within 48 hours of receiving the invitation.
- Use AI coding tools freely. Verify their work and document at least one
  suggestion you corrected or rejected.
- Work in your own repository created from this template.
- Commit as you work and complete `SUBMISSION.md` in your final commit.
- Completion is not required. Accurate scope and verification matter more than
  a large diff.

## Setup

```bash
npm install
npm run typecheck
npm test
```

Requires Node >= 20 and git >= 2.24 (for `--end-of-options`, which is how a
base ref is prevented from being parsed as a git option).

## CLI

```bash
npm run inspector -- review --repo ./path/to/repo
npm run inspector -- review --repo ./path/to/repo --validate "npm test"
npm run inspector -- review --repo ./path/to/repo --format json --output report.json
npm run inspector -- --help
```

| Option | Meaning |
| --- | --- |
| `--repo <path>` | Repository to review. Required. |
| `--base-ref <ref>` | Ref to diff against. Defaults to the repository's own default branch (`origin/HEAD`, then `main`, then `master`). |
| `--format <markdown\|json>` | Report format. Default `markdown`. |
| `--validate <command>` | Command to run inside the repository. Repeatable. |
| `--output <path>` | Where to write the report. |
| `-h`, `--help` | Show usage and exit. |

The report is written to `review-report.md` by default, or `review-report.json`
when `--format json` is used. Set `INSPECTOR_DEBUG=1` for stack traces on error.

A validation command that fails does not abort the review: its exit code and
output are captured and reported. Commands that hang or produce very large
output are reported as failures rather than crashing the run.

`--validate` runs commands through your shell, with your permissions. That is
deliberate — you already have a shell on this machine, so the tool grants no
capability you did not have. Shell features such as `npm test && npm run lint`
work as you would expect.

## MCP

Start the stdio server with:

```bash
npm run mcp-server
```

It exposes one tool, `review_repository`, taking `repo_path` (required) and
`base_ref` (optional), and returning the report as text.

**This interface is inspection only: it never executes commands.** The CLI
accepts arbitrary validation commands because a person typed them on their own
machine. An MCP caller is an autonomous agent that decides what to run from
text it reads — including the contents of the repository under review — so the
same capability would let repository content execute code on the host. There is
no flag or environment variable to enable it: offering execution here would be
either redundant (the client already has a shell tool, governed by its own
approval policy) or dangerous (its host withheld one deliberately).

Both interfaces call the same core and render the same report, so a given
repository and base ref produce identical findings through either one. The only
intentional difference is capability.

## Project layout

```text
src/core.ts         shared review orchestration
src/cli.ts          command-line adapter (full capability)
src/mcp-server.ts   MCP adapter (inspection only)
src/git.ts          Git inspection
src/validation.ts   validation execution
src/report.ts       Markdown and JSON report generation
src/types.ts        shared contracts
test/               tests
```

### Known limitations

- Only committed changes are reported. Untracked and working-tree files are out
  of scope: `git diff` cannot report them, and including them would change what
  "changed files" means. The `untracked` status in `ChangedFile` is therefore
  currently unreachable.
- Validation commands are not sandboxed. This is safe under the CLI trust model
  above, but it is why the MCP interface does not expose them.
- Renamed files are reported at their new path with `modified` status.

When finished, submit via **Security → Report a vulnerability** on this
repo — see `SECURITY.md` for exactly what to include. Do not reply by email;
that submission channel is not monitored.