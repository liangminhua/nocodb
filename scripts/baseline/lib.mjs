// Shared helpers for the contract/perf baseline harness.
// Dependency-free: uses the Node 24 global fetch, so no extra packages are needed.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const ROOT = process.env.NC_REPO_ROOT || process.cwd();
export const BASE_URL = process.env.NC_BASE_URL || 'http://127.0.0.1:8080';
export const OUT_DIR = process.env.NC_BASELINE_OUT || join(ROOT, 'baselines');
export const STATE_FILE = join(OUT_DIR, 'state.json');
export const EMAIL = process.env.NC_BASELINE_EMAIL || 'baseline@nocodb.local';
export const PASSWORD = process.env.NC_BASELINE_PASSWORD || 'Baseline#12345';

export function ensureDir(p) {
  mkdirSync(p, { recursive: true });
  return p;
}

export function readJson(p, fallback) {
  try {
    return JSON.parse(readFileSync(p, 'utf8'));
  } catch {
    return fallback;
  }
}

export function writeJson(p, value) {
  ensureDir(dirname(p));
  writeFileSync(p, JSON.stringify(value, null, 2) + '\n');
  return p;
}

export function loadState() {
  return readJson(STATE_FILE, null);
}

export function saveState(state) {
  return writeJson(STATE_FILE, state);
}

export class HttpError extends Error {
  constructor(method, path, status, body) {
    super(`${method} ${path} -> ${status}: ${String(body).slice(0, 400)}`);
    this.status = status;
    this.body = body;
  }
}

// Single API call. Returns { status, headers, body, ms } and never throws on 4xx/5xx.
export async function call(method, path, { token, body, headers = {}, raw = false } = {}) {
  const h = { ...headers };
  if (token) h['xc-auth'] = token;
  let payload;
  if (body !== undefined) {
    if (body instanceof FormData) {
      payload = body;
    } else {
      h['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    }
  }
  const t0 = performance.now();
  const res = await fetch(BASE_URL + path, { method, headers: h, body: payload });
  const text = await res.text();
  const ms = performance.now() - t0;
  let parsed = text;
  if (!raw) {
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = text;
    }
  }
  const out = {
    status: res.status,
    ms,
    headers: Object.fromEntries(res.headers.entries()),
    body: parsed,
  };
  if (res.status >= 400) {
    // 404 on optional endpoints is expected while probing; caller decides.
    out.error = `${method} ${path} -> ${res.status}`;
  }
  return out;
}

// Same as call() but throws on status >= 400.
export async function must(method, path, opts) {
  const res = await call(method, path, opts);
  if (res.status >= 400) throw new HttpError(method, path, res.status, JSON.stringify(res.body));
  return res;
}

export async function login() {
  const signup = await call('POST', '/api/v1/auth/user/signup', {
    body: { email: EMAIL, password: PASSWORD },
  });
  if (signup.status < 400 && signup.body?.token) return signup.body.token;
  const signin = await call('POST', '/api/v1/auth/user/signin', {
    body: { email: EMAIL, password: PASSWORD },
  });
  if (signin.body?.token) return signin.body.token;
  throw new Error(
    `cannot authenticate: signup=${signup.status} signin=${signin.status} ${JSON.stringify(
      signin.body,
    ).slice(0, 300)}`,
  );
}

export function percentile(sorted, p) {
  if (!sorted.length) return null;
  if (sorted.length === 1) return sorted[0];
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

export function summarize(samples) {
  const s = [...samples].sort((a, b) => a - b);
  const sum = s.reduce((a, b) => a + b, 0);
  return {
    n: s.length,
    min: s[0] ?? null,
    p50: percentile(s, 0.5),
    p90: percentile(s, 0.9),
    p95: percentile(s, 0.95),
    p99: percentile(s, 0.99),
    max: s.at(-1) ?? null,
    mean: s.length ? sum / s.length : null,
  };
}

export const round = (v, d = 2) => (typeof v === 'number' && Number.isFinite(v) ? Number(v.toFixed(d)) : v);

// Best-effort read of the server's /proc counters; the server is a child node process
// started by `pnpm start:backend`, so the pid is discovered from `ps`.
export function serverPid() {
  if (process.env.NC_SERVER_PID) return Number(process.env.NC_SERVER_PID);
  return null;
}

const CLK_TCK = 100;

// { cpuMs, rssKb } sampled from /proc for a pid, or nulls when unavailable.
export function procSample(pid) {
  if (!pid) return { cpuMs: null, rssKb: null };
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    const close = stat.lastIndexOf(')');
    const fields = stat.slice(close + 2).split(' ');
    // After comm: state(0) ppid(1) ... utime=13, stime=14 in proc(5) order minus the first two.
    const utime = Number(fields[11]);
    const stime = Number(fields[12]);
    const status = readFileSync(`/proc/${pid}/status`, 'utf8');
    const rssKb = Number(/VmRSS:\s+(\d+)/.exec(status)?.[1] ?? 0);
    return { cpuMs: ((utime + stime) * 1000) / CLK_TCK, rssKb: rssKb || null };
  } catch {
    return { cpuMs: null, rssKb: null };
  }
}

export function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

export const nowIso = () => new Date().toISOString();
