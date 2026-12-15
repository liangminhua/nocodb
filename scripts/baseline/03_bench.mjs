#!/usr/bin/env node
/**
 * Performance baseline for the core read/write paths.
 *
 * Measures, per endpoint (sequential, one request at a time):
 *   - end-to-end latency (client side): p50/p90/p95/p99/max
 *   - server-side handling time from the `xc-db-response` header (data endpoints)
 *   - SQL statements per request and in-DB milliseconds per request
 *     (deltas of the knex probe, see scripts/baseline/knex-probe.cjs)
 *   - server CPU ms and RSS delta over the block (/proc/<pid>)
 *
 * Then a small concurrency phase (N=8 in flight) for the hot read path.
 *
 * Env: NC_BENCH_ITERS (default 60), NC_BENCH_WARMUP (5), NC_BENCH_CONCURRENCY (8),
 *      NC_BENCH_CONCURRENT_REQUESTS (160).
 */
import { execSync } from 'node:child_process';
import { statSync, existsSync, readFileSync } from 'node:fs';
import { hostname, cpus, totalmem } from 'node:os';
import { join } from 'node:path';
import {
  call,
  must,
  login,
  loadState,
  writeJson,
  ensureDir,
  OUT_DIR,
  summarize,
  round,
  procSample,
  sleep,
} from './lib.mjs';

const ITERS = Number(process.env.NC_BENCH_ITERS || 60);
const WARMUP = Number(process.env.NC_BENCH_WARMUP || 5);
const CONCURRENCY = Number(process.env.NC_BENCH_CONCURRENCY || 8);
const CONCURRENT_REQUESTS = Number(process.env.NC_BENCH_CONCURRENT_REQUESTS || 160);
const PROBE_FILE = process.env.NC_PROBE_FILE || '/tmp/nc-knex-probe.json';
const DB_FILE = process.env.NC_DB_FILE || join(process.env.NC_REPO_ROOT || process.cwd(), 'packages/nocodb/noco.db');

let cachedPid = null;
function serverPid() {
  if (process.env.NC_SERVER_PID) return Number(process.env.NC_SERVER_PID);
  if (cachedPid) return cachedPid;
  try {
    const out = execSync('ss -ltnp 2>/dev/null | grep ":8080" || true', { encoding: 'utf8' });
    const m = /pid=(\d+)/.exec(out);
    cachedPid = m ? Number(m[1]) : null;
    return cachedPid;
  } catch {
    return null;
  }
}

// The probe writes one file per pid+thread; read the main thread's file
// (<file>.<pid>.0), which is where the HTTP handlers run. The file is rewritten
// every 200ms, so a read can catch a partial write: retry a few times.
function readProbe(pid = serverPid()) {
  if (!pid) return null;
  const file = `${PROBE_FILE}.${pid}.0`;
  for (let attempt = 0; attempt < 5; attempt++) {
    if (existsSync(file)) {
      try {
        return JSON.parse(readFileSync(file, 'utf8'));
      } catch {
        /* partial write: retry */
      }
    }
    const until = Date.now() + 60;
    while (Date.now() < until) { /* brief sync backoff before the retry */ }
  }
  return null;
}

// Two levels are captured by the probe: knex events and the sqlite3 driver.
// The driver counters are authoritative for this baseline (knex wrappers clone
// instances, which detaches knex-level listeners from the executing instance).
function probeDelta(a, b) {
  if (!a || !b) return { queries: null, queryMs: null, top: [], source: null };
  const useDriver = (b.driverQueries ?? 0) > (b.queries ?? 0);
  const q = useDriver ? b.driverQueries - (a.driverQueries ?? 0) : b.queries - (a.queries ?? 0);
  const ms = useDriver
    ? (b.driverMs ?? 0) - (a.driverMs ?? 0)
    : (b.queryMs ?? 0) - (a.queryMs ?? 0);
  const cur = useDriver ? b.driverStatements || {} : b.statements || {};
  const prev = useDriver ? a.driverStatements || {} : a.statements || {};
  const top = Object.entries(cur)
    .map(([sql, n]) => [sql, n - (prev[sql] || 0)])
    .filter(([, n]) => n > 0)
    .sort((x, y) => y[1] - x[1])
    .slice(0, 5)
    .map(([sql, n]) => ({ sql, count: n }));
  return { queries: q, queryMs: round(ms, 2), top, source: useDriver ? 'sqlite3-driver' : 'knex-events' };
}

async function block(name, fn, iters, warmup) {
  for (let i = 0; i < warmup; i++) await fn();
  await sleep(350);
  const pid = serverPid();
  const probe0 = readProbe();
  const proc0 = procSample(pid);
  const lat = [];
  const dbHeader = [];
  const bytes = [];
  const statuses = {};
  const wall0 = performance.now();
  for (let i = 0; i < iters; i++) {
    const res = await fn();
    lat.push(res.ms);
    statuses[res.status] = (statuses[res.status] || 0) + 1;
    const db = res.headers?.['xc-db-response'];
    if (db) dbHeader.push(Number(db));
    if (res.headers?.['content-length']) bytes.push(Number(res.headers['content-length']));
  }
  const wallMs = performance.now() - wall0;
  const proc1 = procSample(pid);
  await sleep(400);
  const probe1 = readProbe();
  const q = probeDelta(probe0, probe1);
  const s = summarize(lat);
  return {
    name,
    n: iters,
    statuses,
    latencyMs: {
      min: round(s.min),
      p50: round(s.p50),
      p90: round(s.p90),
      p95: round(s.p95),
      p99: round(s.p99),
      max: round(s.max),
      mean: round(s.mean),
    },
    throughputRps: round((iters / wallMs) * 1000, 2),
    serverHandlingMs: dbHeader.length ? { n: dbHeader.length, ...Object.fromEntries(Object.entries(summarize(dbHeader)).map(([k, v]) => [k, round(v)])) } : null,
    sql: {
      source: q.source,
      queriesPerRequest: q.queries == null ? null : round(q.queries / iters, 2),
      dbMsPerRequest: q.queryMs == null ? null : round(q.queryMs / iters, 2),
      topStatements: q.top,
    },
    serverCpuMsPerRequest: proc0.cpuMs != null && proc1.cpuMs != null ? round((proc1.cpuMs - proc0.cpuMs) / iters, 2) : null,
    serverCpuUtilPct: proc0.cpuMs != null && proc1.cpuMs != null ? round((((proc1.cpuMs - proc0.cpuMs) / wallMs) * 100), 1) : null,
    serverRssMb: proc1.rssKb ? round(proc1.rssKb / 1024, 1) : null,
    responseBytes: bytes.length ? round(bytes.reduce((a, b) => a + b, 0) / bytes.length) : null,
  };
}

// Reads the instrumentation env the backend was actually started with.
function serverEnv() {
  const pid = serverPid();
  if (!pid) return {};
  try {
    const raw = readFileSync(`/proc/${pid}/environ`, 'utf8');
    const env = Object.fromEntries(
      raw
        .split('\0')
        .filter(Boolean)
        .map((kv) => {
          const i = kv.indexOf('=');
          return [kv.slice(0, i), kv.slice(i + 1)];
        }),
    );
    const keys = [
      'NODE_ENV',
      'ENABLE_PROFILER',
      'NC_PERF_LOG',
      'NC_PERF_SLOW_REQUEST_MS',
      'NC_PERF_SLOW_QUERY_MS',
      'NC_PERF_QUERIES_PER_REQUEST',
      'NC_PROFILE_OP',
      'NC_PROBE',
      'NODE_OPTIONS',
    ];
    return Object.fromEntries(keys.map((k) => [k, env[k] ?? null]));
  } catch {
    return {};
  }
}

function envInfo(state) {
  let cpuModel = 'unknown';
  try {
    cpuModel = /model name\s*:\s*(.+)/.exec(execSync('grep -m1 "model name" /proc/cpuinfo', { encoding: 'utf8' }))?.[1]?.trim() || cpuModel;
  } catch {}
  let dbBytes = null;
  try {
    dbBytes = statSync(DB_FILE).size;
  } catch {}
  return {
    measured_at: new Date().toISOString(),
    host: hostname(),
    platform: `${process.platform} ${process.arch}`,
    node: process.version,
    pnpm: process.env.NC_PNPM_VERSION || null,
    cpus: cpus().length,
    cpu_model: cpuModel,
    totalMemGb: round(totalmem() / 1024 ** 3, 1),
    db: {
      client: 'sqlite3 (NocoDB default meta + data DB)',
      file: DB_FILE,
      sizeBytes: dbBytes,
    },
    dataset: {
      ordersRows: state.ordersRows,
      customersRows: state.customersRows,
      baseId: state.baseId,
      ordersTableId: state.ordersTableId,
    },
    processEnv: serverEnv(),
  };
}

async function main() {
  const state = loadState();
  if (!state?.baseId) throw new Error('run 00_seed.mjs first');
  const token = await login();
  const outDir = ensureDir(join(OUT_DIR, 'perf'));

  // A row id that exists, for single-row reads/updates.
  const probeList = await must('GET', `/api/v2/tables/${state.ordersTableId}/records?limit=1&offset=100`, { token });
  const rowId = probeList.body?.list?.[0]?.Id;

  const endpoints = [
    {
      name: 'v2 records list limit=25',
      fn: () => call('GET', `/api/v2/tables/${state.ordersTableId}/records?limit=25`, { token }),
      iters: ITERS,
    },
    {
      name: 'v2 records list limit=100 offset=5000',
      fn: () => call('GET', `/api/v2/tables/${state.ordersTableId}/records?limit=100&offset=5000`, { token }),
      iters: ITERS,
    },
    {
      name: 'v2 records list limit=10000 (full table)',
      fn: () => call('GET', `/api/v2/tables/${state.ordersTableId}/records?limit=10000`, { token }),
      iters: Math.max(5, Math.floor(ITERS / 6)),
    },
    {
      name: 'v2 records view query (filter+sort) limit=100',
      fn: () => call('GET', `/api/v2/tables/${state.ordersTableId}/records?viewId=${state.ordersPaidViewId}&limit=100`, { token }),
      iters: ITERS,
    },
    {
      name: 'v2 records where+sort limit=25',
      fn: () => call('GET', `/api/v2/tables/${state.ordersTableId}/records?where=(Status,eq,paid)&sort=-Amount&limit=25`, { token }),
      iters: ITERS,
    },
    {
      name: 'v2 records count',
      fn: () => call('GET', `/api/v2/tables/${state.ordersTableId}/records/count`, { token }),
      iters: ITERS,
    },
    {
      name: 'v2 records aggregate sum(Amount)',
      fn: () => call('GET', `/api/v2/tables/${state.ordersTableId}/aggregate?column_name=Amount`, { token }),
      iters: ITERS,
    },
    {
      name: 'v2 record read one',
      fn: () => call('GET', `/api/v2/tables/${state.ordersTableId}/records/${rowId}`, { token }),
      iters: ITERS,
    },
    {
      name: 'v1 data list limit=25 (alias family)',
      fn: () => call('GET', `/api/v1/db/data/noco/${state.baseId}/${state.ordersTableId}?limit=25`, { token }),
      iters: ITERS,
    },
    {
      name: 'v1 data list view query limit=25',
      fn: () => call('GET', `/api/v1/db/data/noco/${state.baseId}/${state.ordersTableId}/views/PaidOrders?limit=25`, { token }),
      iters: ITERS,
    },
    {
      name: 'v1 data groupby Status',
      fn: () => call('GET', `/api/v1/db/data/noco/${state.baseId}/${state.ordersTableId}/groupby?column_name=Status&limit=10`, { token }),
      iters: ITERS,
    },
    {
      name: 'meta table read',
      fn: () => call('GET', `/api/v2/meta/tables/${state.ordersTableId}`, { token }),
      iters: ITERS,
    },
    {
      name: 'meta view+columns read',
      fn: () => call('GET', `/api/v1/db/meta/views/${state.ordersPaidViewId}/columns`, { token }),
      iters: ITERS,
    },
    {
      name: 'v2 record insert (single)',
      fn: () => call('POST', `/api/v2/tables/${state.ordersTableId}/records`, {
        token,
        body: [{ OrderRef: `BENCH-${Date.now()}`, CustomerEmail: 'bench@example.test', Amount: 42.5, Status: 'pending' }],
      }),
      iters: Math.max(10, Math.floor(ITERS / 3)),
      cleanup: true,
    },
    {
      name: 'v2 record update (single)',
      fn: () => call('PATCH', `/api/v2/tables/${state.ordersTableId}/records`, {
        token,
        body: [{ Id: rowId, Notes: `bench update ${Date.now()}` }],
      }),
      iters: Math.max(10, Math.floor(ITERS / 3)),
    },
    {
      name: 'v1 bulk insert 100 rows',
      fn: () => call('POST', `/api/v1/db/data/bulk/noco/${state.baseId}/${state.ordersTableId}`, {
        token,
        body: Array.from({ length: 100 }, (_, i) => ({
          OrderRef: `BULK-${Date.now()}-${i}`,
          CustomerEmail: 'bulk@example.test',
          Amount: i,
          Status: 'pending',
        })),
      }),
      iters: Math.max(5, Math.floor(ITERS / 6)),
    },
    {
      name: 'export csv (job creation)',
      fn: () => call('POST', `/api/v2/export/${state.ordersPaidViewId}/csv`, { token, body: { delimiter: ',' } }),
      iters: Math.max(5, Math.floor(ITERS / 10)),
    },
    {
      name: 'swagger v2 spec',
      fn: () => call('GET', `/api/v2/meta/bases/${state.baseId}/swagger.json`, { token }),
      iters: Math.max(5, Math.floor(ITERS / 6)),
    },
  ];

  const results = [];
  for (const ep of endpoints) {
    const r = await block(ep.name, ep.fn, ep.iters, WARMUP);
    results.push(r);
    if (ep.cleanup) {
      // Keep the dataset size stable across runs: drop the rows this block inserted.
      await call('DELETE', `/api/v2/tables/${state.ordersTableId}/records?where=(OrderRef,like,BENCH-%)`, { token });
    }
    console.log(
      `${ep.name.padEnd(46)} n=${String(r.n).padStart(3)} p50=${String(r.latencyMs.p50).padStart(7)}ms p95=${String(r.latencyMs.p95).padStart(7)}ms p99=${String(r.latencyMs.p99).padStart(7)}ms sql=${r.sql.queriesPerRequest ?? '-'}q/${r.sql.dbMsPerRequest ?? '-'}ms`,
    );
  }

  // --- concurrency phase: hot read path, N in flight --------------------
  const conc = { concurrency: CONCURRENCY, requests: CONCURRENT_REQUESTS };
  {
    const pid = serverPid();
    const proc0 = procSample(pid);
    const probe0 = readProbe();
    const lat = [];
    const statuses = {};
    const t0 = performance.now();
    let issued = 0;
    async function worker() {
      while (issued < CONCURRENT_REQUESTS) {
        issued++;
        const res = await call('GET', `/api/v2/tables/${state.ordersTableId}/records?limit=25`, { token });
        lat.push(res.ms);
        statuses[res.status] = (statuses[res.status] || 0) + 1;
      }
    }
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    const wallMs = performance.now() - t0;
    const proc1 = procSample(pid);
    await sleep(400);
    const q = probeDelta(probe0, readProbe());
    const s = summarize(lat);
    conc.latencyMs = Object.fromEntries(Object.entries(s).map(([k, v]) => [k, round(v)]));
    conc.throughputRps = round((lat.length / wallMs) * 1000, 2);
    conc.statuses = statuses;
    conc.sql = { source: q.source, queriesPerRequest: round(q.queries / lat.length, 2), dbMsPerRequest: round(q.queryMs / lat.length, 2) };
    conc.serverCpuUtilPct = proc0.cpuMs != null ? round((((proc1.cpuMs - proc0.cpuMs) / wallMs) * 100), 1) : null;
    conc.serverRssMb = proc1.rssKb ? round(proc1.rssKb / 1024, 1) : null;
    console.log(`concurrency c=${CONCURRENCY}: ${conc.throughputRps} rps, p95=${conc.latencyMs.p95}ms`);
  }

  const env = envInfo(state);
  const outFile = join(outDir, process.env.NC_BENCH_OUT || 'metrics.json');
  writeJson(outFile, {
    env,
    bench: { iters: ITERS, warmup: WARMUP, endpoints: results, concurrency: conc },
  });
  console.log(`metrics: ${outFile}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
