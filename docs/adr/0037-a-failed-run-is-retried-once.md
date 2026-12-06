# ADR-0037 — A failed run is retried once

**Status:** Accepted (Cal, 2026-12-07)
**Date:** 2026-12-06
**Amends:** ADR-0018 §4 ("No automatic retries in Phase 1")
**Builds on:** ADR-0011 §4 (queue depth one), ADR-0020 §3 and §5 (an output reports a refused write;
how a run ends)
**Spec:** [Spec: the automatic retry of a failed run](https://github.com/XDGFX/ultrasonics/issues/274),
decisions 1 to 5, 7 and 10

## Context

v1 [#12](https://github.com/XDGFX/ultrasonics/issues/12) asks for a run that failed on a timeout or
another passing fault to be tried again. ADR-0018 §4 left retries out of Phase 1: "Retrying only
transient failures would need plugins to classify their errors, which is a plugin SDK change. The
next scheduled firing is the retry." A daily applet whose input timed out at 03:00 therefore stays
a day behind for a fault that had passed by 03:05.

The objection holds only if the plugin does the classifying. The runner already knows whether
anything was written (ADR-0020 §5) and why each stage failed (`StageErrorCode`). ADR-0018 §4 spoke
of Phase 1, so this extends it and does not contradict it.

## Decision

### 1. One retry, always on, for a scheduled or webhook run

A `schedule` or `webhook` run that fails in a way that may pass (§2) is followed by **one** further
run of the applet. There is no setting, for the applet or for the install.

- A `manual` run is not retried. Whoever pressed run now is looking at the result, and a retry
  would start a second run on a disabled applet, whose triggers are off.
- A retry is not itself retried. One trigger firing costs at most two runs; after a failed retry
  the next attempt is the applet's next trigger.

### 2. The runner decides what is worth retrying

A run is worth retrying when all of these hold:

- it ended `failed`;
- at least one stage finished with the error code `threw`, or at least one playlist in an output's
  result has the status `failed`;
- no stage finished with any other error code.

`threw` is the only code that can mean the network blinked. Every other code names something that
needs a person (`reconnect`, `not-connected`, `misconfigured`, `settings-invalid`, `unknown-plugin`,
`missing-component`, `contract`) or that will take as long again (`timed-out`). A playlist reported
`failed` counts because ADR-0020 §3 has a well-behaved output report a refused write as data rather
than throw. A mix of `threw` with any other code is not retried.

**A `partial` run is never retried.** `failed` means nothing was written, so retrying a `failed`
run repeats no write the runner saw. A `partial` run wrote something, and running the whole chain
again would repeat those writes. For a `partial` run the next firing stays the retry, as do an
`interrupted` run and a run the host itself failed.

The runner asks its caller through an optional `retryAfter` callback, and no plugin is asked or
told anything: the plugin SDK does not change.

### 3. Five minutes after the failed run ended

A fault that failed a whole run has usually outlasted the seconds a plugin already waits inside it,
and five minutes is well inside the one-hour minimum interval (ADR-0018 §1). The scheduler's tick
starts the retry, after it has fired the due slots, so it begins between five and six minutes after
the failed run ended.

### 4. Pending retries are held in memory

The server's run starter holds at most one pending retry per applet: the account, the applet, the
failed run's id and trigger, and the due time. Nothing is stored, so there is no schema change.

- **A restart loses a pending retry**, as it loses a queued run (ADR-0018 §4). The next firing is
  then the retry.
- **Any other run of the applet starting drops it.** That run is the fresh attempt, and earns a
  retry of its own by the same rules.

## Considered options

- **Leave it: the next firing is the retry.** Rejected: it costs a day or a week for a fault that
  lasted minutes, and #12 has stood since v1.
- **Let a plugin say whether its failure may pass.** Rejected: that is the SDK change ADR-0018 §4
  names, and the runner's own facts are enough.
- **Retry a `partial` run, or only the outputs that failed.** Rejected: it repeats writes that
  succeeded, or needs the runner to resume a chain part-way.
- **A per-applet or global setting.** Rejected: a column on `applets`, or a setting nobody would
  own, to avoid at most one extra run that repeats no write.
- **Pull `applets.next_run_at` forward to the retry time.** It would survive a restart with no new
  column. Rejected: an applet with only a webhook has no `next_run_at` to pull, a restarted server
  could not tell a retry from a slot and so could retry a retry, and the real next slot would be
  hidden meanwhile.
- **More than one retry, with backoff.** Rejected: nobody asked, and a broken applet would run in
  a loop.

## Consequences

- An applet whose plugin throws on every run now runs twice per firing, five minutes apart, and
  fills its 100 kept runs (ADR-0009 §5) twice as fast. The runner cannot tell a thrown bug from a
  thrown timeout without the SDK change. A plugin that fails to load is also `threw`, and earns one
  pointless retry.
- An output that wrote some playlists and then threw, instead of reporting each playlist as
  ADR-0020 §3 asks, ends `failed` when no other output wrote, and the retry writes those playlists
  again. An output is a sync, so that is what the next scheduled run would have done.
- A retry that survives a restart, a link between the two runs, or a "retry" mark on a run each
  needs a column, and waits for a reason to add one.
