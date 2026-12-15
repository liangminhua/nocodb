#!/usr/bin/env node
/**
 * Exports the OpenAPI specs the running instance actually serves, for v1/v2/v3.
 *
 *  - Served (per-base, auth-derived):  /api/v{1,2,3}/.../swagger.json
 *  - Shipped static templates:         packages/nocodb/src/schema/swagger*.json
 *
 * The served specs are per-base: paths for the base's own tables are injected
 * from live metadata, so they are the authoritative contract snapshot.
 * Static templates are kept alongside to show what is checked into the repo.
 */
import { copyFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { must, login, loadState, writeJson, ensureDir, OUT_DIR } from './lib.mjs';

const crypto = await import('node:crypto');

const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

async function main() {
  const state = loadState();
  if (!state?.baseId) throw new Error('run 00_seed.mjs first (baselines/state.json missing)');
  const token = await login();
  const dir = ensureDir(join(OUT_DIR, 'contract', 'openapi'));

  const out = { generated_at: new Date().toISOString(), baseId: state.baseId, specs: {} };

  const targets = [
    { version: 'v1', path: `/api/v1/db/meta/projects/${state.baseId}/swagger.json` },
    { version: 'v2', path: `/api/v2/meta/bases/${state.baseId}/swagger.json` },
    { version: 'v3', path: `/api/v3/meta/bases/${state.baseId}/swagger.json` },
  ];

  for (const t of targets) {
    const res = await must('GET', t.path, { token });
    const file = join(dir, `openapi-${t.version}.json`);
    writeJson(file, res.body);
    const paths = Object.keys(res.body?.paths || {});
    out.specs[t.version] = {
      endpoint: t.path,
      file,
      openapi: res.body?.openapi ?? res.body?.swagger ?? null,
      info: res.body?.info ?? null,
      pathCount: paths.length,
      schemaCount: Object.keys(res.body?.components?.schemas || {}).length,
      sha256: sha(Buffer.from(JSON.stringify(res.body))),
      perBasePaths: paths.filter((p) => /tables|views/.test(p)).length,
    };
    console.log(`${t.version}: ${paths.length} paths, ${out.specs[t.version].schemaCount} schemas`);
  }

  // Static templates checked into the repo (not base-expanded).
  const schemaDir = join(process.env.NC_REPO_ROOT || process.cwd(), 'packages/nocodb/src/schema');
  out.staticTemplates = {};
  for (const f of ['swagger.json', 'swagger-v2.json', 'swagger-v3.json']) {
    try {
      const buf = readFileSync(join(schemaDir, f));
      copyFileSync(join(schemaDir, f), join(dir, `static-${f}`));
      const doc = JSON.parse(buf.toString('utf8'));
      out.staticTemplates[f] = {
        file: join(dir, `static-${f}`),
        openapi: doc.openapi ?? doc.swagger ?? null,
        pathCount: Object.keys(doc.paths || {}).length,
        sha256: sha(buf),
      };
      console.log(`static ${f}: ${out.staticTemplates[f].pathCount} paths`);
    } catch (e) {
      out.staticTemplates[f] = { error: e.message };
    }
  }

  writeJson(join(OUT_DIR, 'contract', 'openapi-manifest.json'), out);
  console.log(`written: ${join(OUT_DIR, 'contract', 'openapi-manifest.json')}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
