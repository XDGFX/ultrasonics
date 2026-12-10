# Build process — cells and waves

**Read this when** you are about to build a unit of code, or dispatch a wave of them. Not needed for
planning, decision or documentation sessions — `AGENTS.md` covers those on its own.

A wayfinder map covers what is still **undecided**; this covers how decided work gets **built**.

## The cell — the atom of work

One deliverable, run through one pipeline. Learn it once and a wave of ten is the cell ten times.

```
(ambiguous?) → /research ──▶ /grill-with-docs ──▶ /to-spec (spec issue) ──▶ /to-tickets
            ──▶ per ticket: /implement (drives /tdd) ──▶ /verify
            ──▶ /code-review ──▶ /improve-codebase-architecture (anti-slop gate)
            ──▶ land on revival (PR only if parallel — AGENTS.md § Branching) ──▶ close the ticket
```

- **/research** only when the spec would otherwise rest on a guess; skip when the contract is
  already unambiguous.
- **/grill-with-docs** is mandatory for any cell touching a checkpoint gate (`AGENTS.md`). Skip it
  only when a spec issue already covers the cell — never because the cell "seems simple".
- **/implement** builds one ticket, `/clear`ing context between tickets; **/implement-spec** runs a
  whole spec's tickets in parallel on one integration branch. Both drive **/tdd**.
- **/verify** means the cell was seen *running*, not merely green in tests.

A cell is **done** when the full package suite is green, both anti-slop gates passed, `/verify`
observed the behaviour, and its spec's acceptance criteria are ticked.

**Sizing.** Split a cell when it would resolve two independent decisions — not merely when it looks
long. Context is rarely the binding constraint; *reviewability* is. Equally, don't split work sharing
one contract across three cells just to look parallel: the coordination costs more than the
concurrency wins.

In practice the bar is `/code-review`: each reviewer covers the whole diff in under 400 words, and
the Spec reviewer checks it against the ticket its commits reference. So a ticket is one coherent
slice that a review that size can cover, and its body names the parts of its spec it owns, so the
parts left to other tickets don't read as missing. A spec typically needs one to three tickets.

## The wave — how a phase becomes parallel work

A batch of cells dispatched together. Slice the phase into independently reviewable cells, draw
dependency edges only where correctness demands them, then size to the **rate-limit budget, not the
dependency graph** — a phase can be embarrassingly parallel and still run only **N concurrent
cells**.

**N = 3** currently. Cal's to tune: raise it once a full wave runs without hitting limits, lower it
the first time one stalls. Dispatch is human-gated — Cal opens each wave deliberately, which is a
rate-limit decision as much as a control one, since automated fan-out would cheerfully blow the
ceiling. Each cell runs as a background job.

## Skill → gate

Quality is a step that must pass, not a hope.

| Gate | Skill | Fails the cell if… |
|---|---|---|
| Ambiguity resolved | `/research` | the spec would otherwise rest on a guess |
| Contract frozen | `/grill-with-docs` | a checkpoint-gate spec still has open questions |
| Correctness | `/tdd` | behaviour isn't pinned by tests written first |
| It actually runs | `/verify` | the change was never exercised end-to-end |
| No bugs | `/code-review` | review surfaces an unaddressed correctness issue |
| No slop | `/improve-codebase-architecture` | it passes tests but degrades the architecture |

## Scaffold conventions — operational detail

The decisions are ADR-0014; this is how they run. The one-liners every session needs are in
`AGENTS.md` § Conventions — what follows is only read when you are building or wiring CI.

### Scripts

| Script | What it runs | Where |
|---|---|---|
| `bun run check` | `biome check --write` + `tsc --noEmit` (+ `vue-tsc` once `packages/web` exists) | Local only; mutating |
| `bun run check:ci` | `lint:check` · `format:check` · `type-check` · `cycle-check` · `native-check` | CI; read-only, fails rather than repairs |
| `bun run native-check` | Fails if any plugin's installed runtime dependencies ship a native add-on or Wasm (ADR-0031, mitigation 4) | Both |
| `bun run test` | `bun test` for the package you touched | Both |
| `bun run compile -- --target <bun target> [--version <v>]` | Builds the UI, then the server as one file in `dist/desktop/` (ADR-0044); `scripts/desktop-smoke.ts <file> <version>` checks it | Both; `desktop.yml` compiles every target |
| `bun run app-bundle -- --binary <darwin binary> --version <v>` | Wraps a macOS binary as `ultrasonics.app`, signed ad hoc, and zips it (ADR-0045) | macOS only |

CI triggers on PRs **and** direct pushes to `revival`, since sequential work commits straight to the
branch (`AGENTS.md` § Branching), and to `master`, which is the trunk once `revival` is merged.

### The image workflow

`.github/workflows/image.yml` builds the image for amd64 and arm64 on the same triggers and runs
`scripts/image-smoke.ts` against each. Only a published GitHub release pushes to ghcr.io, under the
tags `scripts/image-tags.ts` allows for it (ADR-0033); publishing a release is Cal's.
`lint/workflows.test.ts` fails a workflow whose job logs in to a registry or pushes to one on any
other event, as far as it can tell from the job's text, and one that runs an action from a tag
instead of a commit: pin a new action to its full commit SHA, with the version in a comment.

### The desktop workflow

`.github/workflows/desktop.yml` builds the five desktop programs (ADR-0045 §1), and a disk image beside each Mac zip, on the same triggers
and a published release, each where it has to be built, and smoke-tests each with
`scripts/desktop-smoke.ts` on its own OS and architecture:

| File | Built on | Smoke-tested on |
| --- | --- | --- |
| `ultrasonics-windows-x64.exe` | `windows-latest`, where `--windows-icon` applies | `windows-latest` |
| `ultrasonics-mac-arm64.zip` and `.dmg` | `macos-latest` | `macos-latest` |
| `ultrasonics-mac-x64.zip` and `.dmg` | `macos-latest` | `macos-15-intel` |
| `ultrasonics-linux-x64` | `ubuntu-24.04` | `ubuntu-24.04` |
| `ultrasonics-linux-arm64` | `ubuntu-24.04`, cross-compiled | `ubuntu-24.04-arm` |

Each smoke job refuses to run under emulation, Rosetta included. When GitHub retires its last Intel
macOS runner, the x64 app can only be smoke-tested under Rosetta, which tests the translation as
much as the app: say so where the runner changes.

`scripts/desktop-version.ts` decides the stamp. A published release whose tag
`scripts/image-tags.ts` accepts as 2.x stamps its version into every file; any other event builds
them unstamped, reporting `0.0.0-dev`; a release before 2.x fails the run, naming the rule, and
attaches nothing. The smoke test checks `/api/instance` reports the stamp.

On every run, once every smoke test passes, `checksums` writes `SHA256SUMS`. On a release alone,
`attach` checks the files against it and attaches all six with `gh release upload`. It is the only
job with `contents: write`, and checks out no code. `lint/workflows.test.ts` fails any other job
that writes contents or changes a release. Publishing the release stays Cal's.

### The two import-cycle gates

They have different scopes and neither replaces the other:

- **Inside a package** — Biome's `noImportCycles`, configured `ignoreTypes: true` because type-only
  imports vanish at runtime and cannot cycle.
- **Across packages** — a script walking the workspace dependency graph in each `package.json`.
  Biome's rule is documented as project-scoped and computationally expensive, so it is not trusted to
  catch `@ultrasonics/core` ↔ `@ultrasonics/server`. Package-level cycles are the ones that hurt
  most, and this check is instant.

**There is no rebaseline file.** Biome has no baseline mechanism, so a cycle that must stand is
suppressed at the site:

```ts
// biome-ignore lint/suspicious/noImportCycles: <why this cycle is unavoidable>
```

Biome flags every import that forms the cycle, so each of them needs its own suppression.

The justification sits at the cycle and shows up in the diff, which is the point — an earlier draft
of the roadmap specified a `cycle-check:update` rebaseline hatch, and ADR-0014 retired it in favour
of this.

### Agent permission allowlist

`.claude/settings.json` exists to stop agent waves becoming prompt-storms. The **deny** list is the
half that earns its keep.

- **Allow** — `bun test`, `bun run test`, `bun run build`, `bun run check`, `bun run check:ci`, the
  `:check` variants, `bun run cycle-check`, `bun run native-check`, `bun install`;
  `git status`/`diff`/`log`/`add`/`commit`/`branch`/`checkout`/`worktree`; `gh issue view`,
  `gh issue list`, `gh pr view`, `gh pr list`.
- **Deny** — `gh pr comment`, `git push --force`, and any push to `master`. Option-prefixed
  pushes are caught only as `git -C * push`, because a bare `git * push` also matched commit
  messages containing "push". `pkill` and `killall` are denied too (Cal, 2026-11-16): killing by
  name hits other agents' servers, so stop only a process you started, by its PID.

`gh pr merge` is no longer denied. An agent merges its own PR into `revival` once `/implement`'s
steps and `/code-review` pass and CI is green; Cal does not review code (Cal, 2026-11-16). Merging
into `master` stays forbidden by `AGENTS.md`.

`gh issue` writes are neither allowed nor denied, a change to ADR-0014 §9. Agents claim and
close their own tickets, so the old denials had to go. Outside bypass mode each write still asks
first, because a permission rule cannot tell a ticket from a v1 user's thread. The rule for the
latter is in `docs/agents/issue-tracker.md`.

## Giving a new plugin its page

Every plugin in `officialPlugins` has a page on the docs site, and `bun run test` fails for one
without it, naming the plugin and what to add. A plugin's build ticket writes it:

1. Write `README.md` in the plugin's package, for a user: one `#` title, the plugin's name as a
   person would write it; a `## Input`, `## Modifier` or `## Output` section for each component it
   has; `## Connecting` when it declares `auth` with a flow other than `none`; and optionally
   `## Limits` and, for a plugin v1 had, `## Coming from v1`. Link to other pages by site path
   (`/plugins/#name-filter`, `/reverse-proxy`). Name no spec, issue or internal identifier: a fact
   only a maintainer needs goes in a comment at its edit site.
2. Run `bun run --cwd packages/docs-site build`. Its `generate` step writes the page, with the
   description, the facts, the label from `docs/reference/live-checks.md` and the settings
   reference taken from the plugin itself, then the index row and the sidebar entry.

## Upgrading Bun

Plugins run in Bun `Worker`s (ADR-0031), and Bun still calls worker termination experimental. So
before any change to the `packageManager` pin in `package.json`, re-run the pre-flight soak on the
new version. CI reads the pin. `ARG BUN_VERSION` in `packages/server/Dockerfile`, which tags both of
its `oven/bun` stages, is changed with it: `scripts/image-smoke.ts` fails an image whose Bun is not
the pin's.

1. Check out `research/worker-executor-preflight` in a worktree, and set its `packageManager` pin
   to the new version.
2. With the new Bun installed on the host, run from that worktree's root
   `packages/core/experiment/worker-preflight/in-docker.sh soak-fetch.ts 5000 1`, then
   `… soak-fetch.ts 2000 16`, then `… memory.ts per-run 5000`. The script runs each in
   `oven/bun:<host version>`, so the host's Bun is the version under test.
3. The upgrade passes only if no run crashes, no server socket or host descriptor survives the
   soak, and the memory series grows no more than 1 MB per 100 runs over its second half.
4. The desktop app's Windows tray and macOS menu bar call the OS through `bun:ffi`, which Bun also
   calls experimental (ADR-0045). Push the new pin on a branch and open a pull request: every
   smoke test in `desktop.yml`, tray and menu bar included, must pass on the new version before
   the pin moves on `revival`.
5. Record the results in a comment on the upgrade's ticket. A failure blocks the upgrade, and goes
   to Cal.

The method and the 1.4.2 baseline are in `docs/research/worker-executor-preflight.md`.

## Notes

**Why PRs are optional.** `revival` is a working branch, not production, so the ceremony that
protects a release branch is pure friction. PR-for-everything was rejected: it reads as rigour but
buys only queueing latency and a review backlog. The rule is in `AGENTS.md` § Branching.

**A live board, when it's earned.** Once several cells are genuinely in flight at once — Phase 2's
one-agent-per-plugin fan-out — add a board under `docs/plans/` tracking each cell's status. Don't
keep one before then: the repo carried an execution tracker with nothing executing, and it went
stale twice in a day while looking authoritative.
