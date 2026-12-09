import { readFile, rename, writeFile } from 'node:fs/promises';
import { isAbsolute, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const repository = 'kusanya-io/kusanya';
const apiRoot = `/repos/${repository}`;
const web = `https://github.com/${repository}`;
const apexJob = 'Scratch org tests and 85 percent coverage';
const salesforce = 'salesforce-verify.yml';
const workflows = ['ci.yml', salesforce];
const activeStatuses = new Set([
  'requested',
  'waiting',
  'pending',
  'queued',
  'in_progress',
]);
const conclusions = new Set([
  'success',
  'failure',
  'neutral',
  'cancelled',
  'skipped',
  'timed_out',
  'action_required',
  'stale',
  'startup_failure',
]);
const graceMs = 5 * 60_000;
const sha = /^[a-f0-9]{40}$/;
const positive = (number) => Number.isSafeInteger(number) && number > 0;
const insist = (condition) => {
  if (!condition) throw new Error('Unexpected or incomplete GitHub evidence');
};

async function pages(api, path, key) {
  let total;
  const entries = [];
  for (let page = 1; page <= 5; page++) {
    const sep = path.includes('?') ? '&' : '?';
    const response = await api(
      `${apiRoot}${path}${sep}per_page=100&page=${page}`,
    );
    const rows = key ? response?.[key] : response;
    insist(Array.isArray(rows) && rows.length <= 100);
    if (key) {
      insist(
        Number.isSafeInteger(response.total_count) && response.total_count >= 0,
      );
      total ??= response.total_count;
      insist(total === response.total_count);
    }
    entries.push(...rows);
    if (key) {
      insist(entries.length <= total);
      if (entries.length === total) return entries;
      insist(rows.length === 100);
    } else if (rows.length < 100) return entries;
  }
  throw new Error('GitHub evidence exceeded the page budget');
}

async function pulls(api) {
  const rows = await pages(api, '/pulls?state=open&base=main');
  insist(rows.length <= 50);
  const selected = new Map();
  for (const row of rows) {
    insist(
      positive(row?.number) &&
        row.state === 'open' &&
        row.base?.ref === 'main' &&
        row.base.repo?.full_name === repository &&
        !selected.has(row.number),
    );
    if (row.head?.repo?.full_name !== repository) continue;
    insist(
      sha.test(row.head.sha) &&
        typeof row.head.ref === 'string' &&
        row.head.ref.length > 0 &&
        row.head.ref.length <= 255,
    );
    selected.set(row.number, {
      number: row.number,
      head: row.head.sha,
      branch: row.head.ref,
    });
  }
  return selected;
}

async function runs(api, pull, workflow, filter) {
  const rows = await pages(
    api,
    `/actions/workflows/${workflow}/runs?event=pull_request&${filter}`,
    'workflow_runs',
  );
  const ids = new Set();
  for (const row of rows) {
    insist(
      positive(row?.id) &&
        !ids.has(row.id) &&
        positive(row.run_attempt) &&
        row.event === 'pull_request' &&
        row.path === `.github/workflows/${workflow}` &&
        row.repository?.full_name === repository &&
        row.head_repository?.full_name === repository &&
        row.head_branch === pull.branch &&
        sha.test(row.head_sha) &&
        (row.status === 'completed'
          ? conclusions.has(row.conclusion)
          : activeStatuses.has(row.status) && row.conclusion === null),
    );
    ids.add(row.id);
  }
  return rows.sort((a, b) => b.id - a.id);
}

async function jobs(api, run) {
  const rows = await pages(
    api,
    `/actions/runs/${run.id}/attempts/${run.run_attempt}/jobs`,
    'jobs',
  );
  const ids = new Set();
  for (const job of rows) {
    insist(
      positive(job?.id) &&
        !ids.has(job.id) &&
        job.run_id === run.id &&
        job.run_attempt === run.run_attempt &&
        job.head_sha === run.head_sha,
    );
    ids.add(job.id);
  }
  return rows;
}

function incident(pull, kind, workflow, run) {
  return {
    kind,
    workflow,
    pull: pull.number,
    head: pull.head,
    pullUrl: `${web}/pull/${pull.number}`,
    ...(run
      ? { runUrl: `${web}/actions/runs/${run.id}`, runHead: run.head_sha }
      : {}),
    recovery:
      kind === 'stale-approval'
        ? 'Keep the stale run unapproved. Recheck its head and job, then cancel only the verified stale waiting run.'
        : 'Recheck the current PR head. If either workflow still has no jobs, close and reopen the same PR to trigger both workflows.',
  };
}

/** One read-only scan. Missing evidence is aged by PR and head across complete polls. */
export async function inspect(api, prior = {}, now = Date.now()) {
  const opened = await pulls(api);
  const heads = {};
  const incidents = [];
  for (const pull of opened.values()) {
    const old = Object.hasOwn(prior, pull.number)
      ? prior[pull.number]
      : undefined;
    const missingSince = {};
    heads[pull.number] = { head: pull.head, missingSince };
    for (const workflow of workflows) {
      const current = await runs(
        api,
        pull,
        workflow,
        `head_sha=${pull.head}&branch=${encodeURIComponent(pull.branch)}`,
      );
      insist(current.every((run) => run.head_sha === pull.head));
      const latest = current[0];
      if (!latest) {
        const previous =
          old?.head === pull.head ? old.missingSince?.[workflow] : undefined;
        const firstSeen =
          Number.isSafeInteger(previous) && previous >= 0 && previous <= now
            ? previous
            : now;
        missingSince[workflow] = firstSeen;
        if (now - firstSeen >= graceMs)
          incidents.push(incident(pull, 'missing-run', workflow));
      } else if (
        latest?.status === 'completed' &&
        latest.conclusion === 'startup_failure'
      ) {
        if ((await jobs(api, latest)).length === 0)
          incidents.push(
            incident(pull, 'zero-job-startup-failure', workflow, latest),
          );
      }
    }
    const waiting = await runs(
      api,
      pull,
      salesforce,
      `branch=${encodeURIComponent(pull.branch)}&status=waiting`,
    );
    for (const run of waiting) {
      insist(run.status === 'waiting' && run.conclusion === null);
      if (run.head_sha === pull.head) continue;
      const associated = await pages(api, `/commits/${run.head_sha}/pulls`);
      const matching = associated.filter(
        (row) =>
          row?.number === pull.number &&
          row.state === 'open' &&
          row.base?.ref === 'main' &&
          row.base.repo?.full_name === repository &&
          row.head?.ref === pull.branch &&
          row.head.repo?.full_name === repository,
      );
      insist(matching.length <= 1);
      if (matching.length !== 1) continue;
      const candidates = (await jobs(api, run)).filter(
        (job) => job.name === apexJob,
      );
      insist(candidates.length === 1);
      const job = candidates[0];
      if (
        job?.status === 'waiting' &&
        job.conclusion === null &&
        (job.runner_id === null || job.runner_id === 0) &&
        (job.runner_name === null || job.runner_name === '') &&
        Array.isArray(job.steps) &&
        job.steps.length === 0
      ) {
        incidents.push(incident(pull, 'stale-approval', salesforce, run));
      }
    }
  }
  const latest = await pulls(api);
  insist(
    latest.size === opened.size &&
      [...opened].every(
        ([number, pull]) =>
          latest.get(number)?.head === pull.head &&
          latest.get(number)?.branch === pull.branch,
      ),
  );
  return { heads, incidents };
}

/** Unknown evidence or an alert delivery error must never refresh the heartbeat. */
export async function poll({
  api,
  prior,
  now,
  save,
  sendIncidents,
  heartbeat,
}) {
  const result = await inspect(api, prior, now);
  await save(result.heads);
  await sendIncidents(result.incidents);
  await heartbeat();
  return result;
}

async function json(response) {
  if (!response.ok || !response.body) throw new Error('GitHub read failed');
  const buffers = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > 4_000_000) throw new Error('GitHub payload exceeds bound');
    buffers.push(chunk);
  }
  return JSON.parse(Buffer.concat(buffers).toString('utf8'));
}

function pushUrl(value) {
  const url = new URL(value);
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.hash ||
    url.search ||
    !/^\/api\/push\/[A-Za-z0-9_-]{8,120}$/.test(url.pathname)
  )
    throw new Error('Invalid monitor endpoint');
  return url;
}

function signal(deadline) {
  return AbortSignal.any([deadline, AbortSignal.timeout(8_000)]);
}

async function main() {
  const state = process.env.KUSANYA_CI_WATCH_STATE;
  if (!state || !isAbsolute(state))
    throw new Error('Missing absolute monitor state path');
  const alert = pushUrl(process.env.KUSANYA_CI_WATCH_ALERT_URL);
  const live = pushUrl(process.env.KUSANYA_CI_WATCH_HEARTBEAT_URL);
  if (alert.pathname === live.pathname)
    throw new Error('Monitor channels must differ');
  const deadline = AbortSignal.timeout(45_000);
  const token = process.env.KUSANYA_CI_WATCH_READ_TOKEN;
  const api = async (path) =>
    await json(
      await fetch(`https://api.github.com${path}`, {
        method: 'GET',
        redirect: 'error',
        signal: signal(deadline),
        headers: {
          accept: 'application/vnd.github+json',
          'user-agent': 'kusanya-ci-watch',
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
      }),
    );
  let prior = {};
  try {
    const saved = await readFile(state);
    if (saved.length > 30_000) throw new Error('Monitor state exceeds bound');
    prior = JSON.parse(saved);
    if (!prior || typeof prior !== 'object' || Array.isArray(prior))
      throw new Error('Invalid monitor state');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const send = async (endpoint, status, msg) => {
    const url = new URL(endpoint);
    url.searchParams.set('status', status);
    url.searchParams.set('msg', msg);
    const response = await fetch(url, {
      method: 'GET',
      redirect: 'error',
      signal: signal(deadline),
    });
    if (!response.ok || (await json(response)).ok !== true)
      throw new Error('Monitor delivery failed');
  };
  const result = await poll({
    api,
    prior,
    now: Date.now(),
    async save(heads) {
      await writeFile(`${state}.next`, JSON.stringify(heads), { mode: 0o600 });
      await rename(`${state}.next`, state);
    },
    async sendIncidents(incidents) {
      for (const finding of incidents)
        process.stdout.write(`${JSON.stringify(finding)}\n`);
      const first = incidents[0];
      const message = first
        ? `${incidents.length} CI watch alert(s). ${first.kind} at ${first.pullUrl} ${first.head.slice(0, 12)}${first.runUrl ? ` ${first.runUrl}` : ''}. ${first.recovery} See host journal for all alerts.`
        : 'Complete GitHub scan. No CI startup or stale approval alerts.';
      await send(alert, first ? 'down' : 'up', message);
    },
    heartbeat: async () =>
      await send(live, 'up', 'Complete GitHub scan and incident delivery.'),
  });
  process.stdout.write(
    `CI watch completed with ${result.incidents.length} incident(s).\n`,
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
)
  main().catch(() => {
    process.stderr.write(
      'CI watch incomplete. No heartbeat was sent. Check host configuration and GitHub API health.\n',
    );
    process.exitCode = 2;
  });
