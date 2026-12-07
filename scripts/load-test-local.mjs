/**
 * SCODI Scale 5000+ — Banc de test de charge local sans dépendance externe (Node.js natif)
 *
 * Deux modes :
 *   1. Cible existante :
 *      node scripts/load-test-local.mjs --url=http://127.0.0.1:3000/api/health --stages=100,500,1000 --duration=5
 *   2. Mode auto-cluster local (2 instances HTTP + Load Balancer round-robin local) :
 *      node scripts/load-test-local.mjs --self-cluster --stages=100,500,1000 --duration=3
 */
import http from 'node:http';
import { performance } from 'node:perf_hooks';

function parseArgs() {
  const args = process.argv.slice(2);
  const getVal = (prefix, fallback) => {
    const found = args.find((a) => a.startsWith(prefix));
    return found ? found.slice(prefix.length) : fallback;
  };
  const selfCluster = args.includes('--self-cluster');
  const url = getVal('--url=', 'http://127.0.0.1:3000/api/health');
  const stages = getVal('--stages=', '100,500,1000')
    .split(',')
    .map((n) => Math.max(1, Number.parseInt(n.trim(), 10) || 100));
  const durationSec = Math.max(1, Number.parseInt(getVal('--duration=', '4'), 10) || 4);
  return { selfCluster, url, stages, durationSec };
}

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(2));
}

function makeRequest(targetUrl, agent) {
  return new Promise((resolve) => {
    const start = performance.now();
    const req = http.get(targetUrl, { agent, timeout: 10_000 }, (res) => {
      res.resume();
      res.on('end', () => {
        resolve({
          status: res.statusCode || 0,
          latencyMs: performance.now() - start,
          error: false,
        });
      });
    });
    req.on('error', () => {
      resolve({ status: 0, latencyMs: performance.now() - start, error: true });
    });
    req.on('timeout', () => {
      req.destroy();
      resolve({ status: 0, latencyMs: performance.now() - start, error: true });
    });
  });
}

async function runStage(targetUrl, concurrency, durationSec) {
  const agent = new http.Agent({ keepAlive: true, maxSockets: concurrency });
  const deadline = performance.now() + durationSec * 1000;
  const latencies = [];
  let total = 0;
  let ok2xx = 0;
  let err4xx = 0;
  let err5xx = 0;
  let netErr = 0;

  const worker = async (idx) => {
    // Montée progressive (ramp-in) pour éviter un burst SYN artificiel sur loopback Windows
    const staggerMs = Math.min(400, Math.floor((idx / Math.max(1, concurrency)) * 300));
    if (staggerMs > 0) {
      await new Promise((r) => setTimeout(r, staggerMs));
    }
    while (performance.now() < deadline) {
      const r = await makeRequest(targetUrl, agent);
      total++;
      latencies.push(r.latencyMs);
      if (r.error || r.status === 0) netErr++;
      else if (r.status >= 200 && r.status < 400) ok2xx++;
      else if (r.status >= 400 && r.status < 500) err4xx++;
      else err5xx++;
    }
  };

  const startedAt = performance.now();
  await Promise.all(Array.from({ length: concurrency }, (_, i) => worker(i)));
  const elapsedSec = (performance.now() - startedAt) / 1000;
  agent.destroy();

  latencies.sort((a, b) => a - b);
  return {
    concurrency,
    total,
    rps: Number((total / elapsedSec).toFixed(1)),
    ok2xx,
    err4xx,
    err5xx,
    netErr,
    p50: percentile(latencies, 50),
    p95: percentile(latencies, 95),
    p99: percentile(latencies, 99),
  };
}

async function startSelfCluster() {
  const backends = [];
  const ports = [];
  const hits = [0, 0];

  for (let i = 0; i < 2; i++) {
    const srv = http.createServer((req, res) => {
      hits[i]++;
      res.writeHead(200, { 'Content-Type': 'application/json', 'X-Instance': `api-${i + 1}` });
      res.end(JSON.stringify({ status: 'ok', instance: `api-${i + 1}`, uptime: process.uptime() }));
    });
    srv.keepAliveTimeout = 30_000;
    srv.maxRequestsPerSocket = 0;
    await new Promise((resolve) => srv.listen(0, '127.0.0.1', 4096, resolve));
    ports.push(srv.address().port);
    backends.push(srv);
  }

  let rr = 0;
  const lbAgent = new http.Agent({ keepAlive: true, maxSockets: 4096 });
  const lb = http.createServer((req, res) => {
    const port = ports[rr++ % ports.length];
    const proxyReq = http.request(
      { hostname: '127.0.0.1', port, path: req.url, method: req.method, agent: lbAgent },
      (proxyRes) => {
        res.writeHead(proxyRes.statusCode || 200, proxyRes.headers);
        proxyRes.pipe(res);
      }
    );
    proxyReq.on('error', () => {
      if (!res.headersSent) {
        res.writeHead(502);
      }
      res.end('Bad Gateway');
    });
    req.pipe(proxyReq);
  });
  lb.keepAliveTimeout = 30_000;
  lb.maxRequestsPerSocket = 0;

  await new Promise((resolve) => lb.listen(0, '127.0.0.1', 4096, resolve));
  const lbPort = lb.address().port;

  return {
    url: `http://127.0.0.1:${lbPort}/api/health`,
    getHits: () => [...hits],
    close: async () => {
      lbAgent.destroy();
      await Promise.all([lb, ...backends].map((s) => new Promise((r) => s.close(r))));
    },
  };
}

async function main() {
  const { selfCluster, url, stages, durationSec } = parseArgs();
  let cluster = null;
  const targetUrl = selfCluster ? ((cluster = await startSelfCluster()), cluster.url) : url;

  console.log(`\n🚀 SCODI Load Test Local -> ${targetUrl}`);
  console.log(`   Paliers: ${stages.join(' -> ')} clients simultanés (${durationSec}s par palier)\n`);

  let hadFailure = false;
  for (const concurrency of stages) {
    const res = await runStage(targetUrl, concurrency, durationSec);
    const memMb = (process.memoryUsage().rss / (1024 * 1024)).toFixed(1);
    console.log(
      `[Palier ${String(res.concurrency).padStart(4)} VUs] ` +
        `total=${res.total} | rps=${res.rps}/s | ` +
        `p50=${res.p50}ms p95=${res.p95}ms p99=${res.p99}ms | ` +
        `2xx=${res.ok2xx} 4xx=${res.err4xx} 5xx=${res.err5xx} netErr=${res.netErr} | rss=${memMb}Mo`
    );
    if (res.err5xx > 0 || res.netErr > 0) {
      hadFailure = true;
    }
  }

  if (cluster) {
    const hits = cluster.getHits();
    console.log(`\n⚖️  Répartition Load Balancer local : API-1=${hits[0]} | API-2=${hits[1]}`);
    await cluster.close();
  }

  console.log(hadFailure ? '\n⚠️ Des erreurs réseau/5xx ont été détectées.' : '\n✅ Tous les paliers validés avec 0 % d’erreurs 5xx.\n');
  process.exit(hadFailure ? 1 : 0);
}

main().catch((err) => {
  console.error('Erreur load test:', err);
  process.exit(1);
});
