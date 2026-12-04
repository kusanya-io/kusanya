import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startSubmissionScheduler } from '../../src/submission/submission-scheduler.js';

void test('submission scheduler pages tenants, isolates a refused scan, and stops in flight', async () => {
  const tenants = [1, 2, 3, 4, 5].map(
    (value) => `10000000-0000-4000-8000-00000000000${value}`,
  );
  const scanned: (string | null)[] = [];
  const processed: string[] = [];
  let failures = 0;
  const scheduler = startSubmissionScheduler(
    {
      async dueTenants(cursor, limit, lease) {
        assert.equal(limit, 4);
        assert.equal(lease, 90_000);
        scanned.push(cursor);
        return cursor === null ? tenants.slice(0, 4) : tenants.slice(4);
      },
      async recoverStale(tenant) {
        if (tenant === tenants[0]) throw new Error('storage error');
        return [];
      },
      async claimBatch(tenant) {
        processed.push(tenant);
        return [];
      },
      markCommitted: async () => assert.fail('unexpected commit'),
      markFailed: async () => assert.fail('unexpected failure'),
    },
    { withRefreshLock: async () => assert.fail('unexpected credential load') },
    {
      clientId: 'synthetic',
      clientSecret: 'synthetic',
      refreshTimeoutMs: 100,
      dispatchTimeoutMs: 100,
      leaseTimeoutMs: 90_000,
      retryDelayMs: 1_000,
      batchLimit: 200,
    },
    async () => assert.fail('unexpected delivery'),
    () => failures++,
  );
  try {
    await Promise.all([scheduler.runNow(), scheduler.runNow()]);
    assert.deepEqual(scanned, [null]);
    assert.deepEqual(processed, tenants.slice(1, 4));
    assert.equal(failures, 1);
    await scheduler.runNow();
    assert.deepEqual(scanned, [null, tenants[3]]);
    assert.deepEqual(processed, tenants.slice(1));
    await Promise.all([scheduler.runNow(), scheduler.stop()]);
    assert.deepEqual(scanned, [null, tenants[3], null]);
    assert.deepEqual(processed, tenants.slice(1));
    await scheduler.runNow();
    assert.equal(scanned.length, 3);
  } finally {
    await scheduler.stop();
  }
});
