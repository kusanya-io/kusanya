/** Scan bounded pages of due tenants and invoke one fenced batch per tenant. */
import {
  dispatchTenantSubmissionBatch,
  type DeliverSubmissionBatch,
  type SubmissionDispatcherConfiguration,
  type SubmissionDispatcherStore,
} from './submission-dispatcher.js';
import type { TenantConnectionSessionStore } from '../tenant/salesforce-session.js';

const tenantsPerTick = 4;

export function startSubmissionScheduler(
  store: SubmissionDispatcherStore & {
    dueTenants(
      after: string | null,
      limit: number,
      leaseTimeoutMs: number,
    ): Promise<readonly string[]>;
  },
  connections: TenantConnectionSessionStore,
  configuration: SubmissionDispatcherConfiguration,
  deliver: DeliverSubmissionBatch,
  onFailure: () => void,
) {
  let cursor: string | null = null;
  let active: Promise<void> | undefined;
  let stopped = false;

  const scan = async (): Promise<void> => {
    const tenants = await store.dueTenants(
      cursor,
      tenantsPerTick,
      configuration.leaseTimeoutMs,
    );
    for (const tenant of tenants) {
      if (stopped) break;
      cursor = tenant;
      try {
        await dispatchTenantSubmissionBatch(
          store,
          connections,
          tenant,
          configuration,
          deliver,
          new Date(),
        );
      } catch {
        onFailure();
      }
    }
    if (tenants.length < tenantsPerTick) cursor = null;
  };

  const runNow = async (): Promise<void> => {
    if (stopped || active !== undefined) return;
    active = scan()
      .catch(() => onFailure())
      .finally(() => {
        active = undefined;
      });
    await active;
  };

  const timer = setInterval(() => void runNow(), 15_000);
  timer.unref();
  return Object.freeze({
    runNow,
    async stop() {
      stopped = true;
      clearInterval(timer);
      await active;
    },
  });
}
