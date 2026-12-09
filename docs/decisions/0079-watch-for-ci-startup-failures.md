# ADR 0079: Observe CI startup independently of Actions

- Status: Proposed for verifier review
- Date: 2026-12-09
- Brief sections: C8 operations, C11 verification, C13 protected CI

## Context and decision

Note Z records startup failures in the supersede workflow that left older
Salesforce runs waiting for approval. During the PR #164 log review, public CI
also failed to appear and the Salesforce workflow ended with no jobs. Reopening
the unchanged PR started both workflows again. A second workflow in Actions
would share the dependency that failed.

Use a read-only poll on an independent operations host. It distinguishes
missing runs after a grace period, positive zero-job startup failures and
positively associated stale approval waits from incomplete evidence. Alert
outside Actions and require a separate heartbeat that counts only complete
polls with acknowledged delivery. Leave mutation and approval with the
maintainer. The alert links the affected PR and tells the operator when to
close and reopen it, so recovery does not depend on remembering the procedure.

## Verification and rollout

Synthetic tests cover grace, head changes, recovery, a normal approval wait,
stale waiting authorization, incomplete evidence and a broken alert channel.
This unit ships only the monitor and runbook. Deployment to the operations host,
live notification delivery, and a witnessed missing-heartbeat alert remain
rollout prerequisites. See [the operator runbook](../../ops/ci-watch/README.md).
Existing required contexts and protected environments remain authoritative.
