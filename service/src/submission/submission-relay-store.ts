/** Durable, tenant-scoped raw-submission queue; it performs no Salesforce I/O. */
import { createHash, randomUUID } from 'node:crypto';
import { types } from 'node:util';
import type { QueryExecutor } from '../tenant/connection-store.js';
import { normalizeSalesforceOrgId } from '../tenant/connection-store.js';
import { decodeSubmissionXml } from './submission-xml.js';

const tenantIdPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const salesforceIdPattern = /^[A-Za-z0-9]{15}(?:[A-Za-z0-9]{3})?$/;
const failureCodePattern = /^[A-Z][A-Z0-9_]{0,63}$/;

export type SubmissionRelayFailureCode =
  | 'SUBMISSION_RELAY_INPUT'
  | 'SUBMISSION_RELAY_ADMISSION'
  | 'SUBMISSION_RELAY_CONFLICT'
  | 'SUBMISSION_RELAY_STATE'
  | 'SUBMISSION_RELAY_STORAGE';

export class SubmissionRelayError extends Error {
  constructor(readonly code: SubmissionRelayFailureCode) {
    super(code);
    this.name = 'SubmissionRelayError';
  }
}

export interface EnqueueSubmissionInput {
  readonly tenantId: string;
  readonly salesforceOrgId: string;
  readonly formVersionId: string;
  readonly channel: 'phone' | 'web';
  readonly rawXml: Uint8Array;
}

export interface EnqueueSubmissionResult {
  readonly relayId: string;
  readonly instanceId: string;
  readonly duplicate: boolean;
  readonly state: 'queued' | 'dispatching' | 'committed' | 'dead';
}

export interface ClaimedSubmission {
  readonly relayId: string;
  readonly tenantId: string;
  readonly salesforceOrgId: string;
  readonly authorizationOrigin: string;
  readonly namespacePrefix: string;
  readonly formVersionId: string;
  readonly instanceId: string;
  readonly channel: 'phone' | 'web';
  readonly rawXml: Uint8Array;
  readonly xmlSha256: string;
  readonly attempt: number;
}

interface RelayRow {
  relay_id: unknown;
  tenant_id: unknown;
  salesforce_org_id: unknown;
  authorization_origin?: unknown;
  namespace_prefix?: unknown;
  form_version_id: unknown;
  instance_id: unknown;
  channel: unknown;
  raw_xml?: unknown;
  xml_sha256: unknown;
  state: unknown;
  attempts: unknown;
}

function fail(code: SubmissionRelayFailureCode): never {
  throw new SubmissionRelayError(code);
}

function storageCode(error: unknown): SubmissionRelayFailureCode {
  if (error === null || typeof error !== 'object' || types.isProxy(error))
    return 'SUBMISSION_RELAY_STORAGE';
  const descriptor = Object.getOwnPropertyDescriptor(error, 'code');
  if (!descriptor || !Object.hasOwn(descriptor, 'value'))
    return 'SUBMISSION_RELAY_STORAGE';
  if (descriptor.value === '23505') return 'SUBMISSION_RELAY_CONFLICT';
  if (descriptor.value === 'KS001') return 'SUBMISSION_RELAY_ADMISSION';
  return 'SUBMISSION_RELAY_STORAGE';
}

function checkedTenantId(value: unknown): string {
  if (typeof value !== 'string' || !tenantIdPattern.test(value))
    fail('SUBMISSION_RELAY_INPUT');
  return value;
}

function checkedRelayId(value: unknown): string {
  if (typeof value !== 'string' || !tenantIdPattern.test(value))
    fail('SUBMISSION_RELAY_INPUT');
  return value;
}

function salesforceChecksum(id: string): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ012345';
  let suffix = '';
  for (let group = 0; group < 3; group++) {
    let bits = 0;
    for (let index = 0; index < 5; index++) {
      const character = id[group * 5 + index]!;
      if (character >= 'A' && character <= 'Z') bits |= 1 << index;
    }
    suffix += alphabet[bits]!;
  }
  return suffix;
}

function checkedRecordId(value: unknown): string {
  if (typeof value !== 'string' || !salesforceIdPattern.test(value))
    fail('SUBMISSION_RELAY_INPUT');
  const first = value.slice(0, 15);
  const normalized = first + salesforceChecksum(first);
  if (value.length === 18 && value !== normalized)
    fail('SUBMISSION_RELAY_INPUT');
  return normalized;
}

function checkedLimit(value: unknown): number {
  if (
    !Number.isInteger(value) ||
    (value as number) < 1 ||
    (value as number) > 200
  )
    fail('SUBMISSION_RELAY_INPUT');
  return value as number;
}

function checkedLeaseTimeout(value: unknown): number {
  if (
    !Number.isSafeInteger(value) ||
    (value as number) < 1_001 ||
    (value as number) > 3_600_000
  )
    fail('SUBMISSION_RELAY_INPUT');
  return value as number;
}

function checkedAttempt(value: unknown): number {
  if (
    !Number.isInteger(value) ||
    (value as number) < 1 ||
    (value as number) > 100
  )
    fail('SUBMISSION_RELAY_INPUT');
  return value as number;
}

function checkedDate(value: unknown): Date {
  if (!(value instanceof Date) || !Number.isFinite(value.getTime()))
    fail('SUBMISSION_RELAY_INPUT');
  return new Date(value.getTime());
}

function checkedFailureCode(value: unknown): string {
  if (typeof value !== 'string' || !failureCodePattern.test(value))
    fail('SUBMISSION_RELAY_INPUT');
  return value;
}

function rowString(value: unknown): string {
  if (typeof value !== 'string') fail('SUBMISSION_RELAY_STORAGE');
  return value;
}

function rowNumber(value: unknown): number {
  const number = typeof value === 'string' ? Number(value) : value;
  if (!Number.isInteger(number)) fail('SUBMISSION_RELAY_STORAGE');
  return number as number;
}

function rowState(value: unknown): EnqueueSubmissionResult['state'] {
  if (!['queued', 'dispatching', 'committed', 'dead'].includes(String(value)))
    fail('SUBMISSION_RELAY_STORAGE');
  return value as EnqueueSubmissionResult['state'];
}

function rowChannel(value: unknown): 'phone' | 'web' {
  if (value !== 'phone' && value !== 'web') fail('SUBMISSION_RELAY_STORAGE');
  return value;
}

function rowSalesforceOrigin(value: unknown): string {
  if (typeof value !== 'string' || value.length > 2048)
    fail('SUBMISSION_RELAY_STORAGE');
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    fail('SUBMISSION_RELAY_STORAGE');
  }
  if (
    parsed.protocol !== 'https:' ||
    parsed.origin !== value ||
    parsed.username !== '' ||
    parsed.password !== '' ||
    parsed.port !== '' ||
    !parsed.hostname.endsWith('.salesforce.com')
  )
    fail('SUBMISSION_RELAY_STORAGE');
  return parsed.origin;
}

function rowNamespacePrefix(value: unknown): string {
  if (typeof value !== 'string' || !/^(?:|[a-z][a-z0-9]{0,14}__)$/.test(value))
    fail('SUBMISSION_RELAY_STORAGE');
  return value;
}

function bytes(value: unknown): Uint8Array {
  if (value instanceof Uint8Array) return new Uint8Array(value);
  fail('SUBMISSION_RELAY_STORAGE');
}

export class SubmissionRelayStore {
  /** Discover due tenants without reading credentials or submission bodies. */
  async dueTenants(
    after: string | null,
    limitValue: number,
    leaseTimeoutValue: number,
  ): Promise<readonly string[]> {
    const cursor = after === null ? null : checkedTenantId(after);
    const limit = checkedLimit(limitValue);
    const leaseTimeout = checkedLeaseTimeout(leaseTimeoutValue);
    try {
      const result = await this.database.query<{ tenant_id: unknown }>(
        `SELECT tenant.tenant_id
         FROM tenant_administrator_tenants AS tenant
         WHERE ($1::uuid IS NULL OR tenant.tenant_id > $1::uuid)
           AND EXISTS (
             SELECT 1 FROM tenant_submission_relays AS relay
             WHERE relay.tenant_id = tenant.tenant_id AND (
               (relay.state = 'dispatching'
                AND relay.updated_at <= clock_timestamp() - $3::int * interval '1 millisecond')
               OR (relay.state = 'queued' AND (
                 relay.attempts >= 100 OR (
                   (relay.next_attempt_at IS NULL OR relay.next_attempt_at <= clock_timestamp())
                   AND tenant.salesforce_connection_state = 'connected'
                   AND relay.salesforce_org_id = tenant.expected_salesforce_org_id
                   AND EXISTS (
                     SELECT 1 FROM tenant_connections AS connection
                     WHERE connection.tenant_id = tenant.tenant_id
                       AND connection.salesforce_org_id = tenant.expected_salesforce_org_id
                       AND connection.authorization_origin = tenant.authorization_origin
                       AND connection.namespace_prefix = tenant.namespace_prefix
                   )
                 ))
               )
             )
           )
         ORDER BY tenant.tenant_id
         LIMIT $2`,
        [cursor, limit, leaseTimeout],
      );
      if (result.rowCount !== result.rows.length || result.rows.length > limit)
        fail('SUBMISSION_RELAY_STORAGE');
      return Object.freeze(
        result.rows.map((row) => checkedTenantId(row.tenant_id)),
      );
    } catch (error) {
      fail(storageCode(error));
    }
  }

  constructor(private readonly database: QueryExecutor) {}

  async enqueue(
    value: EnqueueSubmissionInput,
  ): Promise<EnqueueSubmissionResult> {
    if (
      value === null ||
      typeof value !== 'object' ||
      types.isProxy(value) ||
      Object.getPrototypeOf(value) !== Object.prototype
    )
      fail('SUBMISSION_RELAY_INPUT');
    const descriptors = Object.getOwnPropertyDescriptors(value);
    if (
      Object.keys(descriptors).sort().join(',') !==
        ['channel', 'formVersionId', 'rawXml', 'salesforceOrgId', 'tenantId']
          .sort()
          .join(',') ||
      Object.values(descriptors).some(
        (descriptor) => !Object.hasOwn(descriptor, 'value'),
      )
    )
      fail('SUBMISSION_RELAY_INPUT');
    const tenantId = checkedTenantId(value.tenantId);
    let salesforceOrgId: string;
    try {
      salesforceOrgId = normalizeSalesforceOrgId(value.salesforceOrgId);
    } catch {
      fail('SUBMISSION_RELAY_INPUT');
    }
    const formVersionId = checkedRecordId(value.formVersionId);
    if (value.channel !== 'phone' && value.channel !== 'web')
      fail('SUBMISSION_RELAY_INPUT');
    const identity = decodeSubmissionXml(value.rawXml);
    const digest = createHash('sha256').update(identity.bytes).digest('hex');
    const relayId = randomUUID();
    let inserted;
    try {
      inserted = await this.database.query<RelayRow>(
        `INSERT INTO tenant_submission_relays
           (relay_id, tenant_id, salesforce_org_id, form_version_id,
            form_key, form_version, instance_id, channel, raw_xml,
            xml_sha256, state, attempts)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'queued', 0)
         ON CONFLICT (tenant_id, instance_id) DO NOTHING
         RETURNING relay_id, tenant_id, salesforce_org_id, form_version_id,
                   instance_id, channel, xml_sha256, state, attempts`,
        [
          relayId,
          tenantId,
          salesforceOrgId,
          formVersionId,
          identity.formKey,
          identity.formVersion,
          identity.instanceId,
          value.channel,
          Buffer.from(identity.bytes),
          digest,
        ],
      );
    } catch (error) {
      fail(storageCode(error));
    }
    if (inserted.rowCount === 1 && inserted.rows.length === 1) {
      return Object.freeze({
        relayId: rowString(inserted.rows[0]!.relay_id),
        instanceId: rowString(inserted.rows[0]!.instance_id),
        duplicate: false,
        state: rowState(inserted.rows[0]!.state),
      });
    }
    if (inserted.rowCount !== 0 || inserted.rows.length !== 0)
      fail('SUBMISSION_RELAY_STORAGE');
    let existing;
    try {
      existing = await this.database.query<RelayRow>(
        `SELECT relay_id, tenant_id, salesforce_org_id, form_version_id,
                instance_id, channel, xml_sha256, state, attempts
         FROM tenant_submission_relays
         WHERE tenant_id = $1 AND instance_id = $2`,
        [tenantId, identity.instanceId],
      );
    } catch (error) {
      fail(storageCode(error));
    }
    if (existing.rowCount !== 1 || existing.rows.length !== 1)
      fail('SUBMISSION_RELAY_STORAGE');
    const row = existing.rows[0]!;
    if (
      rowString(row.salesforce_org_id).trim() !== salesforceOrgId ||
      rowString(row.form_version_id).trim() !== formVersionId ||
      rowString(row.channel) !== value.channel ||
      rowString(row.xml_sha256).trim() !== digest
    )
      fail('SUBMISSION_RELAY_CONFLICT');
    return Object.freeze({
      relayId: rowString(row.relay_id),
      instanceId: rowString(row.instance_id),
      duplicate: true,
      state: rowState(row.state),
    });
  }

  async claimBatch(
    tenantIdValue: string,
    limitValue: number,
    nowValue: Date,
  ): Promise<readonly ClaimedSubmission[]> {
    const tenantId = checkedTenantId(tenantIdValue);
    const limit = checkedLimit(limitValue);
    const now = checkedDate(nowValue);
    let result;
    try {
      result = await this.database.query<RelayRow>(
        `WITH exhausted AS (
           UPDATE tenant_submission_relays
           SET state = 'dead', failure_code = 'ATTEMPT_LIMIT_EXHAUSTED',
               next_attempt_at = NULL, updated_at = clock_timestamp()
           WHERE tenant_id = $1 AND state = 'queued' AND attempts >= 100
           RETURNING relay_id
         ), candidates AS (
           SELECT relay.relay_id, relay.received_at, relay.attempts,
                  4 * ((octet_length(relay.raw_xml) + 2) / 3) + 512 AS wire_bytes
           FROM tenant_submission_relays AS relay
           JOIN tenant_administrator_tenants AS tenant
             ON tenant.tenant_id = relay.tenant_id
            AND tenant.expected_salesforce_org_id = relay.salesforce_org_id
            AND tenant.salesforce_connection_state = 'connected'
           JOIN tenant_connections AS connection
             ON connection.tenant_id = tenant.tenant_id
            AND connection.salesforce_org_id = tenant.expected_salesforce_org_id
            AND connection.authorization_origin = tenant.authorization_origin
            AND connection.namespace_prefix = tenant.namespace_prefix
           WHERE relay.tenant_id = $1 AND relay.state = 'queued'
             AND relay.attempts < 100
             AND (relay.next_attempt_at IS NULL OR relay.next_attempt_at <= $2)
           ORDER BY relay.received_at, relay.relay_id
           FOR UPDATE OF relay SKIP LOCKED
           LIMIT $3
         ), sized AS (
           SELECT relay_id, attempts,
                  first_value(attempts) OVER batch_order AS first_attempts,
                  row_number() OVER batch_order AS position,
                  sum(wire_bytes) OVER batch_order AS bytes
           FROM candidates
           WINDOW batch_order AS (ORDER BY received_at, relay_id)
         )
         UPDATE tenant_submission_relays AS relay
         SET state = 'dispatching', attempts = relay.attempts + 1,
             failure_code = NULL, next_attempt_at = NULL,
             updated_at = clock_timestamp()
         FROM sized
         WHERE relay.relay_id = sized.relay_id
           AND sized.bytes <= 1499900
           AND sized.attempts = sized.first_attempts
           AND (sized.first_attempts < 2 OR sized.position = 1)
         RETURNING relay.relay_id, relay.tenant_id,
                   relay.salesforce_org_id, relay.form_version_id,
                   relay.instance_id, relay.channel, relay.raw_xml,
                   relay.xml_sha256, relay.state, relay.attempts,
                   (SELECT authorization_origin
                    FROM tenant_administrator_tenants
                    WHERE tenant_id = relay.tenant_id) AS authorization_origin,
                   (SELECT namespace_prefix
                    FROM tenant_administrator_tenants
                    WHERE tenant_id = relay.tenant_id) AS namespace_prefix`,
        [tenantId, now, limit],
      );
    } catch (error) {
      fail(storageCode(error));
    }
    if (result.rowCount !== result.rows.length)
      fail('SUBMISSION_RELAY_STORAGE');
    return Object.freeze(
      result.rows.map((row) => {
        const raw = bytes(row.raw_xml);
        const digest = createHash('sha256').update(raw).digest('hex');
        if (digest !== rowString(row.xml_sha256).trim())
          fail('SUBMISSION_RELAY_STORAGE');
        return Object.freeze({
          relayId: rowString(row.relay_id),
          tenantId: rowString(row.tenant_id),
          salesforceOrgId: rowString(row.salesforce_org_id).trim(),
          authorizationOrigin: rowSalesforceOrigin(row.authorization_origin),
          namespacePrefix: rowNamespacePrefix(row.namespace_prefix),
          formVersionId: rowString(row.form_version_id).trim(),
          instanceId: rowString(row.instance_id),
          channel: rowChannel(row.channel),
          rawXml: new Uint8Array(raw),
          xmlSha256: digest,
          attempt: rowNumber(row.attempts),
        });
      }),
    );
  }

  async markCommitted(
    tenantIdValue: string,
    relayId: string,
    attemptValue: number,
  ): Promise<void> {
    await this.transition(
      `UPDATE tenant_submission_relays
       SET state = 'committed', acknowledged_at = clock_timestamp(),
           failure_code = NULL, next_attempt_at = NULL
       WHERE tenant_id = $1 AND relay_id = $2 AND state = 'dispatching'
         AND attempts = $3`,
      [
        checkedTenantId(tenantIdValue),
        checkedRelayId(relayId),
        checkedAttempt(attemptValue),
      ],
    );
  }

  async markFailed(
    tenantIdValue: string,
    relayIdValue: string,
    attemptValue: number,
    failureCodeValue: string,
    retryAt?: Date,
  ): Promise<void> {
    const tenantId = checkedTenantId(tenantIdValue);
    const relayId = checkedRelayId(relayIdValue);
    const attempt = checkedAttempt(attemptValue);
    const failureCode = checkedFailureCode(failureCodeValue);
    if (retryAt === undefined) {
      await this.transition(
        `UPDATE tenant_submission_relays
         SET state = 'dead', failure_code = $3, next_attempt_at = NULL
         WHERE tenant_id = $1 AND relay_id = $2 AND state = 'dispatching'
           AND attempts = $4`,
        [tenantId, relayId, failureCode, attempt],
      );
      return;
    }
    if (attempt >= 100) {
      await this.transition(
        `UPDATE tenant_submission_relays
         SET state = 'dead', failure_code = $4,
             next_attempt_at = NULL
         WHERE tenant_id = $1 AND relay_id = $2 AND state = 'dispatching'
           AND attempts = $3`,
        [tenantId, relayId, attempt, failureCode],
      );
      return;
    }
    const next = checkedDate(retryAt);
    await this.transition(
      `UPDATE tenant_submission_relays
       SET state = 'queued', failure_code = $4, next_attempt_at = $3
       WHERE tenant_id = $1 AND relay_id = $2 AND state = 'dispatching'
         AND attempts = $5`,
      [tenantId, relayId, next, failureCode, attempt],
    );
  }

  async recoverStale(
    tenantIdValue: string,
    leaseTimeoutMsValue: number,
    limitValue: number,
  ): Promise<readonly string[]> {
    const tenantId = checkedTenantId(tenantIdValue);
    const leaseTimeoutMs = checkedLeaseTimeout(leaseTimeoutMsValue);
    const limit = checkedLimit(limitValue);
    let result;
    try {
      result = await this.database.query<{ relay_id: unknown }>(
        `WITH stale AS (
           SELECT relay_id
           FROM tenant_submission_relays
           WHERE tenant_id = $1 AND state = 'dispatching'
             AND updated_at <= clock_timestamp()
               - ($2::bigint * interval '1 millisecond')
           ORDER BY updated_at, relay_id
           FOR UPDATE SKIP LOCKED
           LIMIT $3
         )
         UPDATE tenant_submission_relays AS relay
         SET state = CASE WHEN relay.attempts >= 100 THEN 'dead' ELSE 'queued' END,
             failure_code = CASE WHEN relay.attempts >= 100
               THEN 'ATTEMPT_LIMIT_EXHAUSTED' ELSE 'DISPATCH_LEASE_EXPIRED' END,
             next_attempt_at = CASE WHEN relay.attempts >= 100
               THEN NULL ELSE clock_timestamp() END
         FROM stale
         WHERE relay.tenant_id = $1 AND relay.relay_id = stale.relay_id
           AND relay.state = 'dispatching'
         RETURNING relay.relay_id`,
        [tenantId, leaseTimeoutMs, limit],
      );
    } catch (error) {
      fail(storageCode(error));
    }
    if (result.rowCount !== result.rows.length)
      fail('SUBMISSION_RELAY_STORAGE');
    return Object.freeze(
      result.rows.map((row) => checkedRelayId(row.relay_id)),
    );
  }

  private async transition(text: string, values: unknown[]): Promise<void> {
    try {
      const result = await this.database.query(text, values);
      if (result.rowCount !== 1 || result.rows.length !== 0)
        fail('SUBMISSION_RELAY_STATE');
    } catch (error) {
      if (error instanceof SubmissionRelayError) throw error;
      fail(storageCode(error));
    }
  }
}
