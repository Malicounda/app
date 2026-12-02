export interface DbPoolRuntimeConfig {
  poolMax: number;
  idleTimeoutSec: number;
  connectTimeoutSec: number;
  statementTimeoutMs: number;
  idleInTransactionTimeoutMs: number;
  startupTimeoutsEnabled: boolean;
}

function clampBoundedInt(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number
): number {
  const parsed = Number.parseInt(raw || '', 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

export function resolveDbPoolConfig(env: NodeJS.ProcessEnv = process.env): DbPoolRuntimeConfig {
  return {
    poolMax: clampBoundedInt(env.DB_POOL_MAX, 10, 5, 50),
    idleTimeoutSec: 20,
    connectTimeoutSec: 10,
    statementTimeoutMs: clampBoundedInt(env.DB_STATEMENT_TIMEOUT_MS, 30_000, 5_000, 300_000),
    idleInTransactionTimeoutMs: clampBoundedInt(env.DB_IDLE_IN_TX_TIMEOUT_MS, 60_000, 5_000, 600_000),
    startupTimeoutsEnabled: String(env.DB_DISABLE_STARTUP_TIMEOUTS || '').toLowerCase() !== 'true',
  };
}
