const { readOwnerEmail, dbContainerName, psqlArgs, sqlPreamble } = require('../seed-demo-lib');

it('reads the owner from .env.local or falls back', () => {
  expect(readOwnerEmail('A=1\nDEMO_OWNER_EMAIL="me+owner@mail.test"\n')).toBe('me+owner@mail.test');
  expect(readOwnerEmail(null)).toBe('demo-owner@example.test');
  expect(readOwnerEmail('DEMO_OWNER_EMAIL=\n')).toBe('demo-owner@example.test');
  expect(() => readOwnerEmail('DEMO_OWNER_EMAIL=nope')).toThrow('DEMO_OWNER_EMAIL is not an email address');
});

it('targets only the local container', () => {
  expect(dbContainerName('baseball-scoring-app')).toBe('supabase_db_baseball-scoring-app');
  expect(psqlArgs('c')).toEqual([
    'exec', '-i', 'c', 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-q',
  ]);
});

it('escapes the owner address into a session setting', () => {
  expect(sqlPreamble("o'k@x.test")).toBe("select set_config('demo.owner_email', 'o''k@x.test', false);\n");
});
