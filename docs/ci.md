# CI and scratch-org verification

## Public PR checks

`.github/workflows/ci.yml` runs root formatting, source metadata checks and coverage
parser tests, then service lint/typecheck/unit/integration tests with disposable
PostgreSQL 17. It also builds and tests the service container and builds the runtime
image. All jobs use GitHub-hosted Ubuntu and no Salesforce/hosting credentials.

The database credential in this job is synthetic, used only by that ephemeral test
database. Real environment credentials must never enter this workflow.

## Development versus verification

Bill approved ADR 0006 after Claude's A1–A11 review. Inexpensive checks run before
org allocation. Iterative development can use one builder-only, seven-day scratch
org managed by `scripts/builder-org.mjs`; its output is never verification evidence.
Do not create that org until the reserved Phase 0 CI/verifier runs finish.

The builder's Apex evidence is the hosted run on the exact PR head. It does not
create another fresh local org for evidence. Claude independently uses its own
commands against one fresh org (a pair when test 14 requires it) per final relevant
head, not per test. Design/security reviews and intermediate heads use no orgs.

The fresh harness has no existing-target option or development-org fallback. It
requires explicit Dev Hub, role, run ID and full head SHA, creates unique one-day
orgs, tests the complete applicable suite and cleans up only positively owned orgs.
Use `salesforce/README.md` for the development tool and fresh-run identity contract.

### Finding 10: a required check is a tripwire, not a boundary

The PR controls the YAML defining `Salesforce verification gate`. It can edit that
job to return success without running Apex; that job has no environment approval.
Requiring the check catches ordinary failures, not malicious edits to the check
itself. With one GitHub account holding every role, its green status cannot prove
independent approval. CODEOWNERS or the shared reviewer identity cannot repair this.

**Any change to the gate, triggers, guards, harness pin, `verify-salesforce.mjs`,
`apex-coverage.mjs` or their client, lifecycle, exemption and retry dependencies
blocks merge unless Claude explicitly reviewed it.** Bill approves only the exact
head cleared for credential use. Claude's PASS must cite the actual Apex run ID,
confirm execution on that exact head, and include coverage and scratch cleanup.
An approved documentation exception must say Apex was not run, not invent evidence.
The builder never approves its own run or merges its own PR.

### Maintainer setup

1. Create environment `salesforce-ci` in GitHub repository Settings → Environments.
   Set a required human reviewer and disable administrator bypass. Enable prevention
   of self-review when builder and reviewer use distinct GitHub accounts. If both
   use Cobitech's account, GitHub cannot distinguish the human from the builder;
   Bill must approve manually and the builder must never approve its own run.
2. Set selected deployment branches to `main` and `refs/pull/*/merge`. GitHub matches
   these against the event's ref; a main-only restriction prevents PR runs.
3. Provision the ADR 0033 dedicated CI-only principal in the existing Kusanya Dev
   Hub, verify its least-privilege access and distinct Salesforce user ID, then add
   `SF_DEV_HUB_AUTH_URL` only as an **environment secret** through a private
   operator session. CI and the verifier intentionally share the hub's allocation
   but must not share a Salesforce user or authorization entry. The user and secret
   migration are separate authorized operator steps, not effects of this code
   change.
   Never paste it into chat, issues, PR comments, logs or a repository file. Do not
   use a customer org credential or a repository-wide secret. Add the secret only
   after the environment protections are configured.
   Its `Kusanya_CI_Dev_Hub` permission set must grant Read only on
   `NamespaceRegistry` in addition to ADR 0033's scratch-lifecycle scope. Salesforce
   evaluates linked-namespace registration as the requesting user during namespaced
   scratch signup; without that read the platform validator fails before allocation.
   Do not grant registry Create, Edit, Delete, View All or Modify All.
4. Approve a run after inspecting its exact source SHA, workflow YAML and Salesforce
   metadata. Approval releases the credential; the source-repository guard alone
   does not protect against a malicious change to the workflow itself.
5. After a real successful run, require these GitHub Actions checks on main:
   `Scaffold and lint`, `Service and container tests`, and
   **`Salesforce verification gate`**. Preserve existing protections and independent
   review. Do not require only `Scratch org tests and 85 percent coverage`: it is
   conditional and a skipped job can otherwise appear successful.

These settings are maintainer operations, not effects of committing YAML. An
environment referenced before it is configured can be created by GitHub without
protections; do not put a secret there until steps 1–2 are complete. Missing secrets
must fail validation, not be treated as skipped/passing Apex.

### Automatic same-repository PRs

Opening, reopening, updating or marking a PR ready for review automatically runs
the policy check. Draft status alone does not suppress these events. There are no
workflow path filters that leave the required check absent. The protected Apex job
waits for Bill's approval only when the complete PR is not documentation-exempt.
Bill approves only the latest head marked READY; batch fixes before approval.
The job reads the live PR repository, target, open state and exact head from one
atomic API response. It retries that single read at most three times when GitHub
fails or returns an incomplete shape, without printing the response. It rechecks
the actual checkout and live head immediately before auth and rejects a head
changed during testing.

For a missing workflow or a zero-job startup failure, use the
[independent CI startup watch runbook](../ops/ci-watch/README.md). Reopening the
same pull request after confirming the missing jobs triggers both workflows.

The workflow pins policy and harness code to an immutable source commit, separate
from the PR metadata checkout. Inspect the exact pin in the workflow and the source
at that commit. A proposed replacement pin is not permission to run it: Claude must
review it before Bill approves its first credentialed execution. This bootstrap
does not require merging the PR. No PR-head JavaScript/npm script executes in the
credentialed job. Approval still requires inspection of YAML and its dependencies.

Authentication passes the environment secret through the in-memory wrapper to the
pinned CLI on stdin with `--sfdx-url-stdin -`; the child process does not inherit
the secret variable. The explicit `-` is required: without it the CLI can consume
the following `--alias` flag as the stdin option's value and reject the command.
Raw CLI output stays suppressed on both success and failure. An inline Node wrapper
captures stdout and stderr in separate bounded memory buffers, never an artifact,
cache or file. It parses stdout first and falls back to stderr only when stdout has
no recognized exact JSON object. Thus a valid stdout result is unaffected by CLI
notices on stderr, while stderr-only JSON is still diagnosable. On failure, the
parser permits only an
exact top-level `name` from this allowlist: `ENOTFOUND`, `ETIMEDOUT`, `ECONNRESET`,
`ECONNREFUSED`, `EAI_AGAIN`, `invalid_grant`, `INVALID_SFDX_AUTH_URL`,
`AuthDecryptError`, `RequestError`. The observed CLI wrapper `RefreshTokenAuthError`
is also recognized. Only for that exact name, top-level string `message` and
string `cause` are classified through fixed patterns into a literal suffix:
`dns`, `timeout`, `connection`, `token-rejected`, `provider-temporary`,
`request-rejected`, or `other`. Provider descriptions are mapped to those fixed
labels; they are never printed. The output is, for example,
`RefreshTokenAuthError/dns`, never any matched text. ADR 0006 lists the
patterns and precedence; labels are heuristic diagnostics, not proof of root cause.
Non-string fields and nested objects are not inspected. Anything else, including
an unknown top-level name, malformed JSON or non-object output, reports
`unrecognized`. Messages, nested data, URLs, instances
and parser diagnostics are never printed; success remains silent. The wrapper
removes the auth URL from the child environment, passes it only on stdin and clears
its input buffer before reporting. Never print an auth URL to diagnose a run.
A failed authentication run supplies no Apex evidence, and an error class alone
is not a reason to rotate the secret. Logout runs only after this step succeeds;
an attempted logout that then fails remains a real job failure. See finding 20 and
the notes 143-145 amendment in ADR 0006.

Outside the three public harness error classes, verification and owned-org cleanup
emit only a fixed bounded category: `timeout`, `network`, `filesystem`, `process`,
`assertion`, `type`, `range`, `syntax`, `unexpected-error`, `non-error` or
`unrecognized`. Classification reads bounded native-error data properties and
causes without invoking accessors, proxies or coercion. It never prints the source
message, code, URL, org identifier, stack or cause. These labels are diagnostic
only and never grant a retry. A `failed-cleanup` marker remains permanently
nonretryable for that head until the maintainer privately reconciles ownership and
a new reviewed commit enters through the ordinary initial-run policy. See note 148
in ADR 0006.

ADR 0069 records the classifier's first hosted firing. The reviewed proof run
authenticated and stopped before discovery or allocation, emitted only the bounded
`unexpected-error` label and a nonretryable `failed-infrastructure` marker, then
exercised fallback cleanup with an empty journal and zero Salesforce calls. No org
was created. The proof head remains unmerged; tests reject its pin and executable
proof literals from every clean merge candidate.

The Apex job serializes across all PRs using the CI hub, without cancelling an
active scratch lifecycle. ADR 0030 adds a separate default-branch-owned
`pull_request_target` workflow for same-repository `synchronize` events. It may
cancel one older same-PR run only after two API reads prove that the exact protected
Apex job remains `waiting`, has zero steps and has no runner. It never checks out
or executes PR code, receives no Salesforce secret, and refuses current-head
retries, dispatches, active jobs, other PRs and ambiguity. The non-cancelling global
concurrency group remains the active-lifecycle guard. A replaced zero-step run has
consumed no org; its skipped or cancelled job is not passing evidence. A changed
head needs fresh approval; an older active run cleans up then fails its stale-head
check.
A suite that reports a failure and a measured coverage result below 85 percent are
terminal `failed-tests` outcomes. A successful suite whose later report is missing,
contradictory, malformed or omits an expected production class is instead
`failed-infrastructure`, `retryable: true`: it still fails the gate, but the existing
budget may admit one same-head infrastructure retry in that UTC day. An Apex CLI
error is `failed-tests` only when the structured status-100 envelope itself reports
a failed suite. Other command failures stay infrastructure failures and retain the
existing stage-specific retry policy. Invalid source inventory is nonretryable.
Cleanup failure supersedes every classification and remains permanently
nonretryable. ADR 0077 records the boundary and its mutation tests.

Failures, missing coverage, <85% coverage and cleanup errors therefore all fail the
Apex job. The separate, unconditional `Salesforce verification gate` also fails if
Apex was skipped, cancelled or unsuccessful. Confirm the exact SHA and retain real
scratch coverage/run evidence for Claude's gate report. Builders never merge their
own PRs.

### Strict documentation-only exception

Bill approved this narrow C13 deviation in ADR 0006. The policy helper inspects the
complete PR diff at the exact head, not just the most recent commit. It checks all
pages, both rename/deletion paths, regular-file modes and text content. Its positive
allowlist contains root README, contribution/code-of-conduct Markdown, and ordinary
`docs/` Markdown. The brief, verification protocol, CI runbook, threat model and ADRs
are excluded and still require Apex and explicit verifier review.

Code, service/mobile files, scripts, workflows, manifests, lockfiles, runtime
configuration, `docs/openapi.yaml`, unknown paths, binary or non-regular files are
not exempt. Incomplete/ambiguous evidence requires full Apex, never an exemption.
An exempt check explicitly reports `Apex not run—approved documentation-only
exemption` for the exact head. This result cannot close a phase's Apex requirement.
PR #3 is not exempt. Main's required check is still present for exempt PRs.

### Trusted Salesforce-identical exception

ADR 0051 adds a second explicit decision for ordinary application PRs. The pinned
policy reads the live default-branch ref and the open same-repository PR through
read-only GitHub APIs. The PR base must be that accepted-main commit. Complete,
untruncated Git trees must contain an exact `salesforce` directory entry with mode
`040000`, type `tree` and the same full tree SHA on accepted main and the reviewed
head. The complete file list is also checked, and either side of any path under
`salesforce/` forces full Apex even if contradictory synthetic tree data claimed the
same parent SHA.

The policy rereads both the PR and accepted-main ref before deciding. The final gate
then rechecks the live PR head, base branch, base commit and accepted-main ref,
requires the conditional Apex job to be `skipped`, validates the trusted Salesforce tree SHA and prints all identities with
`Apex not run—trusted salesforce tree identical to accepted main`. No PR body,
label, workflow input or artifact can request this decision.

Changes under `.github/` or `scripts/` always require full Apex. Manual dispatch
also always requires full Apex, so it remains the reviewed way to collect real
exact-head evidence for a phase gate or C10 claim when an automatic PR check was
exempt. A Salesforce-identical result is not coverage, namespace, phase-gate or C10
evidence. Missing, moving, truncated, malformed or contradictory API evidence fails
closed. The required `Salesforce verification gate` stays present and strict.

### Quota, retries and cleanup

Read-only preflight checks both active and daily capacity before creation. Daily
capacity is a daily allocation, not a rolling 24-hour window; deleting an org frees
active capacity, not daily capacity. Salesforce's `CreatedDate = TODAY` grouping
has an evidenced midnight `America/Los_Angeles` boundary (07:00 UTC during daylight
saving time and 08:00 UTC otherwise). The allocation resetting on that same boundary
is inferred, not directly observed. `DailyScratchOrgs.remaining` has returned 6/6
after a scratch org was created and deleted in the same Salesforce day, so it is not
a reliable consumption figure. The current preflight still reads it, but its daily
arm cannot guarantee that an exhausted day is blocked; Salesforce creation remains
the authoritative enforcement point. This is separate from the harness's UTC-day
retry budget. `BLOCKED` exits 75 with the reported counts and, because Salesforce's
API supplies no trustworthy reset timestamp, `next UTC slot unavailable`.
Malformed limits and failed queries fail closed. A race can still exhaust quota
after preflight: recognized limit errors receive the same blocked treatment.
The gate fails for BLOCKED; it never skips or substitutes the development org.

Use one fresh org per whole suite, or acquire a complete pair before test 14 starts.
If the second allocation fails, clean the first immediately. Pair-lifecycle fixture
tests are not evidence that the product's two-tenant acceptance test is implemented.

No automatic retries occur. The read-only GitHub budget check inspects all attempts
for this workflow/head, across run IDs. Allow at most one explicitly requested
infrastructure recovery per head per UTC day; capacity recovery consumes that
retry budget and must pass preflight again. Test/coverage failures need a new fixed
head. A successful head is not rerun for duplicate evidence. Unknown outcomes,
incomplete logs and failed cleanup require investigation, not presumed permission.
The early policy check is repeated inside Apex, after approval and its exact-head
recheck, immediately before authentication. Partial reruns cannot reuse the early
job's permission, and the current UTC admission date is recomputed. The reader must
finish within its bounded step or fail closed without authentication. Completed
zero-step skipped/cancelled Apex jobs with valid run/attempt/head identity never
allocated an org; the reader does not request their unavailable logs. Other jobs
do not get that zero-allocation exemption.

Finding 19 adds a distinct, counted pre-verification failure: a validated completed
failed Apex job with exactly one completed, skipped step named
`Verify reviewed metadata using only trusted harness code` is
`failed-infrastructure`, `retryable: true`. The harness never ran, so an outcome
marker cannot exist. The reader uses Jobs API evidence without a log for PR runs,
counts the attempt against the existing daily budget, and still needs Bill's
explicit approval for any retry. It never makes the failed gate green. Missing,
duplicate, incomplete or non-skipped verify steps retain the marker requirement;
contradictory completion is refused.

Finding 22 extends this counted exception to a completed cancelled job with the
same skipped-verify proof and at least one completed, executed step. The reader
retains `conclusion: cancelled` and derives `verificationNotStarted: true` from
Jobs API evidence, never from an outcome marker. Only that proof plus retryable
infrastructure failure permits cancellation through the budget; it consumes the
same daily attempt allowance. Zero-step cancellations remain free, not passing.
All-skipped nonzero jobs, success with skipped verify, and cancellation after
verification started still fail closed. This does not authorize automatic retries.

For executed verification, only a unique, sanitized harness marker matching
run/attempt/head establishes the previous outcome. Both the marker and step-based
exception are subject to finding 10's explicit-review rule.
Manual dispatch uses main's workflow SHA, so history is enumerated without a SHA
filter and its reviewed head is bound by the trusted `Verifying PR ... at head ...`
log line, including pre-verification failures. The trusted harness's actual start
timestamp determines the UTC retry day when verification ran. For the skipped
verify exception only, there is no harness timestamp: use the validated completed
job's UTC `started_at`. Workflow queue time is never used. Unidentified legacy
dispatches or missing required logs fail closed and need investigation; they are
not silently excluded. The history reader caps at
1,000 workflow runs and refuses incomplete history rather than resetting budget.

Finding 21 moves the subject line immediately after PR number/full SHA format
validation, before event checks or live `gh api` calls. It records only the
requested head: it does not assert the head is still current or approve execution.
This preserves dispatch attribution when a later live check fails. Invalid-format
inputs still emit no subject. A dispatch with missing/ambiguous subject evidence
remains blocked for investigation; do not delete run history to bypass the budget.

Tag each disposable org with role, run ID, short head SHA and a unique suffix.
Reconcile creation timeouts by exact job ID or tag before another create. Delete
only positively owned orgs. A janitor must additionally establish that its own
role's run has ended; never delete another role's org or one with unknown/live
status. Failed cleanup fails the run. Never cache org authentication or raw CLI
output in GitHub artifacts.

The exact Salesforce CLI name `DeployingSettingsTimeoutError` is a retryable
creation timeout after the same ownership reconciliation and cleanup. It can occur
after Salesforce has made the scratch org active while the CLI is still
authenticating or deploying settings. The classification never permits an
automatic retry, never overrides a failed cleanup and does not apply to Apex test
failures or similarly named, non-allowlisted errors.

`runJanitor` in `scripts/scratch-lifecycle.mjs` is a tested, default-dry-run helper,
not a scheduled service or ready-made administrative CLI. Its caller must supply
authoritative ended-run evidence for the requested role before explicitly applying
cleanup. A pending/unknown creation result requires private reconciliation of its
exact logged tag; this PR does not automate that operator investigation.

ADR 0033 replaces the unprovisioned second-hub plan with a dedicated CI principal
inside the existing Kusanya Dev Hub. Until that identity and secret migration is
independently verified, CI and Claude still share the legacy principal as well as
the hub. After migration they share only the hub's allocation and must continue to
coordinate live capacity and reserve recovery capacity. The original 11 September
slot estimates were withdrawn in issue #5 note 16. Check actual limits before each
authorized fresh run.

Namespaced scratch creation additionally requires that principal to read
`NamespaceRegistry`. The 2026-11-09 operator-applied grant is intentionally limited
to Read and must be rechecked before approving a protected namespaced run. A
successful administrator creation does not prove the dedicated CI principal can
pass Salesforce's namespace validator.

### Timeout recovery and truthful failures (issue #5)

The Apex job stays at 45 minutes. Its explicit step deadlines total 40, retaining
five minutes of slack: 20 for verification, five for recovery cleanup, one for
logout, and 14 for the other bounded steps. Each creation/deploy/test wait is five
minutes. The CLI adapter bounds those direct processes to six minutes and other
calls to 30 seconds. A killed CLI does not prove its remote request stopped, nor
does killing Windows' `cmd.exe` wrapper guarantee all descendants were killed.

The harness creates a private journal at
`RUNNER_TEMP/kusanya-scratch-intents.json`, recording only this run's identity and
exact tag intents before allocation. No credentials, usernames or raw results
enter it; no artifact/cache uploads it. Existing, malformed, off-run or symlinked
journals fail closed. Creation cannot start until its intent was persisted.

The primary `finally` cleanup remains. An additional pinned `always()` step runs
`node trusted/scripts/cleanup-salesforce.mjs` only after authenticated verification
failed or was cancelled. It does not run after success: the harness has already
confirmed primary cleanup before emitting its passed marker (finding 17). This
avoids a redundant remote read failing a successful job or contradicting that marker.
It requires GitHub's
current CI run ID and attempt to match the journal, revalidates every allowed tag
and remote org ID, and deletes only this attempt's positively owned orgs. Already
deleted orgs are a no-op. It accepts no existing-target input or cross-run selector.
It runs before Dev Hub logout and does not turn a failed verification into success.

Initial journal admission failure is `JOURNAL_UNAVAILABLE`, reported as
`failed-infrastructure` with `retryable: false` (note 18), since this invocation has
not allocated an org. It still blocks the gate. Later journal persistence failures
or recovery reads remain reconciliation/cleanup failures; this change grants no
retry or permission to ignore an existing journal.

Confirmed provider creation rejection with no org reports nonretryable
`failed-creation-rejected`, not a fictitious cleanup failure. The classifier uses
the narrow `RemoteOrgSignupFailed` case from
[Salesforce core](https://github.com/forcedotcom/sfdx-core/blob/main/src/org/scratchOrgErrorCodes.ts)
plus an exact remote read; a terminal Error record must explicitly have no org.
Recognized quota rejection remains `BLOCKED` (75). Unknown errors, pending requests
and absent timeout records are not rejection evidence; they require reconciliation.
Real quota-error classification is not claimed live-tested by synthetic fixtures.
Do not consume capacity to manufacture a quota rejection.

The fallback fails if the journal is missing or ambiguous, or cleanup cannot be
confirmed. Total runner loss/force cancellation may prevent all cleanup steps;
privately reconcile the logged ownership tag before another attempt. This current
attempt finalizer does not pretend the whole job is ended, and does not expand the
separate ended-run janitor's authority. ADR 0006 records these decisions; ADR 0007
records Bill's limited Phase 0 deferral. Issue #5 stays open until Claude verifies.

Public CI downloads actionlint 1.7.12 from its official release, verifies the
archive's published SHA-256 digest and runs it with the hosted runner's ShellCheck
executable. It prints both versions in the public log. Local validation uses the
same command when both tools are on PATH: `actionlint -shellcheck shellcheck`.
CI policy/harness/workflow changes require Claude's explicit security review before
Bill approves their first Salesforce execution, even when public fixtures pass.

### Fork contributions and manual dispatch

Fork PRs never automatically enter the credentialed job. Their final gate fails
instead of treating skipped Apex as success. A maintainer reviews the fork changes
and stages them in a **same-repository PR** for testing and eventual merge. Do not
bypass the gate to merge a fork directly.

Keep Actions → Salesforce verification → Run workflow for an explicitly reviewed
same-repository PR number and full head SHA. Dispatch is accepted only from main;
the workflow must be on main before this manual entry point is available. It can
validate staged fork contributions or provide additional operator evidence. Its
check is attached to the dispatched main commit, not the fork/PR head, so it is not
a substitute for the automatic PR check. Direct fork merging would require a
separately reviewed trusted status publisher; no write-token permission is added.

### Workflow policy regressions

`npm test` includes `scripts/salesforce-workflow.test.mjs`. These tests execute the
actual inline Bash guards using synthetic GitHub/Git/Salesforce responses. They
cover valid PR/dispatch inputs, forks, stale SHA, mismatched checkout, invalid inputs,
authentication arguments/stdin, missing credentials, allowlisted error names,
suppression of synthetic credentials in both CLI streams, malformed/nested output and
the final fail-closed gate. Windows resolves Bash from the Git for Windows root's
`bin` or `usr/bin`, including when Git Bash exposes `mingw64/bin/git.exe` first.
Resolver fixtures also run on Linux. These tests validate policy and command
plumbing only; they do not authenticate to Salesforce or replace hosted scratch
tests.

`scripts/cancel-superseded-salesforce.test.mjs` separately exercises the trusted
ADR 0030 collector with injected GitHub API responses and inspects the privileged
workflow shape. The workflow that introduces this file cannot exercise itself:
`pull_request_target` uses the default-branch copy. Its first later synchronize
event supplies live operational evidence only after the reviewed unit is merged.

The policy, quota, lifecycle and development-tool tests use injected clients and
synthetic records. They create no Salesforce orgs and do not validate live quota,
authorization, creation, timeout recovery or cleanup. Those require independent
review followed by real hosted execution when capacity is available.

See ADRs 0005 and 0006 for Bill's approval and the security trade-offs. GitHub documents
[environment approval and ref rules](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments)
and [skipped/required checks](https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/troubleshooting-required-status-checks).

## Phase 0 reporting

No C10 tests are assigned to Phase 0. Report foundation checks and coverage with
their actual outcomes. The verifier alone records a gate verdict in
`docs/verification-log.md`. An unavailable Docker daemon or missing hosted CI run
must be stated as unverified, not replaced by a unit-test pass.
