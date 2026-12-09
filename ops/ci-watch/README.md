# Independent CI startup watch

Run `watch.mjs` on a trusted, always-on operations host outside GitHub Actions. It
reads the current open, same-repository PRs targeting `main`. It detects a missing
CI or Salesforce run after five minutes of observed absence, a latest
`startup_failure` with a proven zero-job attempt, and an older Salesforce run
with a positively associated, still-waiting Apex job that has no steps or runner.
A current-head approval wait is healthy. GitHub read failures, ambiguous data,
and a changed PR during the scan cause an incomplete poll.

## Install after review

1. Copy only `watch.mjs` from the accepted commit to a host-owned directory. Use
   Node 24 and a dedicated unprivileged service account. Verify the source commit
   and keep the installed file outside any PR checkout.
2. Configure `KUSANYA_CI_WATCH_STATE` as an absolute filename in a private,
   writable state directory. Configure one repository-scoped GitHub credential
   in `KUSANYA_CI_WATCH_READ_TOKEN` with Actions, Pull requests, and Contents
   read access. The monitor uses GET only. Keep the credential outside source,
   process arguments and logs.
3. Create two distinct authenticated HTTPS push monitors in the external
   monitoring service. Set `KUSANYA_CI_WATCH_ALERT_URL` and
   `KUSANYA_CI_WATCH_HEARTBEAT_URL` in a private service environment file using
   the push URLs (path `/api/push/<token>`, no query string). Enable operator
   notifications on both. The watchdog for heartbeat must be reachable when
   the runner host is down. If both push monitors are hosted together, monitor
   that service separately from a different failure domain as well.
4. Run the script every minute using a non-overlapping systemd timer and a
   oneshot service. Set `TimeoutStartSec=60`, `UMask=0077`, and `Restart=no`.
   Configure the heartbeat monitor to alert after three minutes without a valid
   pulse. The incident channel reports all findings in the host journal and
   sends a link and recovery instruction for the first finding in each poll.
5. Before treating it as operational, verify a complete live, read-only poll, an
   incident notification from a synthetic fixture, and a heartbeat alert by
   stopping the timer temporarily. Check that both alert and recovery messages
   reach the maintainer, then re-enable the timer. Keep unreviewed code and
   synthetic fixtures away from the live recipient configuration.

The heartbeat is delivered only after a complete observation, a successful state
write, and an acknowledged incident-channel update. A failed heartbeat appears
as a monitoring outage or unavailable GitHub evidence. The monitor cannot grant
approval, write a GitHub check, or change required checks.

## Recover

For a missing run or zero-job startup failure, confirm the affected PR and its
current commit from the alert. If the expected workflows still have no jobs,
**close and reopen that same PR**. A rerun of an existing failed Salesforce run
does not start missing public CI. Confirm both workflows appear on the same
unchanged commit. If they are still absent, investigate the GitHub incident and
preserve the required gate. The monitor performs no reopen or retry.

For a stale-approval alert, recheck the linked run, current PR head and job
state. Bill cancels only the confirmed stale waiting run. Confirm the current run
and follow the ordinary approval protocol. A positive stale alert does not
authorize cancellation when the alert is outdated or the job has started.

Run the synthetic tests from the repository root with
`node --test ops/ci-watch/watch.test.mjs`.
