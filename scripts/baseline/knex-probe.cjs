/**
 * Query-count/latency probe for the perf baseline.
 *
 * Loaded with `--require` (NODE_OPTIONS) into the backend process. It does not
 * touch business code: it hooks `require('knex')` before the app bundle loads
 * it (knex is an externals dependency of the rspack bundle) and attaches the
 * same knex events the repo's own tripwires use ('query' / 'query-response').
 *
 * Emits cumulative counters to `<NC_PROBE_FILE>.<pid>` (JSON) every 200ms so the
 * bench client can compute per-endpoint deltas:
 *   { queries, queryMs, statements: { "<sql head>": count } }
 * One file per pid: the rspack child processes (ts-checker workers) inherit
 * NODE_OPTIONS, so a single shared file would be overwritten by them.
 *
 * Off unless both NC_PROBE_FILE and NC_PROBE=1 are set.
 */
'use strict';

const Module = require('module');
const fs = require('fs');
const { performance } = require('perf_hooks');
const { threadId } = require('worker_threads');

if (process.env.NC_PROBE !== '1' || !process.env.NC_PROBE_FILE) return;

const outFile = `${process.env.NC_PROBE_FILE}.${process.pid}.${threadId}`;
const HEAD_LEN = 120;

const stats = {
  counts: true,
  loads: 0,
  knexLoads: 0,
  queries: 0,
  queryMs: 0,
  statements: {},
  knexInstances: 0,
  // Driver-level counters (sqlite3): the authoritative statement count here,
  // because NocoDB's knex wrappers clone instances (withUserParams), which
  // detaches knex-level listeners from the instance that actually runs reads.
  driverQueries: 0,
  driverMs: 0,
  driverStatements: {},
  driverPatched: false,
};

const inflight = new Map();

function sqlHead(sql) {
  return String(sql || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, HEAD_LEN);
}

// sqlite3.Database exposes all/run/get/each/exec with (sql, [bindings], cb).
// Timing them captures every statement the app sends, whichever knex wrapper
// issued it.
function patchSqlite3(Database) {
  if (!Database || Database.__ncProbePatched) return;
  const proto = Database.prototype;
  for (const method of ['all', 'run', 'get', 'each', 'exec']) {
    const original = proto[method];
    if (typeof original !== 'function') continue;
    proto[method] = function (sql, ...rest) {
      const hasCb = rest.length > 0 && typeof rest[rest.length - 1] === 'function';
      const head = sqlHead(sql);
      const t0 = performance.now();
      const record = () => {
        stats.driverQueries++;
        stats.driverMs += performance.now() - t0;
        stats.driverStatements[head] = (stats.driverStatements[head] || 0) + 1;
      };
      if (!hasCb) {
        record();
        return original.call(this, sql, ...rest);
      }
      const cb = rest.pop();
      return original.call(this, sql, ...rest, function (err, ...args) {
        record();
        return cb.call(this, err, ...args);
      });
    };
  }
  Database.__ncProbePatched = true;
  stats.driverPatched = true;
}

function instrument(kn) {
  stats.knexInstances++;
  kn.on('query', (q) => {
    stats.queries++;
    const head = sqlHead(q.sql);
    stats.statements[head] = (stats.statements[head] || 0) + 1;
    if (q && q.__knexQueryUid) {
      if (inflight.size > 20000) inflight.clear();
      inflight.set(q.__knexQueryUid, performance.now());
    }
  });
  const done = (q) => {
    if (!q || !q.__knexQueryUid) return;
    const t0 = inflight.get(q.__knexQueryUid);
    if (t0 === undefined) return;
    inflight.delete(q.__knexQueryUid);
    stats.queryMs += performance.now() - t0;
  };
  kn.on('query-response', (_r, q) => done(q));
  kn.on('query-error', (_e, q) => done(q));
}

// Wraps the knex module so every created instance is instrumented; every other
// export (Client, QueryBuilder, …) passes through untouched.
//
// The app uses both forms: `import { knex } from 'knex'` (CustomKnex.ts) and the
// default export. Wrapping only the module object would miss the named import,
// because `module.knex` is the raw factory, so the `get` trap wraps it too.
function wrapFactory(original) {
  const wrapped = new Proxy(original, {
    apply(target, thisArg, args) {
      const kn = Reflect.apply(target, thisArg, args);
      try {
        instrument(kn);
      } catch {
        /* metrics only: never break the app */
      }
      return kn;
    },
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);
      if (
        (prop === 'knex' || prop === 'default') &&
        typeof value === 'function' &&
        !value.__ncProbeWrapped
      ) {
        return wrapFactory(value);
      }
      return value;
    },
  });
  Object.defineProperty(wrapped, '__ncProbeWrapped', { value: true });
  return wrapped;
}

const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  stats.loads++;
  if (request === 'knex') stats.knexLoads++;
  const exp = origLoad.apply(this, arguments);
  if (request === 'knex' && typeof exp === 'function' && !exp.__ncProbeWrapped) {
    return wrapFactory(exp);
  }
  if (request === 'sqlite3' && exp && exp.Database) {
    try {
      patchSqlite3(exp.Database);
    } catch {
      /* metrics only */
    }
  }
  return exp;
};

function snapshot() {
  return {
    ts: Date.now(),
    pid: process.pid,
    threadId,
    loads: stats.loads,
    knexLoads: stats.knexLoads,
    queries: stats.queries,
    queryMs: Number(stats.queryMs.toFixed(2)),
    knexInstances: stats.knexInstances,
    statements: stats.statements,
    driverQueries: stats.driverQueries,
    driverMs: Number(stats.driverMs.toFixed(2)),
    driverStatements: stats.driverStatements,
    driverPatched: stats.driverPatched,
  };
}

function flush() {
  try {
    fs.writeFileSync(outFile, JSON.stringify(snapshot()));
  } catch {
    /* metrics only: a failed write must never break the app */
  }
}

// Small object, written twice a second: the bench reads cumulative deltas.
setInterval(flush, 200).unref();

process.on('exit', flush);
process.on('SIGTERM', flush);
