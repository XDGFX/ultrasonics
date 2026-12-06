# Triage Labels

The skills speak in terms of five canonical triage roles. This file maps those roles to the actual label strings used in this repo's issue tracker.

| Label in mattpocock/skills | Label in our tracker | Meaning                                  |
| -------------------------- | -------------------- | ---------------------------------------- |
| `needs-triage`             | `needs-triage`       | Maintainer needs to evaluate this issue  |
| `needs-info`               | `needs-info`         | Waiting on reporter for more information |
| `ready-for-agent`          | `ready-for-agent`    | Fully specified, ready for an AFK agent  |
| `ready-for-human`          | `ready-for-human`    | Requires human implementation            |
| `wontfix`                  | `wontfix`            | Will not be actioned                     |

When a skill mentions a role (e.g. "apply the AFK-ready triage label"), use the corresponding label string from this table.

Edit the "Label in our tracker" column to match whatever vocabulary you actually use.

The `v2: preserve`, `v2: phase-3`, `v2: dies-with-v1` and `v2: uncertain` labels on v1 user issues predate this file. They record what the revival owes each report (`docs/reference/v1-issue-triage.md`), and are not triage roles.

## `release-blocker`

"Must be fixed before the next release is published" (spec #290, decision 17). `bug` is too wide to
mean this. An issue gets the label when one of these is true:

- the v1 import loses or wrongly maps something without reporting it, or stops v2 starting on a v1
  volume whose compose file sets `ENCRYPTION_KEY` and `AUTH_SOURCE`. Without those two, v2 exits by
  design (ADR-0015 §1), but a refusal there that does not explain itself is a blocker too;
- a run writes something wrong to a service: the wrong playlist, duplicates, or songs removed that
  the applet did not ask to remove;
- a run fails through a fault of ultrasonics in a plugin the release notes do not mark experimental.
  A fault of the service, of the host or its network, or of the install's own configuration is not
  ultrasonics's (spec #290, decision 16);
- a token, key or secret is written to a log or shown in the run view;
- the app does not start, or an applet cannot be built and run through the UI, on amd64 or arm64;
- going back to `:1` after trying v2 does not work.

A failure in an experimental plugin, a cosmetic fault and a missing feature are not blockers.
Whoever triages the report applies the label by this list. Cal may add it to or remove it from any
issue, and Cal's word wins.
