import assert from 'node:assert/strict';
import test from 'node:test';
import { inspect, poll } from './watch.mjs';

const repo = { full_name: 'kusanya-io/kusanya' };
const head = 'a'.repeat(40);
const stale = 'b'.repeat(40);
const now = 1_000_000;
const pull = {
  number: 164,
  state: 'open',
  base: { ref: 'main', repo },
  head: { ref: 'from/work', sha: head, repo },
};
const run = (workflow, props = {}) => ({
  id: 1,
  run_attempt: 1,
  event: 'pull_request',
  path: `.github/workflows/${workflow}`,
  repository: repo,
  head_repository: repo,
  head_branch: pull.head.ref,
  head_sha: head,
  status: 'completed',
  conclusion: 'success',
  ...props,
});
const job = (props = {}) => ({
  id: 3,
  name: 'Scratch org tests and 85 percent coverage',
  run_id: 2,
  run_attempt: 1,
  head_sha: stale,
  status: 'waiting',
  conclusion: null,
  runner_id: 0,
  runner_name: '',
  steps: [],
  ...props,
});
const wrapped = (key, rows) => ({ total_count: rows.length, [key]: rows });

function fixture({
  noCi,
  startup,
  old,
  oldJobs = [job()],
  currentWaiting,
  freshHead,
  truncated,
  recovered,
} = {}) {
  let reads = 0;
  return async (path) => {
    const url = new URL(`https://api.github.com${path}`);
    const route = url.pathname.split('/').slice(4).join('/');
    if (route === 'pulls') {
      reads++;
      return [
        freshHead && reads > 1
          ? { ...pull, head: { ...pull.head, sha: stale } }
          : pull,
      ];
    }
    if (route === `commits/${stale}/pulls`) return [pull];
    if (route === 'actions/runs/2/attempts/1/jobs')
      return wrapped('jobs', oldJobs);
    if (route === 'actions/runs/4/attempts/1/jobs') return wrapped('jobs', []);
    if (route === 'actions/workflows/ci.yml/runs')
      return truncated
        ? { total_count: 103, workflow_runs: [] }
        : wrapped('workflow_runs', noCi ? [] : [run('ci.yml')]);
    assert.equal(route, 'actions/workflows/salesforce-verify.yml/runs');
    const current = run(
      'salesforce-verify.yml',
      currentWaiting ? { status: 'waiting', conclusion: null } : {},
    );
    if (url.searchParams.has('status'))
      return wrapped('workflow_runs', [
        ...(currentWaiting ? [current] : []),
        ...(old
          ? [
              run('salesforce-verify.yml', {
                id: 2,
                head_sha: stale,
                status: 'waiting',
                conclusion: null,
              }),
            ]
          : []),
      ]);
    const failed = run('salesforce-verify.yml', {
      id: 4,
      conclusion: 'startup_failure',
    });
    return wrapped(
      'workflow_runs',
      startup
        ? recovered
          ? [failed, { ...current, id: 5 }]
          : [failed]
        : [current],
    );
  };
}

test('identifies a missing workflow only after continuous observation of the same head', async () => {
  const api = fixture({ noCi: true, currentWaiting: true });
  const first = await inspect(api, {}, now - 300_000);
  assert.deepEqual(first.incidents, []);
  const second = await inspect(api, first.heads, now);
  assert.deepEqual(
    second.incidents.map(({ kind, workflow }) => [kind, workflow]),
    [['missing-run', 'ci.yml']],
  );
  assert.match(second.incidents[0].recovery, /close and reopen/);
  assert.deepEqual(
    (await inspect(api, { 164: { head: stale, firstSeen: 0 } }, now)).incidents,
    [],
  );
});

test('proves a zero-job startup failure and ignores it after a newer successful run', async () => {
  const result = await inspect(fixture({ startup: true }), {}, now);
  assert.equal(result.incidents[0].kind, 'zero-job-startup-failure');
  assert.match(result.incidents[0].runUrl, /\/runs\/4$/);
  assert.deepEqual(
    (await inspect(fixture({ startup: true, recovered: true }), {}, now))
      .incidents,
    [],
  );
});

test('alerts on positively associated stale approvals while preserving a current wait and a run that started', async () => {
  const result = await inspect(
    fixture({ old: true, currentWaiting: true }),
    {},
    now,
  );
  assert.deepEqual(
    result.incidents.map(({ kind, head, runHead }) => [kind, head, runHead]),
    [['stale-approval', head, stale]],
  );
  assert.deepEqual(
    (
      await inspect(
        fixture({ old: true, oldJobs: [job({ runner_id: 5 })] }),
        {},
        now,
      )
    ).incidents,
    [],
  );
});

test('incomplete evidence and alert delivery failures never refresh the heartbeat', async () => {
  const seen = [];
  const options = {
    now,
    save: async () => seen.push('save'),
    sendIncidents: async () => seen.push('alert'),
    heartbeat: async () => seen.push('heartbeat'),
  };
  await assert.rejects(poll({ ...options, api: fixture({ freshHead: true }) }));
  await assert.rejects(poll({ ...options, api: fixture({ truncated: true }) }));
  await assert.rejects(
    poll({ ...options, api: fixture({ old: true, oldJobs: [] }) }),
  );
  assert.deepEqual(seen, []);
  await assert.rejects(
    poll({
      ...options,
      api: fixture(),
      sendIncidents: async () => {
        throw new Error();
      },
    }),
  );
  assert.deepEqual(seen, ['save']);
  await poll({ ...options, api: fixture({ old: true }) });
  assert.deepEqual(seen, ['save', 'save', 'alert', 'heartbeat']);
});
