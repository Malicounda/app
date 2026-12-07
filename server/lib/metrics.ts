import { monitorEventLoopDelay } from 'node:perf_hooks';
import type { NextFunction, Request, Response } from 'express';
import { isRedisConfigured, isRedisReady } from './redisClient.js';

const LATENCY_BUCKETS_MS = [10, 25, 50, 100, 250, 500, 1000, 2500, 5000];
const MAX_ROLLING_SAMPLES = 1_000;

interface MetricsState {
  httpRequestsTotal: Record<string, number>;
  httpInFlight: number;
  httpErrors5xxTotal: number;
  latencyBucketCounts: number[];
  latencySumMs: number;
  latencyCount: number;
  rollingLatenciesMs: number[];
  rollingIndex: number;
}

const state: MetricsState = {
  httpRequestsTotal: {},
  httpInFlight: 0,
  httpErrors5xxTotal: 0,
  latencyBucketCounts: new Array(LATENCY_BUCKETS_MS.length + 1).fill(0),
  latencySumMs: 0,
  latencyCount: 0,
  rollingLatenciesMs: [],
  rollingIndex: 0,
};

let eventLoopMonitor: ReturnType<typeof monitorEventLoopDelay> | null = null;
try {
  eventLoopMonitor = monitorEventLoopDelay({ resolution: 20 });
  eventLoopMonitor.enable();
} catch {
  eventLoopMonitor = null;
}

function recordLatency(durationMs: number): void {
  const safeMs = Number.isFinite(durationMs) && durationMs >= 0 ? durationMs : 0;
  state.latencySumMs += safeMs;
  state.latencyCount += 1;

  for (let i = 0; i < LATENCY_BUCKETS_MS.length; i++) {
    if (safeMs <= LATENCY_BUCKETS_MS[i]) {
      state.latencyBucketCounts[i] += 1;
    }
  }
  state.latencyBucketCounts[LATENCY_BUCKETS_MS.length] += 1;

  if (state.rollingLatenciesMs.length < MAX_ROLLING_SAMPLES) {
    state.rollingLatenciesMs.push(safeMs);
  } else {
    state.rollingLatenciesMs[state.rollingIndex] = safeMs;
    state.rollingIndex = (state.rollingIndex + 1) % MAX_ROLLING_SAMPLES;
  }
}

export function computePercentile(samples: number[], percentile: number): number {
  if (samples.length === 0) return 0;
  const sorted = [...samples].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((percentile / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(2));
}

export function metricsMiddleware(req: Request, res: Response, next: NextFunction): void {
  // Ne pas auto-polluer les métriques sur l'endpoint de scraping lui-même
  if (req.path === '/api/metrics' || req.path === '/api/v1/metrics') {
    return next();
  }

  const startHr = process.hrtime.bigint();
  state.httpInFlight += 1;

  let finalized = false;
  const finalize = () => {
    if (finalized) return;
    finalized = true;
    state.httpInFlight = Math.max(0, state.httpInFlight - 1);

    const durationMs = Number(process.hrtime.bigint() - startHr) / 1_000_000;
    const statusClass = `${Math.floor((res.statusCode || 200) / 100)}xx`;
    const key = `${req.method.toUpperCase()}:${statusClass}`;
    state.httpRequestsTotal[key] = (state.httpRequestsTotal[key] || 0) + 1;
    if ((res.statusCode || 200) >= 500) {
      state.httpErrors5xxTotal += 1;
    }
    recordLatency(durationMs);
  };

  res.on('finish', finalize);
  res.on('close', finalize);
  next();
}

export function isMetricsRequestAuthorized(req: Request): boolean {
  const configuredToken = process.env.METRICS_TOKEN?.trim();
  if (configuredToken) {
    const authHeader = String(req.headers.authorization || '').trim();
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const xToken = String(req.headers['x-metrics-token'] || '').trim();
    return bearer === configuredToken || xToken === configuredToken;
  }

  // Sans METRICS_TOKEN explicite : accès limité à localhost (Nginx/Prometheus local uniquement)
  const ip = String(req.ip || req.socket?.remoteAddress || '').trim();
  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
}

export function getMetricsSnapshot(app?: any) {
  const mem = process.memoryUsage();
  const activeSockets = app?.io?.engine?.clientsCount ?? 0;
  const p50 = computePercentile(state.rollingLatenciesMs, 50);
  const p95 = computePercentile(state.rollingLatenciesMs, 95);
  const p99 = computePercentile(state.rollingLatenciesMs, 99);
  const eventLoopLagMs = eventLoopMonitor
    ? Number((eventLoopMonitor.percentile(99) / 1_000_000).toFixed(2))
    : 0;

  return {
    uptimeSeconds: Number(process.uptime().toFixed(2)),
    httpInFlight: state.httpInFlight,
    httpErrors5xxTotal: state.httpErrors5xxTotal,
    httpRequestsTotal: { ...state.httpRequestsTotal },
    latencyMs: { p50, p95, p99, count: state.latencyCount, sum: Number(state.latencySumMs.toFixed(2)) },
    memoryBytes: {
      rss: mem.rss,
      heapUsed: mem.heapUsed,
      heapTotal: mem.heapTotal,
      external: mem.external,
    },
    eventLoopLagP99Ms: eventLoopLagMs,
    socketIoConnections: Number(activeSockets) || 0,
    redisConfigured: isRedisConfigured(),
    redisReady: isRedisReady(),
    s3Configured: Boolean(process.env.S3_BUCKET?.trim()),
  };
}

export function renderPrometheusMetrics(app?: any): string {
  const snap = getMetricsSnapshot(app);
  const lines: string[] = [
    '# HELP scodi_process_uptime_seconds Process uptime in seconds',
    '# TYPE scodi_process_uptime_seconds gauge',
    `scodi_process_uptime_seconds ${snap.uptimeSeconds}`,
    '# HELP scodi_process_resident_memory_bytes Resident set size in bytes',
    '# TYPE scodi_process_resident_memory_bytes gauge',
    `scodi_process_resident_memory_bytes ${snap.memoryBytes.rss}`,
    '# HELP scodi_process_heap_used_bytes V8 heap used in bytes',
    '# TYPE scodi_process_heap_used_bytes gauge',
    `scodi_process_heap_used_bytes ${snap.memoryBytes.heapUsed}`,
    '# HELP scodi_nodejs_eventloop_lag_p99_ms Event loop lag p99 in ms',
    '# TYPE scodi_nodejs_eventloop_lag_p99_ms gauge',
    `scodi_nodejs_eventloop_lag_p99_ms ${snap.eventLoopLagP99Ms}`,
    '# HELP scodi_http_requests_in_flight Current in-flight HTTP requests',
    '# TYPE scodi_http_requests_in_flight gauge',
    `scodi_http_requests_in_flight ${snap.httpInFlight}`,
    '# HELP scodi_http_errors_5xx_total Total HTTP 5xx responses',
    '# TYPE scodi_http_errors_5xx_total counter',
    `scodi_http_errors_5xx_total ${snap.httpErrors5xxTotal}`,
    '# HELP scodi_http_requests_total Total HTTP requests by method and status class',
    '# TYPE scodi_http_requests_total counter',
  ];

  for (const [k, count] of Object.entries(snap.httpRequestsTotal)) {
    const [method, statusClass] = k.split(':');
    lines.push(`scodi_http_requests_total{method="${method}",status_class="${statusClass}"} ${count}`);
  }

  lines.push(
    '# HELP scodi_http_request_duration_ms HTTP request duration histogram in milliseconds',
    '# TYPE scodi_http_request_duration_ms histogram'
  );
  for (let i = 0; i < LATENCY_BUCKETS_MS.length; i++) {
    lines.push(`scodi_http_request_duration_ms_bucket{le="${LATENCY_BUCKETS_MS[i]}"} ${state.latencyBucketCounts[i]}`);
  }
  lines.push(`scodi_http_request_duration_ms_bucket{le="+Inf"} ${state.latencyBucketCounts[LATENCY_BUCKETS_MS.length]}`);
  lines.push(`scodi_http_request_duration_ms_sum ${snap.latencyMs.sum}`);
  lines.push(`scodi_http_request_duration_ms_count ${snap.latencyMs.count}`);

  lines.push(
    '# HELP scodi_http_latency_rolling_ms Rolling window latency percentiles (ms)',
    '# TYPE scodi_http_latency_rolling_ms gauge',
    `scodi_http_latency_rolling_ms{quantile="0.50"} ${snap.latencyMs.p50}`,
    `scodi_http_latency_rolling_ms{quantile="0.95"} ${snap.latencyMs.p95}`,
    `scodi_http_latency_rolling_ms{quantile="0.99"} ${snap.latencyMs.p99}`,
    '# HELP scodi_socketio_connections Active Socket.IO client connections',
    '# TYPE scodi_socketio_connections gauge',
    `scodi_socketio_connections ${snap.socketIoConnections}`,
    '# HELP scodi_redis_ready Whether Redis client is connected and ready (1=ready, 0=not ready/disabled)',
    '# TYPE scodi_redis_ready gauge',
    `scodi_redis_ready ${snap.redisReady ? 1 : 0}`,
    '# HELP scodi_s3_configured Whether S3 object storage is enabled (1=yes, 0=no)',
    '# TYPE scodi_s3_configured gauge',
    `scodi_s3_configured ${snap.s3Configured ? 1 : 0}`
  );

  return `${lines.join('\n')}\n`;
}

export function handleMetricsRequest(req: Request, res: Response): void {
  if (!isMetricsRequestAuthorized(req)) {
    res.status(403).json({ message: 'Accès aux métriques refusé.' });
    return;
  }

  if (String(req.query.format || '').toLowerCase() === 'json') {
    res.status(200).json(getMetricsSnapshot(req.app));
    return;
  }

  res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).send(renderPrometheusMetrics(req.app));
}

export function _resetMetricsForTest(): void {
  state.httpRequestsTotal = {};
  state.httpInFlight = 0;
  state.httpErrors5xxTotal = 0;
  state.latencyBucketCounts.fill(0);
  state.latencySumMs = 0;
  state.latencyCount = 0;
  state.rollingLatenciesMs = [];
  state.rollingIndex = 0;
}
