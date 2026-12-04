import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { createPostgresPool, createQueryExecutor } from '../../src/database.js';
import { readConfig } from '../../src/config.js';
import { applyMigrations } from '../../src/migrations.js';
import { dispatchTenantSubmissionBatch } from '../../src/submission/submission-dispatcher.js';
import {
  SubmissionRelayError,
  SubmissionRelayStore,
} from '../../src/submission/submission-relay-store.js';
import {
  normalizeSalesforceOrgId,
  TenantConnectionStore,
} from '../../src/tenant/connection-store.js';
import { createTenantCredentialVault } from '../../src/tenant/credential-vault.js';

const databaseUrl = process.env.DATABASE_URL;
const databaseRequired = process.env.REQUIRE_DATABASE_TESTS === 'true';

const instanceId = 'uuid:123e4567-e89b-12d3-a456-426614174000';
const xml = (answer: string, id = instanceId) =>
  `<data id="phase2_probe" version="1"><answer>${answer}</answer>` +
  `<meta><instanceID>${id}</instanceID></meta></data>`;
const bytes = (value: string) => new TextEncoder().encode(value);

void test(
  'submission relays are durable, idempotent, tenant-scoped and one-way in PostgreSQL',
  {
    timeout: 20_000,
    skip:
      !databaseUrl && !databaseRequired
        ? 'Set DATABASE_URL to a disposable PostgreSQL 17 database'
        : false,
  },
  async (context) => {
    assert.ok(databaseUrl);
    const config = readConfig({
      ...process.env,
      NODE_ENV: 'test',
      DATABASE_URL: databaseUrl,
    });
    const pool = createPostgresPool(config, () => {});
    const tenantId = randomUUID();
    const otherTenantId = randomUUID();
    const orgId = normalizeSalesforceOrgId(
      `00D${randomUUID().replaceAll('-', '').slice(0, 12)}`,
    );
    const otherOrgId = normalizeSalesforceOrgId(
      `00D${randomUUID().replaceAll('-', '').slice(0, 12)}`,
    );
    const formVersionId = `a2h${randomUUID().replaceAll('-', '').slice(0, 12)}`;
    const otherFormVersionId = `a2h${randomUUID().replaceAll('-', '').slice(0, 12)}`;
    context.after(async () => {
      await pool.query(
        `DELETE FROM tenant_submission_relays WHERE tenant_id = ANY($1::uuid[])`,
        [[tenantId, otherTenantId]],
      );
      await pool.query(
        `DELETE FROM tenant_connections WHERE tenant_id = ANY($1::uuid[])`,
        [[tenantId, otherTenantId]],
      );
      await pool.query(
        `DELETE FROM tenant_administrator_tenants
         WHERE tenant_id = ANY($1::uuid[])`,
        [[tenantId, otherTenantId]],
      );
      await pool.end();
    });
    await applyMigrations(pool);
    for (const [tenant, org] of [
      [tenantId, orgId],
      [otherTenantId, otherOrgId],
    ]) {
      await pool.query(
        `INSERT INTO tenant_administrator_tenants
           (tenant_id, expected_salesforce_org_id, authorization_origin,
            namespace_prefix, salesforce_connection_state)
         VALUES ($1, $2, 'https://login.salesforce.com', 'ksny__', 'connected')`,
        [tenant, org],
      );
      await pool.query(
        `INSERT INTO tenant_connections
           (tenant_id, salesforce_org_id, authorization_origin, instance_origin,
            namespace_prefix, credential_schema_version, credential_key_id,
            credential_nonce, credential_ciphertext, credential_tag)
         VALUES ($1, $2, 'https://login.salesforce.com',
                 'https://tenant.my.salesforce.com', 'ksny__', 1,
                 'test-key', 'bm9uY2U=', 'Y2lwaGVydGV4dA==', 'dGFn')`,
        [tenant, org],
      );
    }

    const store = new SubmissionRelayStore(createQueryExecutor(pool));
    await assert.rejects(
      store.enqueue({
        tenantId,
        salesforceOrgId: otherOrgId,
        formVersionId,
        channel: 'phone',
        rawXml: bytes(
          xml('wrong-org', 'uuid:123e4567-e89b-12d3-a456-426614174099'),
        ),
      }),
      (error: unknown) =>
        error instanceof SubmissionRelayError &&
        error.code === 'SUBMISSION_RELAY_ADMISSION',
    );
    const first = await store.enqueue({
      tenantId,
      salesforceOrgId: orgId,
      formVersionId,
      channel: 'phone',
      rawXml: bytes(xml('yes')),
    });
    assert.equal(first.duplicate, false);
    const duplicate = await store.enqueue({
      tenantId,
      salesforceOrgId: orgId,
      formVersionId,
      channel: 'phone',
      rawXml: bytes(xml('yes')),
    });
    assert.equal(duplicate.duplicate, true);
    assert.equal(duplicate.relayId, first.relayId);
    await assert.rejects(
      store.enqueue({
        tenantId,
        salesforceOrgId: orgId,
        formVersionId,
        channel: 'phone',
        rawXml: bytes(xml('changed')),
      }),
      (error: unknown) =>
        error instanceof SubmissionRelayError &&
        error.code === 'SUBMISSION_RELAY_CONFLICT',
    );
    const other = await store.enqueue({
      tenantId: otherTenantId,
      salesforceOrgId: otherOrgId,
      formVersionId: otherFormVersionId,
      channel: 'phone',
      rawXml: bytes(xml('yes')),
    });
    assert.notEqual(other.relayId, first.relayId);
    const orderedTenants = [tenantId, otherTenantId].sort();
    assert.deepEqual(await store.dueTenants(null, 1, 90_000), [
      orderedTenants[0],
    ]);
    assert.deepEqual(await store.dueTenants(orderedTenants[0]!, 1, 90_000), [
      orderedTenants[1],
    ]);

    await pool.query(
      `UPDATE tenant_administrator_tenants
       SET salesforce_connection_state = 'disconnected'
       WHERE tenant_id = $1`,
      [tenantId],
    );
    assert.deepEqual(await store.claimBatch(tenantId, 200, new Date()), []);
    assert.deepEqual(await store.dueTenants(null, 4, 90_000), [otherTenantId]);
    await pool.query(
      `UPDATE tenant_administrator_tenants
       SET salesforce_connection_state = 'connected'
       WHERE tenant_id = $1`,
      [tenantId],
    );
    const claimed = await store.claimBatch(tenantId, 200, new Date());
    assert.equal(claimed.length, 1);
    assert.equal(claimed[0]!.relayId, first.relayId);
    assert.deepEqual(claimed[0]!.rawXml, bytes(xml('yes')));
    assert.deepEqual(await store.claimBatch(tenantId, 200, new Date()), []);
    assert.equal(
      (await store.claimBatch(otherTenantId, 200, new Date()))[0]!.relayId,
      other.relayId,
    );

    await store.markFailed(
      tenantId,
      first.relayId,
      claimed[0]!.attempt,
      'SALESFORCE_UNAVAILABLE',
      new Date(Date.now() - 1_000),
    );
    const retried = await store.claimBatch(tenantId, 1, new Date());
    assert.equal(retried[0]!.attempt, 2);
    await store.markCommitted(tenantId, first.relayId, retried[0]!.attempt);
    await store.markFailed(otherTenantId, other.relayId, 1, 'MAPPING_REFUSED');

    const states = await pool.query<{
      tenant_id: string;
      state: string;
      attempts: number;
      has_ack: boolean;
    }>(
      `SELECT tenant_id, state, attempts, acknowledged_at IS NOT NULL AS has_ack
       FROM tenant_submission_relays
       WHERE tenant_id = ANY($1::uuid[])
       ORDER BY tenant_id`,
      [[tenantId, otherTenantId]],
    );
    assert.deepEqual(
      states.rows.map((row) => [row.state, row.attempts, row.has_ack]).sort(),
      [
        ['committed', 2, true],
        ['dead', 1, false],
      ],
    );

    const leased = await store.enqueue({
      tenantId,
      salesforceOrgId: orgId,
      formVersionId,
      channel: 'phone',
      rawXml: bytes(xml('leased', 'uuid:123e4567-e89b-12d3-a456-426614174080')),
    });
    const leasedClaim = (await store.claimBatch(tenantId, 1, new Date()))[0]!;
    assert.equal(leasedClaim.relayId, leased.relayId);
    await new Promise((resolve) => setTimeout(resolve, 1_100));
    assert.deepEqual(await store.dueTenants(null, 4, 1_001), [tenantId]);
    assert.deepEqual(await store.recoverStale(tenantId, 1_001, 10), [
      leased.relayId,
    ]);
    await assert.rejects(
      store.markCommitted(tenantId, leased.relayId, leasedClaim.attempt),
      /SUBMISSION_RELAY_STATE/,
    );
    const reclaimed = (await store.claimBatch(tenantId, 1, new Date()))[0]!;
    assert.equal(reclaimed.attempt, leasedClaim.attempt + 1);
    await assert.rejects(
      store.markCommitted(tenantId, leased.relayId, leasedClaim.attempt),
      /SUBMISSION_RELAY_STATE/,
    );
    await store.markCommitted(tenantId, leased.relayId, reclaimed.attempt);

    const exhaustedInstance = 'uuid:123e4567-e89b-12d3-a456-426614174090';
    const healthyInstance = 'uuid:123e4567-e89b-12d3-a456-426614174091';
    const exhausted = await store.enqueue({
      tenantId,
      salesforceOrgId: orgId,
      formVersionId,
      channel: 'phone',
      rawXml: bytes(xml('exhausted', exhaustedInstance)),
    });
    for (let attempt = 1; attempt <= 100; attempt++) {
      const batch = await store.claimBatch(tenantId, 1, new Date());
      assert.equal(batch.length, 1);
      assert.equal(batch[0]!.relayId, exhausted.relayId);
      assert.equal(batch[0]!.attempt, attempt);
      await store.markFailed(
        tenantId,
        exhausted.relayId,
        batch[0]!.attempt,
        'SALESFORCE_UNAVAILABLE',
        new Date(Date.now() - 1_000),
      );
    }
    const healthy = await store.enqueue({
      tenantId,
      salesforceOrgId: orgId,
      formVersionId,
      channel: 'phone',
      rawXml: bytes(xml('healthy', healthyInstance)),
    });
    const afterExhaustion = await store.claimBatch(tenantId, 200, new Date());
    assert.deepEqual(
      afterExhaustion.map((row) => row.relayId),
      [healthy.relayId],
    );
    const retired = await pool.query<{
      state: string;
      attempts: number;
      failure_code: string;
    }>(
      `SELECT state, attempts, failure_code
       FROM tenant_submission_relays
       WHERE tenant_id = $1 AND relay_id = $2`,
      [tenantId, exhausted.relayId],
    );
    assert.deepEqual(retired.rows, [
      {
        state: 'dead',
        attempts: 100,
        failure_code: 'SALESFORCE_UNAVAILABLE',
      },
    ]);
    await store.markCommitted(
      tenantId,
      healthy.relayId,
      afterExhaustion[0]!.attempt,
    );

    const largeRows = [];
    for (const suffix of ['096', '097']) {
      largeRows.push(
        await store.enqueue({
          tenantId,
          salesforceOrgId: orgId,
          formVersionId,
          channel: 'phone',
          rawXml: bytes(
            xml(
              'x'.repeat(575_000),
              `uuid:123e4567-e89b-12d3-a456-426614174${suffix}`,
            ),
          ),
        }),
      );
    }
    const firstLarge = await store.claimBatch(tenantId, 200, new Date());
    const secondLarge = await store.claimBatch(tenantId, 200, new Date());
    assert.equal(firstLarge.length, 1);
    assert.equal(secondLarge.length, 1);
    assert.deepEqual(
      [firstLarge[0]!.relayId, secondLarge[0]!.relayId].sort(),
      largeRows.map((row) => row.relayId).sort(),
    );
    assert.equal(secondLarge[0]!.attempt, 1);
    for (const row of [...firstLarge, ...secondLarge])
      await store.markCommitted(tenantId, row.relayId, row.attempt);

    await assert.rejects(
      pool.query(
        `INSERT INTO tenant_submission_relays
           (relay_id, tenant_id, salesforce_org_id, form_version_id,
            form_key, form_version, instance_id, channel, raw_xml,
            xml_sha256, state, attempts)
         VALUES ($1, $2, $3, $4, 'phase2_probe', 1, $5, 'phone',
                 $6, $7, 'queued', 0)`,
        [
          randomUUID(),
          tenantId,
          orgId,
          formVersionId,
          'uuid:123e4567-e89b-12d3-a456-426614174092',
          Buffer.from(xml('digest-mismatch')),
          '0'.repeat(64),
        ],
      ),
      (error: unknown) =>
        typeof error === 'object' &&
        error !== null &&
        Object.getOwnPropertyDescriptor(error, 'code')?.value === '23514',
    );

    await assert.rejects(
      pool.query(
        `UPDATE tenant_submission_relays SET raw_xml = $3
         WHERE tenant_id = $1 AND relay_id = $2`,
        [tenantId, first.relayId, Buffer.from('<changed/>')],
      ),
      (error: unknown) =>
        typeof error === 'object' &&
        error !== null &&
        Object.getOwnPropertyDescriptor(error, 'code')?.value === '23514',
    );
    await assert.rejects(
      pool.query(
        `UPDATE tenant_submission_relays SET state = 'queued',
                acknowledged_at = NULL, next_attempt_at = clock_timestamp()
         WHERE tenant_id = $1 AND relay_id = $2`,
        [tenantId, first.relayId],
      ),
      (error: unknown) =>
        typeof error === 'object' &&
        error !== null &&
        Object.getOwnPropertyDescriptor(error, 'code')?.value === '23514',
    );

    const raceRelay = await store.enqueue({
      tenantId,
      salesforceOrgId: orgId,
      formVersionId,
      channel: 'phone',
      rawXml: bytes(
        xml('disconnect-race', 'uuid:123e4567-e89b-12d3-a456-426614174093'),
      ),
    });
    const disconnect = await pool.connect();
    await disconnect.query('BEGIN');
    try {
      await disconnect.query(
        `DELETE FROM tenant_connections WHERE tenant_id = $1`,
        [tenantId],
      );
      await disconnect.query(
        `UPDATE tenant_administrator_tenants
         SET salesforce_connection_state = 'disconnected'
         WHERE tenant_id = $1`,
        [tenantId],
      );
      let deliveries = 0;
      let oauthRequests = 0;
      const dispatch = dispatchTenantSubmissionBatch(
        store,
        new TenantConnectionStore(
          createQueryExecutor(pool),
          createTenantCredentialVault({
            activeKeyId: 'relay-race',
            keys: {
              'relay-race': Buffer.alloc(32, 23).toString('base64'),
            },
          }),
        ),
        tenantId,
        {
          clientId: 'synthetic-client',
          clientSecret: 'synthetic-secret',
          refreshTimeoutMs: 1_000,
          dispatchTimeoutMs: 1_000,
          leaseTimeoutMs: 3_000,
          retryDelayMs: 1_000,
          batchLimit: 1,
        },
        async () => {
          deliveries++;
          return [];
        },
        new Date(),
        async () => {
          oauthRequests++;
          throw new Error('must not fetch after disconnect');
        },
      );
      for (let index = 0; index < 100; index++) {
        const state = await pool.query<{ state: string }>(
          `SELECT state FROM tenant_submission_relays
           WHERE tenant_id = $1 AND relay_id = $2`,
          [tenantId, raceRelay.relayId],
        );
        if (state.rows[0]?.state === 'dispatching') break;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      const inFlight = await pool.query<{ state: string }>(
        `SELECT state FROM tenant_submission_relays
         WHERE tenant_id = $1 AND relay_id = $2`,
        [tenantId, raceRelay.relayId],
      );
      assert.equal(inFlight.rows[0]?.state, 'dispatching');
      await disconnect.query('COMMIT');
      const outcome = await dispatch;
      assert.equal(outcome.retry, 1);
      assert.equal(deliveries, 0);
      assert.equal(oauthRequests, 0);
      const refused = await pool.query<{
        state: string;
        failure_code: string;
      }>(
        `SELECT state, failure_code FROM tenant_submission_relays
         WHERE tenant_id = $1 AND relay_id = $2`,
        [tenantId, raceRelay.relayId],
      );
      assert.deepEqual(refused.rows, [
        {
          state: 'queued',
          failure_code: 'CONNECTION_RECHECK_FAILED',
        },
      ]);
    } catch (error) {
      await disconnect.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      disconnect.release();
    }
  },
);
