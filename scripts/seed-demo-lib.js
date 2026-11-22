// Pure helpers for scripts/seed-demo.js (the local-only demo seed, D-162).

const DEFAULT_OWNER = 'demo-owner@example.test';

/** DEMO_OWNER_EMAIL from a dotenv text (.env.local), or the example.test default. */
function readOwnerEmail(envText) {
  if (!envText) return DEFAULT_OWNER;
  let value = '';
  for (const line of envText.split(/\r?\n/)) {
    const m = line.match(/^\s*DEMO_OWNER_EMAIL\s*=\s*(.*)$/);
    if (m) value = m[1].trim().replace(/^(['"])(.*)\1$/, '$2').trim();
  }
  if (value === '') return DEFAULT_OWNER;
  if (!/^[^@\s]+@[^@\s]+$/.test(value)) throw new Error('DEMO_OWNER_EMAIL is not an email address');
  return value;
}

/** The local Supabase database container for a project id from supabase/config.toml. */
function dbContainerName(projectId) {
  return `supabase_db_${projectId}`;
}

/** docker arguments that run psql inside the local database container, reading SQL from stdin. */
function psqlArgs(container) {
  return ['exec', '-i', container, 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-q'];
}

/** Hands the owner address to demo.sql as a session setting. */
function sqlPreamble(ownerEmail) {
  return `select set_config('demo.owner_email', '${ownerEmail.replace(/'/g, "''")}', false);\n`;
}

module.exports = { DEFAULT_OWNER, readOwnerEmail, dbContainerName, psqlArgs, sqlPreamble };
