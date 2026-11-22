#!/usr/bin/env node
// Loads the demo league into the LOCAL Supabase database (D-162). It only ever talks to the local
// database container through `docker exec`, so it cannot reach a hosted database.
//
//   npx supabase db reset && npm run seed:demo
//
// The owner login is DEMO_OWNER_EMAIL from .env.local, or demo-owner@example.test.

const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { readOwnerEmail, dbContainerName, psqlArgs, sqlPreamble } = require('./seed-demo-lib');

const root = path.join(__dirname, '..');
const read = (p) => (fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null);

function fail(message) {
  console.error(message);
  process.exit(1);
}

let owner;
try {
  owner = readOwnerEmail(read(path.join(root, '.env.local')));
} catch (e) {
  fail(e.message);
}

const config = read(path.join(root, 'supabase', 'config.toml')) ?? '';
const projectId = config.match(/^\s*project_id\s*=\s*"([^"]+)"/m)?.[1];
if (!projectId) fail('Could not read project_id from supabase/config.toml.');
const container = dbContainerName(projectId);

const running = spawnSync('docker', ['inspect', '-f', '{{.State.Running}}', container], { encoding: 'utf8' });
if (running.status !== 0 || running.stdout.trim() !== 'true') {
  fail('Start the local backend first: npx supabase start');
}

function runSql(file, label) {
  const sql = sqlPreamble(owner) + fs.readFileSync(path.join(root, 'supabase', 'seeds', file), 'utf8');
  const started = Date.now();
  const res = spawnSync('docker', psqlArgs(container), { input: sql, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const out = `${res.stdout ?? ''}${res.stderr ?? ''}`
    .split(/\r?\n/)
    // Drop psql's echo of the owner setting and the CONTEXT lines; keep notices and errors.
    .filter((l) => l.trim() !== '' && l.trim() !== owner && !/^CONTEXT:|^set_config$|^-+$|^\(1 row\)$/.test(l.trim()));
  for (const line of out) console.log(line.replace(/^psql:<stdin>:\d+: /, ''));
  if (res.status !== 0) fail(`${label} failed.`);
  console.log(`${label} done in ${Math.round((Date.now() - started) / 1000)}s.`);
}

console.log(`Loading the demo league (owner: ${owner})…`);
runSql('demo.sql', 'Demo seed');
runSql('demo_check.sql', 'Demo check');
console.log(`Demo league loaded. Sign in as ${owner} / devtest123.`);
