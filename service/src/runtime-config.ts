/** Fail-closed production settings for the mounted administrator surface. */
import { isAbsolute } from 'node:path';
import { ConfigurationError } from './config.js';
import type { TenantSalesforcePublisherConfiguration } from './publication/tenant-salesforce-publisher.js';
import type { PublicationMaintenanceConfiguration } from './publication/publication-maintenance.js';
import type { OdkValidateConfiguration } from './publication/odk-validate.js';
import type { AdministratorSessionConfiguration } from './tenant/administrator-session.js';
import type { AdministratorInvitationConfiguration } from './tenant/administrator-invitation.js';
import type { TenantOAuthConfiguration } from './tenant/oauth-authorization.js';
import { tenantOAuthRoutePaths } from './tenant/oauth-routes.js';
import {
  readTenantCredentialVault,
  type TenantCredentialVault,
} from './tenant/credential-vault.js';
import type { AdministratorOidcConfiguration } from './tenant/oidc-login.js';
import type { SubmissionDispatcherConfiguration } from './submission/submission-dispatcher.js';

export interface PublicationSurfaceRuntimeConfig {
  readonly externalOrigin: string;
  readonly oidc: AdministratorOidcConfiguration;
  readonly session: AdministratorSessionConfiguration;
  readonly invitation: AdministratorInvitationConfiguration;
  readonly oauth: TenantOAuthConfiguration;
  readonly publisher: TenantSalesforcePublisherConfiguration;
  readonly maintenance: PublicationMaintenanceConfiguration;
  readonly validator: OdkValidateConfiguration;
  readonly submissionDispatch: SubmissionDispatcherConfiguration | undefined;
  readonly credentialVault: TenantCredentialVault;
}

function required(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name];
  if (value === undefined || value.length < 1)
    throw new ConfigurationError(name);
  return value;
}

function requiredToken(
  env: NodeJS.ProcessEnv,
  name: string,
  maximum: number,
): string {
  const value = required(env, name);
  if (value.length > maximum || !/^[\x21-\x7e]+$/.test(value))
    throw new ConfigurationError(name);
  return value;
}

function integer(
  env: NodeJS.ProcessEnv,
  name: string,
  minimum: number,
  maximum: number,
): number {
  const raw = required(env, name);
  if (!/^\d+$/.test(raw)) throw new ConfigurationError(name);
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum)
    throw new ConfigurationError(name);
  return value;
}

function exactHttpsOrigin(env: NodeJS.ProcessEnv, name: string): string {
  const value = required(env, name);
  try {
    const parsed = new URL(value);
    if (
      parsed.protocol !== 'https:' ||
      parsed.origin !== value ||
      parsed.username !== '' ||
      parsed.password !== '' ||
      parsed.port !== ''
    )
      throw new Error();
  } catch {
    throw new ConfigurationError(name);
  }
  return value;
}

function canonicalSecret(env: NodeJS.ProcessEnv, name: string): string {
  const value = required(env, name);
  const decoded = Buffer.from(value, 'base64');
  if (decoded.length !== 32 || decoded.toString('base64') !== value)
    throw new ConfigurationError(name);
  return value;
}

function absolutePath(env: NodeJS.ProcessEnv, name: string): string {
  const value = required(env, name);
  if (!isAbsolute(value)) throw new ConfigurationError(name);
  return value;
}

/** Read every setting needed before any administrator route can be mounted. */
export function readPublicationSurfaceRuntimeConfig(
  env: NodeJS.ProcessEnv = process.env,
): PublicationSurfaceRuntimeConfig {
  const perRequestTimeoutMs = integer(
    env,
    'SALESFORCE_REQUEST_TIMEOUT_MS',
    1,
    30_000,
  );
  const overallTimeoutMs = integer(
    env,
    'SALESFORCE_PUBLICATION_TIMEOUT_MS',
    perRequestTimeoutMs,
    120_000,
  );
  const externalOrigin = exactHttpsOrigin(env, 'ADMIN_EXTERNAL_ORIGIN');
  const oauthClientId = requiredToken(env, 'SALESFORCE_OAUTH_CLIENT_ID', 256);
  const oauthClientSecret = requiredToken(
    env,
    'SALESFORCE_OAUTH_CLIENT_SECRET',
    4096,
  );
  required(env, 'TENANT_CREDENTIAL_ACTIVE_KEY_ID');
  required(env, 'TENANT_CREDENTIAL_KEYS');
  let credentialVault: TenantCredentialVault;
  try {
    credentialVault = readTenantCredentialVault(env);
  } catch {
    throw new ConfigurationError('TENANT_CREDENTIAL_KEYS');
  }
  const publisher = Object.freeze({
    clientId: oauthClientId,
    clientSecret: oauthClientSecret,
    refreshTimeoutMs: integer(env, 'SALESFORCE_REFRESH_TIMEOUT_MS', 1, 30_000),
    perRequestTimeoutMs,
    overallTimeoutMs,
  });
  const maintenanceRunTimeoutMs = integer(
    env,
    'PUBLICATION_MAINTENANCE_RUN_TIMEOUT_MS',
    1_000,
    900_000,
  );
  if (maintenanceRunTimeoutMs < overallTimeoutMs)
    throw new ConfigurationError('PUBLICATION_MAINTENANCE_RUN_TIMEOUT_MS');
  const dispatchEnabled = env.SUBMISSION_DISPATCH_ENABLED ?? 'false';
  if (dispatchEnabled !== 'true' && dispatchEnabled !== 'false')
    throw new ConfigurationError('SUBMISSION_DISPATCH_ENABLED');
  if (dispatchEnabled === 'true' && oauthClientSecret.length > 2048)
    throw new ConfigurationError('SALESFORCE_OAUTH_CLIENT_SECRET');
  return Object.freeze({
    externalOrigin,
    oidc: Object.freeze({
      issuer: required(env, 'ADMIN_OIDC_ISSUER'),
      audience: required(env, 'ADMIN_OIDC_AUDIENCE'),
      jwksUri: required(env, 'ADMIN_OIDC_JWKS_URI'),
    }),
    session: Object.freeze({
      sessionSecret: canonicalSecret(env, 'ADMIN_SESSION_SECRET'),
      ttlSeconds: integer(env, 'ADMIN_SESSION_TTL_SECONDS', 60, 86_400),
    }),
    invitation: Object.freeze({
      ttlSeconds: integer(env, 'ADMIN_INVITATION_TTL_SECONDS', 300, 604_800),
    }),
    oauth: Object.freeze({
      clientId: oauthClientId,
      clientSecret: oauthClientSecret,
      redirectUri: `${externalOrigin}${tenantOAuthRoutePaths.callback}`,
      stateSecret: canonicalSecret(env, 'SALESFORCE_OAUTH_STATE_SECRET'),
      timeoutMs: integer(env, 'SALESFORCE_OAUTH_TIMEOUT_MS', 1, 30_000),
      transactionTtlSeconds: integer(
        env,
        'SALESFORCE_OAUTH_TRANSACTION_TTL_SECONDS',
        60,
        900,
      ),
    }),
    publisher,
    maintenance: Object.freeze({
      intervalMs:
        integer(env, 'PUBLICATION_MAINTENANCE_INTERVAL_SECONDS', 60, 86_400) *
        1_000,
      staleAfterMs:
        integer(env, 'PUBLICATION_MAINTENANCE_STALE_SECONDS', 300, 604_800) *
        1_000,
      runTimeoutMs: maintenanceRunTimeoutMs,
      maxAttempts: integer(env, 'PUBLICATION_MAINTENANCE_MAX_ATTEMPTS', 1, 100),
      publisher,
    }),
    validator: Object.freeze({
      javaExecutable: absolutePath(env, 'ODK_VALIDATE_JAVA_EXECUTABLE'),
      jarPath: absolutePath(env, 'ODK_VALIDATE_JAR_PATH'),
    }),
    submissionDispatch:
      dispatchEnabled === 'true'
        ? Object.freeze({
            clientId: oauthClientId,
            clientSecret: oauthClientSecret,
            refreshTimeoutMs: publisher.refreshTimeoutMs,
            dispatchTimeoutMs: 30_000,
            leaseTimeoutMs: 90_000,
            retryDelayMs: 30_000,
            batchLimit: 200,
          })
        : undefined,
    credentialVault,
  });
}
