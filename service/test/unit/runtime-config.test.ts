import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ConfigurationError } from '../../src/config.js';
import { readPublicationSurfaceRuntimeConfig } from '../../src/runtime-config.js';

const valid = {
  ADMIN_EXTERNAL_ORIGIN: 'https://kusanya.example',
  ADMIN_OIDC_ISSUER: 'https://login.microsoftonline.com/tenant-id/v2.0',
  ADMIN_OIDC_AUDIENCE: '11111111-2222-3333-4444-555555555555',
  ADMIN_OIDC_JWKS_URI:
    'https://login.microsoftonline.com/tenant-id/discovery/v2.0/keys',
  ADMIN_SESSION_SECRET: Buffer.alloc(32, 7).toString('base64'),
  ADMIN_SESSION_TTL_SECONDS: '28800',
  ADMIN_INVITATION_TTL_SECONDS: '86400',
  TENANT_CREDENTIAL_ACTIVE_KEY_ID: 'current',
  TENANT_CREDENTIAL_KEYS: `current:${Buffer.alloc(32, 8).toString('base64')}`,
  SALESFORCE_OAUTH_CLIENT_ID: 'salesforce-client',
  SALESFORCE_OAUTH_CLIENT_SECRET: 'salesforce-secret',
  SALESFORCE_OAUTH_STATE_SECRET: Buffer.alloc(32, 9).toString('base64'),
  SALESFORCE_OAUTH_TIMEOUT_MS: '10000',
  SALESFORCE_OAUTH_TRANSACTION_TTL_SECONDS: '300',
  SALESFORCE_REFRESH_TIMEOUT_MS: '10000',
  SALESFORCE_REQUEST_TIMEOUT_MS: '10000',
  SALESFORCE_PUBLICATION_TIMEOUT_MS: '120000',
  PUBLICATION_MAINTENANCE_INTERVAL_SECONDS: '3600',
  PUBLICATION_MAINTENANCE_STALE_SECONDS: '900',
  PUBLICATION_MAINTENANCE_RUN_TIMEOUT_MS: '600000',
  PUBLICATION_MAINTENANCE_MAX_ATTEMPTS: '25',
  ODK_VALIDATE_JAVA_EXECUTABLE: '/usr/bin/java',
  ODK_VALIDATE_JAR_PATH: '/opt/kusanya/ODK-Validate-v1.20.0.jar',
};

void test('mounted surface configuration is complete, bounded and immutable', () => {
  const config = readPublicationSurfaceRuntimeConfig(valid);
  assert.equal(config.externalOrigin, valid.ADMIN_EXTERNAL_ORIGIN);
  assert.deepEqual(config.oidc, {
    issuer: valid.ADMIN_OIDC_ISSUER,
    audience: valid.ADMIN_OIDC_AUDIENCE,
    jwksUri: valid.ADMIN_OIDC_JWKS_URI,
  });
  assert.equal(config.session.ttlSeconds, 28800);
  assert.equal(config.invitation.ttlSeconds, 86400);
  assert.equal(config.publisher.overallTimeoutMs, 120000);
  assert.deepEqual(config.maintenance, {
    intervalMs: 3600000,
    staleAfterMs: 900000,
    runTimeoutMs: 600000,
    maxAttempts: 25,
    publisher: config.publisher,
  });
  assert.deepEqual(config.oauth, {
    clientId: valid.SALESFORCE_OAUTH_CLIENT_ID,
    clientSecret: valid.SALESFORCE_OAUTH_CLIENT_SECRET,
    redirectUri: 'https://kusanya.example/api/admin/salesforce/callback',
    stateSecret: valid.SALESFORCE_OAUTH_STATE_SECRET,
    timeoutMs: 10000,
    transactionTtlSeconds: 300,
  });
  assert.equal(config.validator.jarPath, valid.ODK_VALIDATE_JAR_PATH);
  assert.ok(Object.isFrozen(config));
  assert.ok(Object.isFrozen(config.oidc));
  assert.ok(Object.isFrozen(config.session));
  assert.ok(Object.isFrozen(config.invitation));
  assert.ok(Object.isFrozen(config.oauth));
  assert.ok(Object.isFrozen(config.maintenance));
});

void test('main runtime refuses every absent guard setting without leaking values', () => {
  for (const name of Object.keys(valid)) {
    const environment = { ...valid } as Record<string, string | undefined>;
    delete environment[name];
    assert.throws(
      () => readPublicationSurfaceRuntimeConfig(environment),
      (error: unknown) =>
        error instanceof ConfigurationError &&
        error.message.includes(name) &&
        !error.message.includes('salesforce-secret'),
      name,
    );
  }
});

void test('submission dispatch starts only with the exact explicit enablement value', () => {
  assert.equal(
    readPublicationSurfaceRuntimeConfig(valid).submissionDispatch,
    undefined,
  );
  const enabled = readPublicationSurfaceRuntimeConfig({
    ...valid,
    SUBMISSION_DISPATCH_ENABLED: 'true',
  }).submissionDispatch;
  assert.ok(Object.isFrozen(enabled));
  assert.equal(enabled?.batchLimit, 200);
  assert.equal(enabled?.clientId, valid.SALESFORCE_OAUTH_CLIENT_ID);
  assert.throws(
    () =>
      readPublicationSurfaceRuntimeConfig({
        ...valid,
        SUBMISSION_DISPATCH_ENABLED: '1',
      }),
    /SUBMISSION_DISPATCH_ENABLED/,
  );
});

void test('mounted runtime refuses malformed secrets, origins, paths and bounds', () => {
  for (const [name, value] of [
    ['ADMIN_EXTERNAL_ORIGIN', 'http://secret.example'],
    ['ADMIN_EXTERNAL_ORIGIN', 'https://secret.example/path'],
    ['ADMIN_SESSION_SECRET', 'secret-value'],
    ['SALESFORCE_OAUTH_CLIENT_ID', `client\nsecret-value`],
    ['SALESFORCE_OAUTH_CLIENT_ID', 'x'.repeat(257)],
    ['SALESFORCE_OAUTH_CLIENT_SECRET', 'x'.repeat(4097)],
    ['SALESFORCE_OAUTH_STATE_SECRET', 'secret-value'],
    ['TENANT_CREDENTIAL_KEYS', 'secret-value'],
    ['ADMIN_SESSION_TTL_SECONDS', '59'],
    ['ADMIN_INVITATION_TTL_SECONDS', '299'],
    ['ADMIN_INVITATION_TTL_SECONDS', '604801'],
    ['SALESFORCE_REQUEST_TIMEOUT_MS', '30001'],
    ['SALESFORCE_OAUTH_TIMEOUT_MS', '30001'],
    ['SALESFORCE_OAUTH_TRANSACTION_TTL_SECONDS', '59'],
    ['SALESFORCE_OAUTH_TRANSACTION_TTL_SECONDS', '901'],
    ['SALESFORCE_PUBLICATION_TIMEOUT_MS', '9999'],
    ['PUBLICATION_MAINTENANCE_INTERVAL_SECONDS', '59'],
    ['PUBLICATION_MAINTENANCE_STALE_SECONDS', '299'],
    ['PUBLICATION_MAINTENANCE_RUN_TIMEOUT_MS', '119999'],
    ['PUBLICATION_MAINTENANCE_MAX_ATTEMPTS', '101'],
    ['ODK_VALIDATE_JAVA_EXECUTABLE', 'java'],
    ['ODK_VALIDATE_JAR_PATH', 'secret.jar'],
  ] as const)
    assert.throws(
      () => readPublicationSurfaceRuntimeConfig({ ...valid, [name]: value }),
      (error: unknown) =>
        error instanceof ConfigurationError &&
        error.message.includes(name) &&
        !error.message.includes('secret-value') &&
        !error.message.includes('secret.example'),
    );
});
