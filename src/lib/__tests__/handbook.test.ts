/// <reference types="node" />
/**
 * Drift check for the handbook (docs/handbook/). It keeps the mechanical part of the handbook
 * honest: every migration, every `public` database function and every `public` view must be
 * named on the data model page, and every page the handbook README lists must exist. See
 * "Keeping it current" in docs/handbook/README.md.
 *
 * What it does not do: it does not look for stale entries (documented objects that were since
 * dropped), it does not follow `alter ... rename`, and "named" means the name appears on the
 * page as a whole word, not that the description is right. Review covers the rest.
 */
import * as fs from 'fs';
import * as path from 'path';

const ROOT = path.resolve(__dirname, '..', '..', '..');
const HANDBOOK = path.join(ROOT, 'docs', 'handbook');
const MIGRATIONS = path.join(ROOT, 'supabase', 'migrations');
const DATA_MODEL_PAGE = 'docs/handbook/data-model.md';

const read = (file: string) => fs.readFileSync(file, 'utf8');

/** Migration files in the order Supabase applies them (by file name). */
function migrationFiles(): string[] {
  return fs
    .readdirSync(MIGRATIONS)
    .filter((name) => name.endsWith('.sql'))
    .sort();
}

const IDENT = String.raw`(?:"[^"]+"|[a-z0-9_]+)`;

/** Strips the quotes from a quoted identifier; an unquoted one is lower-cased (as Postgres does). */
const unquote = (id: string) => (id.startsWith('"') ? id.slice(1, -1) : id.toLowerCase());

/** Splits on commas that are not inside parentheses or single quotes. */
function splitTopLevel(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let inQuote = false;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "'") inQuote = !inQuote;
    else if (inQuote) continue;
    else if (ch === '(') depth++;
    else if (ch === ')') depth--;
    else if (ch === ',' && depth === 0) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

/** How many input arguments a parameter list has. `afterOpen` is the text just after the `(`. */
function countArgs(afterOpen: string): number {
  let depth = 1;
  let inQuote = false;
  let end = afterOpen.length;
  for (let i = 0; i < afterOpen.length; i++) {
    const ch = afterOpen[i];
    if (ch === "'") inQuote = !inQuote;
    else if (inQuote) continue;
    else if (ch === '(') depth++;
    else if (ch === ')' && --depth === 0) {
      end = i;
      break;
    }
  }
  const inner = afterOpen.slice(0, end).trim();
  if (!inner) return 0;
  // OUT parameters are not part of the signature that `drop function` names.
  return splitTopLevel(inner).filter((arg) => !/^\s*out\s/i.test(arg)).length;
}

type Parsed = { schema: string | null; name: string; arity: number | null };

/** Reads `[schema.]name[(args)]` from the start of `text`. */
function parseObject(text: string): Parsed | null {
  const match = new RegExp(`^\\s*(?:(${IDENT})\\s*\\.\\s*)?(${IDENT})\\s*(\\()?`, 'i').exec(text);
  if (!match) return null;
  return {
    schema: match[1] ? unquote(match[1]) : null,
    name: unquote(match[2]),
    arity: match[3] ? countArgs(text.slice(match[0].length)) : null,
  };
}

/**
 * Names of the `public` functions or views that exist once the given migrations have run, in
 * order: created (or replaced) by some migration and not dropped by a later statement.
 *
 * It copes with unqualified names (they land in `public`), quoted names, `drop` statements with
 * several names, and overloaded functions (a function is tracked by name and argument count, so
 * dropping one overload does not hide another).
 */
function liveObjects(kind: 'function' | 'view', sqlFiles: string[]): string[] {
  const statement = /\b(create(?:\s+or\s+replace)?|drop)\s+(?:materialized\s+)?(function|view)\s+(?:if\s+(?:not\s+)?exists\s+)?([^;]*)/gi;
  const live = new Map<string, Set<number>>();
  for (const sql of sqlFiles) {
    for (const [, verb, objectKind, rest] of sql.matchAll(statement)) {
      if (objectKind.toLowerCase() !== kind) continue;
      const isCreate = verb.toLowerCase().startsWith('create');
      // `create` names one object; `drop` may name several, separated by commas.
      for (const item of isCreate ? [rest] : splitTopLevel(rest)) {
        const parsed = parseObject(item);
        if (!parsed || (parsed.schema !== null && parsed.schema !== 'public')) continue;
        const arity = kind === 'view' ? 0 : parsed.arity;
        const arities = live.get(parsed.name) ?? new Set<number>();
        if (isCreate) {
          arities.add(arity ?? 0);
          live.set(parsed.name, arities);
        } else if (arity === null) {
          live.delete(parsed.name); // `drop function name` with no argument list drops the only overload
        } else {
          arities.delete(arity);
          if (arities.size === 0) live.delete(parsed.name);
        }
      }
    }
  }
  return [...live.keys()].sort();
}

const migrationSql = () => migrationFiles().map((file) => read(path.join(MIGRATIONS, file)));

/** Whether `name` appears in `text` as a whole word (so `_lineup` is not found in `_lineup_slot_after`). */
function mentions(text: string, name: string): boolean {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![A-Za-z0-9_])${escaped}(?![A-Za-z0-9_])`).test(text);
}

describe('handbook drift check', () => {
  const dataModel = read(path.join(ROOT, DATA_MODEL_PAGE));

  it('lists every migration file in the data model page', () => {
    const files = migrationFiles();
    expect(files.length).toBeGreaterThan(0);

    const missing = files
      .filter((file) => !dataModel.includes(file))
      .map((file) => `Migration ${file} is not listed: add it to "Migration history" in ${DATA_MODEL_PAGE}`);
    expect(missing).toEqual([]);
  });

  it('documents every public database function in the data model page', () => {
    const functions = liveObjects('function', migrationSql());
    expect(functions.length).toBeGreaterThan(0);

    const missing = functions
      .filter((name) => !mentions(dataModel, name))
      .map(
        (name) =>
          `Function public.${name} is not documented: describe it under "Functions (RPCs)" or "Trigger functions" in ${DATA_MODEL_PAGE}`
      );
    expect(missing).toEqual([]);
  });

  it('documents every public view in the data model page', () => {
    const views = liveObjects('view', migrationSql());
    expect(views.length).toBeGreaterThan(0);

    const missing = views
      .filter((name) => !mentions(dataModel, name))
      .map((name) => `View public.${name} is not documented: add a row to the "Views" table in ${DATA_MODEL_PAGE}`);
    expect(missing).toEqual([]);
  });

  it('has every page listed in the handbook README', () => {
    const readme = read(path.join(HANDBOOK, 'README.md'));
    const section = readme.split(/^## Pages\s*$/m)[1]?.split(/^## /m)[0] ?? '';
    const pages = [...section.matchAll(/\]\(([^)#]+\.md)\)/g)].map((match) => match[1]);
    expect(pages.length).toBeGreaterThan(0);

    const missing = pages
      .filter((page) => !fs.existsSync(path.join(HANDBOOK, page)))
      .map((page) => `docs/handbook/${page} is listed in the "Pages" table of docs/handbook/README.md but does not exist: write the page or remove its row`);
    expect(missing).toEqual([]);
  });
});

describe('liveObjects (the SQL reader behind the checks)', () => {
  it('sees unqualified, quoted and overloaded functions, and ignores other schemas', () => {
    const sql = `
      create function plain(a int) returns int language sql as $$ select 1; $$;
      create or replace function public."Quoted"() returns int language sql as $$ select 1; $$;
      create function public.over(a int) returns int language sql as $$ select 1; $$;
      create function public.over(a int, b int) returns int language sql as $$ select 1; $$;
      create function private.hidden() returns int language sql as $$ select 1; $$;
    `;
    expect(liveObjects('function', [sql])).toEqual(['Quoted', 'over', 'plain']);
  });

  it('applies a multi-name drop and drops only the named overload', () => {
    const sql = `
      create function public.a() returns int language sql as $$ select 1; $$;
      create function public.b(x int) returns int language sql as $$ select 1; $$;
      create function public.over(x int) returns int language sql as $$ select 1; $$;
      create function public.over(x int, y int) returns int language sql as $$ select 1; $$;
      drop function if exists public.a(), public.b(int);
      drop function public.over(int, int);
    `;
    expect(liveObjects('function', [sql])).toEqual(['over']);
  });

  it('tracks views across drop and re-create', () => {
    const first = 'create view public.v_a as select 1; create view v_b as select 1;';
    const second = 'drop view public.v_a, public.v_b; create view public.v_a as select 2;';
    expect(liveObjects('view', [first, second])).toEqual(['v_a']);
  });
});
