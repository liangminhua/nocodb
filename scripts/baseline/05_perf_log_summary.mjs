#!/usr/bin/env node
/**
 * Turns the backend's own instrumentation output into numbers:
 *  - `[BaseModelSqlv2] execAndParse total=… build=… dbQuery=…` lines (NC_PERF_LOG
 *    / StageTimer) -> per-call stage split for the data read path
 *  - perf-tripwire WARN lines (slow-request / slow-query / query-count /
 *    event-loop-lag / heap-high) -> counts and samples
 *
 * Usage: node scripts/baseline/05_perf_log_summary.mjs [logfile ...]
 * Default input: baselines/perf/backend.log, output baselines/perf/stage-summary.json
 */
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { writeJson, summarize, round, OUT_DIR } from './lib.mjs';

const files = process.argv.slice(2);
const inputs = files.length ? files : [join(OUT_DIR, 'perf', 'backend.log')];

// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;]*m/g;
const STAGE_LINE = /execAndParse total=([\d.]+)ms ([^|]+)\| rows=(\d+) client=(\w+)/;
const TRIPWIRE = /\[Perf\].*?(slow-request|slow-query|query-count|event-loop-lag|heap-high|large-payload|large-value) (.*)/;

const calls = [];
const tripwires = {};
const tripwireSamples = [];

for (const file of inputs) {
  if (!existsSync(file)) {
    console.warn(`skip missing ${file}`);
    continue;
  }
  const text = readFileSync(file, 'utf8').replace(ANSI, '');
  for (const line of text.split('\n')) {
    const m = STAGE_LINE.exec(line);
    if (m) {
      const stages = {};
      for (const part of m[2].trim().split(/\s+/)) {
        const [k, v] = part.split('=');
        if (k && v) stages[k] = Number(v);
      }
      calls.push({
        total: Number(m[1]),
        stages,
        rows: Number(m[3]),
        client: m[4],
        file,
      });
      continue;
    }
    const t = TRIPWIRE.exec(line);
    if (t) {
      tripwires[t[1]] = (tripwires[t[1]] || 0) + 1;
      if (tripwireSamples.length < 20) tripwireSamples.push({ kind: t[1], detail: t[2].slice(0, 300), file });
    }
  }
}

if (!calls.length) {
  console.log('no execAndParse lines found');
}

const totals = calls.map((c) => c.total);
const db = calls.map((c) => c.stages.dbQuery ?? 0);
const stageNames = new Set();
for (const c of calls) for (const k of Object.keys(c.stages)) stageNames.add(k);

const stageShare = {};
for (const name of stageNames) {
  const sum = calls.reduce((a, c) => a + (c.stages[name] ?? 0), 0);
  stageShare[name] = round(sum, 1);
}

const byRows = {};
for (const c of calls) {
  const bucket = c.rows <= 1 ? '1' : c.rows <= 25 ? '2-25' : c.rows <= 100 ? '26-100' : c.rows <= 500 ? '101-500' : '>500';
  (byRows[bucket] ||= []).push(c);
}

const out = {
  generated_at: new Date().toISOString(),
  inputs,
  calls: calls.length,
  totalMs: Object.fromEntries(Object.entries(summarize(totals)).map(([k, v]) => [k, round(v)])),
  dbQueryMs: Object.fromEntries(Object.entries(summarize(db)).map(([k, v]) => [k, round(v)])),
  stageTotalsMs: stageShare,
  byRows: Object.fromEntries(
    Object.entries(byRows).map(([bucket, list]) => [
      bucket,
      {
        calls: list.length,
        totalP50: round(summarize(list.map((c) => c.total)).p50),
        totalP95: round(summarize(list.map((c) => c.total)).p95),
        dbQueryP50: round(summarize(list.map((c) => c.stages.dbQuery ?? 0)).p50),
      },
    ]),
  ),
  tripwires,
  tripwireSamples,
};
const outFile = join(OUT_DIR, 'perf', 'stage-summary.json');
writeJson(outFile, out);
console.log(`calls=${calls.length} totalP50=${out.totalMs.p50}ms dbQueryP50=${out.dbQueryMs.p50}ms tripwires=${JSON.stringify(tripwires)}`);
console.log(`written: ${outFile}`);
