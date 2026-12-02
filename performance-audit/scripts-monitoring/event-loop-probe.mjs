/**
 * Sonde légère de mesure d'Event Loop Lag Node.js (environnement de préproduction uniquement).
 * S'utilise sans modifier le code source applicatif via :
 *   NODE_OPTIONS="--import ./performance-audit/scripts-monitoring/event-loop-probe.mjs" node dist/server/index.js
 * Écrit les métriques p50/p95/p99/max (ms) + heap/RSS toutes les 10 secondes sur stderr.
 */
import { monitorEventLoopDelay } from 'node:perf_hooks';

if (process.env.ENABLE_EVENT_LOOP_PROBE === 'true') {
  const h = monitorEventLoopDelay({ resolution: 10 });
  h.enable();

  const timer = setInterval(() => {
    const mem = process.memoryUsage();
    const nsToMs = (ns) => Number((ns / 1e6).toFixed(2));
    const snapshot = {
      ts: new Date().toISOString(),
      metric: 'node_event_loop_and_mem',
      el_lag_min_ms: nsToMs(h.min),
      el_lag_mean_ms: nsToMs(h.mean),
      el_lag_p50_ms: nsToMs(h.percentile(50)),
      el_lag_p95_ms: nsToMs(h.percentile(95)),
      el_lag_p99_ms: nsToMs(h.percentile(99)),
      el_lag_max_ms: nsToMs(h.max),
      rss_mb: Number((mem.rss / 1048576).toFixed(1)),
      heap_used_mb: Number((mem.heapUsed / 1048576).toFixed(1)),
      heap_total_mb: Number((mem.heapTotal / 1048576).toFixed(1)),
      external_mb: Number((mem.external / 1048576).toFixed(1)),
    };
    process.stderr.write(`${JSON.stringify(snapshot)}\n`);
    h.reset();
  }, 10_000);

  timer.unref?.();
}
