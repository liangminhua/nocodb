#!/usr/bin/env node
/**
 * Captures golden response samples for the core endpoint set against the
 * running instance. Every sample records method, path, status, selected
 * response headers and the parsed body (raw text for CSV/HTML/binary).
 *
 * Samples are persisted to baselines/contract/golden/<name>.json plus an
 * index at baselines/contract/golden-index.json.
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  call,
  must,
  login,
  loadState,
  writeJson,
  ensureDir,
  OUT_DIR,
  EMAIL,
  PASSWORD,
} from './lib.mjs';

const goldenDir = () => ensureDir(join(OUT_DIR, 'contract', 'golden'));

// Response headers worth diffing in a contract check.
const KEEP_HEADERS = [
  'content-type',
  'xc-db-response',
  'etag',
  'x-ratelimit-limit',
  'x-ratelimit-remaining',
];

function pick(headers) {
  const out = {};
  for (const [k, v] of Object.entries(headers || {})) {
    if (KEEP_HEADERS.includes(k)) out[k] = v;
  }
  return out;
}

const PNG_1x1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

function multipart(fields, file) {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  form.append('file', new Blob([PNG_1x1], { type: 'image/png' }), file);
  return form;
}

async function main() {
  const state = loadState();
  if (!state?.baseId) throw new Error('run 00_seed.mjs first');
  const index = [];
  const dir = goldenDir();
  // Signing in mints a new token and invalidates the previous one (token_version
  // rotation), so the samples after the signin call must use the fresh token.
  let token = await login();

  async function record(name, method, path, opts = {}, transform) {
    const res = await call(method, path, { token, ...opts });
    const body = transform ? transform(res.body) : res.body;
    const sample = {
      name,
      request: { method, path, body: opts.body instanceof FormData ? '<multipart>' : opts.body ?? null },
      status: res.status,
      durationMs: Number(res.ms.toFixed(2)),
      headers: pick(res.headers),
      body,
    };
    if (res.status >= 400) sample.error = res.error;
    writeJson(join(dir, `${name}.json`), sample);
    index.push({ name, method, path, status: res.status, durationMs: sample.durationMs, bytes: JSON.stringify(body ?? '').length });
    console.log(`${String(res.status).padEnd(4)} ${method.padEnd(6)} ${path} -> ${name}`);
    return res;
  }

  // --- auth -------------------------------------------------------------
  const signin = await record('auth-signin', 'POST', '/api/v1/auth/user/signin', {
    body: { email: EMAIL, password: PASSWORD },
  }, (b) => ({ token: b?.token ? '<redacted jwt>' : null }));
  if (signin.body?.token) token = signin.body.token;
  await record('auth-signup-conflict', 'POST', '/api/v1/auth/user/signup', {
    body: { email: EMAIL, password: PASSWORD },
  });
  await record('auth-me', 'GET', '/api/v1/auth/user/me');
  await record('auth-sessions', 'GET', '/api/v2/auth/user/sessions');
  await record('auth-token-bad', 'GET', '/api/v1/db/meta/projects/', { token: 'invalid.token.value' });

  // --- instance / meta --------------------------------------------------
  await record('meta-nocodb-info-v1', 'GET', '/api/v1/db/meta/nocodb/info');
  await record('meta-nocodb-info-v2', 'GET', '/api/v2/meta/nocodb/info');
  await record('meta-base-list', 'GET', '/api/v1/db/meta/projects/');
  await record('meta-base-get', 'GET', `/api/v1/db/meta/projects/${state.baseId}`);
  await record('meta-table-list', 'GET', `/api/v1/db/meta/projects/${state.baseId}/tables`);
  await record('meta-table-get-orders', 'GET', `/api/v2/meta/tables/${state.ordersTableId}`);
  await record('meta-view-list-orders', 'GET', `/api/v1/db/meta/tables/${state.ordersTableId}/views`);
  await record('meta-view-list-v2', 'GET', `/api/v2/meta/tables/${state.ordersTableId}/views`);
  await record('meta-views-filters', 'GET', `/api/v1/db/meta/views/${state.ordersPaidViewId}/filters`);
  await record('meta-views-sorts', 'GET', `/api/v1/db/meta/views/${state.ordersPaidViewId}/sorts`);
  await record('meta-views-columns', 'GET', `/api/v1/db/meta/views/${state.ordersPaidViewId}/columns`);

  // --- v1 data (alias family) ------------------------------------------
  const v1List = await record(
    'v1-data-list',
    'GET',
    `/api/v1/db/data/noco/${state.baseId}/${state.ordersTableId}?limit=5&page=1`,
  );
  const firstRowId = v1List.body?.list?.[0]?.Id;
  if (firstRowId != null) {
    await record('v1-data-read-one', 'GET', `/api/v1/db/data/noco/${state.baseId}/${state.ordersTableId}/${firstRowId}`);
  }
  const created = await record('v1-data-create', 'POST', `/api/v1/db/data/noco/${state.baseId}/${state.ordersTableId}`, {
    body: { OrderRef: 'GOLDEN-V1', CustomerEmail: 'golden@example.test', Amount: '10.00', Status: 'pending' },
  });
  if (created.body?.Id != null) {
    await record('v1-data-update', 'PATCH', `/api/v1/db/data/noco/${state.baseId}/${state.ordersTableId}/${created.body.Id}`, {
      body: { Status: 'paid' },
    });
    await record('v1-data-delete', 'DELETE', `/api/v1/db/data/noco/${state.baseId}/${state.ordersTableId}/${created.body.Id}`);
  }
  await record('v1-data-count', 'GET', `/api/v1/db/data/noco/${state.baseId}/${state.ordersTableId}/count`);
  await record('v1-data-groupby', 'GET', `/api/v1/db/data/noco/${state.baseId}/${state.ordersTableId}/groupby?column_name=Status&limit=10`);
  await record('v1-data-view-query', 'GET', `/api/v1/db/data/noco/${state.baseId}/${state.ordersTableId}/views/PaidOrders?limit=5`);

  // --- v2 data ----------------------------------------------------------
  await record('v2-records-list', 'GET', `/api/v2/tables/${state.ordersTableId}/records?limit=5`);
  await record('v2-records-count', 'GET', `/api/v2/tables/${state.ordersTableId}/records/count`);
  await record('v2-records-aggregate', 'GET', `/api/v2/tables/${state.ordersTableId}/aggregate?column_name=Amount`);
  await record('v2-records-view-query', 'GET', `/api/v2/tables/${state.ordersTableId}/records?viewId=${state.ordersPaidViewId}&limit=5`);
  await record('v2-records-where-sort', 'GET', `/api/v2/tables/${state.ordersTableId}/records?where=(Status,eq,paid)&sort=-Amount&limit=5`);
  await record('v2-records-fields', 'GET', `/api/v2/tables/${state.ordersTableId}/records?fields=OrderRef,Amount&limit=3`);
  const v2created = await record('v2-records-create', 'POST', `/api/v2/tables/${state.ordersTableId}/records`, {
    body: [{ OrderRef: 'GOLDEN-V2', CustomerEmail: 'golden2@example.test', Amount: 20.5, Status: 'pending' }],
  });
  // v2 create returns [{Id}]; resolve the row id to exercise read/update/delete.
  const v2Id = Array.isArray(v2created.body) ? v2created.body[0]?.Id : v2created.body?.Id;
  if (v2Id != null) {
    await record('v2-records-read-one', 'GET', `/api/v2/tables/${state.ordersTableId}/records/${v2Id}`);
    // v2 patches and deletes through the collection endpoint with an Id in the body.
    await record('v2-records-update', 'PATCH', `/api/v2/tables/${state.ordersTableId}/records`, {
      body: [{ Id: v2Id, Status: 'paid' }],
    });
    await record('v2-records-delete', 'DELETE', `/api/v2/tables/${state.ordersTableId}/records`, {
      body: [{ Id: v2Id }],
    });
  }
  await record('v2-records-404', 'GET', `/api/v2/tables/${state.ordersTableId}/records/99999999`);

  // --- exports ----------------------------------------------------------
  const exportJob = await record('export-csv', 'POST', `/api/v2/export/${state.ordersPaidViewId}/csv`, {
    body: { delimiter: ',', encoding: 'utf-8' },
  });
  const jobId = exportJob.body?.id;
  if (jobId) {
    // The job runs in-process on Bull; poll the jobs list until it settles.
    for (let i = 0; i < 30; i++) {
      const jobs = await call('POST', `/api/v2/jobs/${state.baseId}`, {
        token,
        body: { jobs: [{ id: jobId }] },
      });
      // This endpoint answers with the job array itself, not a `{list}` envelope.
      const job = (Array.isArray(jobs.body) ? jobs.body : jobs.body?.list || []).find(
        (j) => j.id === jobId,
      );
      if (job && (job.status === 'completed' || job.status === 'failed')) {
        writeJson(join(dir, 'export-csv-job.json'), {
          name: 'export-csv-job',
          request: { method: 'POST', path: `/api/v2/jobs/${state.baseId}` },
          status: jobs.status,
          body: job,
        });
        index.push({
          name: 'export-csv-job',
          method: 'POST',
          path: `/api/v2/jobs/${state.baseId}`,
          status: jobs.status,
          durationMs: null,
        });
        console.log(`     export job ${job.status}`);
        // Download the produced file through the temporary download route.
        // `result.url` is already relative to the server root (dltemp/...).
        if (job.result?.url) {
          const dlPath = `/${encodeURI(job.result.url)}`;
          const dl = await call('GET', dlPath, { token, raw: true });
          const text = typeof dl.body === 'string' ? dl.body : String(dl.body ?? '');
          writeJson(join(dir, 'export-csv-download.json'), {
            name: 'export-csv-download',
            request: { method: 'GET', path: dlPath },
            status: dl.status,
            headers: pick(dl.headers),
            firstLines: text.split('\n').slice(0, 3),
            bytes: text.length,
          });
          console.log(`     export download ${dl.status}, ${text.length} bytes`);
        }
        break;
      }
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  await record('export-unknown-view', 'POST', '/api/v2/export/vwnotexist/csv', { body: {} });

  // --- attachments ------------------------------------------------------
  await record('attachment-upload', 'POST', '/api/v2/storage/upload', {
    body: multipart({}, 'golden-1x1.png'),
  }, (b) => b);

  // --- api docs ---------------------------------------------------------
  await record('swagger-v1', 'GET', `/api/v1/db/meta/projects/${state.baseId}/swagger.json`, {}, (b) => ({
    openapi: b?.openapi,
    info: b?.info,
    pathCount: Object.keys(b?.paths || {}).length,
  }));
  await record('swagger-v2', 'GET', `/api/v2/meta/bases/${state.baseId}/swagger.json`, {}, (b) => ({
    openapi: b?.openapi,
    info: b?.info,
    pathCount: Object.keys(b?.paths || {}).length,
  }));
  await record('swagger-v3', 'GET', `/api/v3/meta/bases/${state.baseId}/swagger.json`, {}, (b) => ({
    openapi: b?.openapi,
    info: b?.info,
    pathCount: Object.keys(b?.paths || {}).length,
  }));

  writeJson(join(OUT_DIR, 'contract', 'golden-index.json'), {
    generated_at: new Date().toISOString(),
    baseId: state.baseId,
    ordersTableId: state.ordersTableId,
    samples: index,
  });

  // Raw v1 CSV of a tiny page, kept verbatim for byte-level diffing.
  const csv = await call('GET', `/api/v1/db/data/noco/${state.baseId}/${state.ordersTableId}/csv?limit=3`, { token, raw: true });
  if (csv.status === 200) writeFileSync(join(dir, 'v1-data-csv.txt'), typeof csv.body === 'string' ? csv.body : String(csv.body));

  console.log(`golden samples: ${index.length} -> ${dir}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
