// ReMoment production D1 guard. No user data is read, and historical SQL is never replayed.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const database = 'online-uspomene-db';
const legacy = new Set([
  '0002_upload_safety.sql',
  '0003_event_options.sql',
  '0004_organizers.sql',
  '0006_guests.sql',
]);
const files = readdirSync(resolve(root, 'migrations'))
  .filter((f) => /^\d+_.*\.sql$/.test(f))
  .sort();
const sql = (f) => readFileSync(resolve(root, 'migrations', f), 'utf8');
const queries = [
  "SELECT name,sql FROM sqlite_master WHERE type='table' AND name NOT GLOB 'sqlite_*' AND name NOT GLOB '_cf_*' ORDER BY name",
  `SELECT m.name AS tbl,p.name AS col,upper(p.type) AS type,p."notnull" AS nn,p.dflt_value AS def,p.pk
   FROM sqlite_master m JOIN pragma_table_info(m.name) p WHERE m.type='table' AND m.name NOT GLOB 'sqlite_*' AND m.name NOT GLOB '_cf_*' ORDER BY m.name,p.cid`,
  `SELECT m.name AS tbl,l.name AS idx,l."unique" AS uq,l.partial,l.origin,i.seqno,i.name AS col
   FROM sqlite_master m JOIN pragma_index_list(m.name) l JOIN pragma_index_info(l.name) i
   WHERE m.type='table' AND m.name NOT GLOB 'sqlite_*' AND m.name NOT GLOB '_cf_*' ORDER BY m.name,l.name,i.seqno`,
  `SELECT m.name AS tbl,f."from" AS col,f."table" AS target,f."to" AS target_col,f.on_update,f.on_delete
   FROM sqlite_master m JOIN pragma_foreign_key_list(m.name) f WHERE m.type='table' AND m.name NOT GLOB 'sqlite_*' AND m.name NOT GLOB '_cf_*' ORDER BY m.name,f.id,f.seq`,
  "SELECT name FROM sqlite_master WHERE type='index' AND sql IS NOT NULL ORDER BY name",
];
const normalize = (value) =>
  String(value ?? '')
    .replace(/\s+/g, '')
    .toLowerCase();
const normalizedDefault = (value) =>
  value == null
    ? null
    : String(value)
        .trim()
        .replace(/^\((.*)\)$/s, '$1')
        .replace(/\s+/g, '');
const key = (row) => JSON.stringify(row);
function indexGroups(rows) {
  const groups = new Map();
  for (const r of rows) {
    const k = r.tbl + ':' + r.idx;
    if (!groups.has(k))
      groups.set(k, {
        tbl: r.tbl,
        idx: r.idx,
        uq: r.uq,
        partial: r.partial,
        origin: r.origin,
        cols: [],
      });
    groups.get(k).cols.push([r.seqno, r.col]);
  }
  return [...groups.values()].map((g) => ({
    ...g,
    cols: g.cols.sort((a, b) => a[0] - b[0]).map((c) => c[1]),
  }));
}
export function catalog(results) {
  return {
    tables: new Map(results[0].map((r) => [r.name, r.sql])),
    columns: results[1].map((r) => ({
      tbl: r.tbl,
      col: r.col,
      type: r.type,
      nn: r.nn,
      def: normalizedDefault(r.def),
      pk: r.pk,
    })),
    indexes: indexGroups(results[2]),
    foreignKeys: results[3].map((r) => ({
      tbl: r.tbl,
      col: r.col,
      target: r.target,
      target_col: r.target_col,
      on_update: r.on_update,
      on_delete: r.on_delete,
    })),
    namedIndexes: new Set(results[4].map((r) => r.name)),
  };
}
export const localCatalog = (db) => catalog(queries.map((q) => db.prepare(q).all()));
const diff = (before, after) => after.filter((r) => !before.some((b) => key(b) === key(r)));
function indexMatches(expected, actual) {
  return (
    expected.tbl === actual.tbl &&
    expected.uq === actual.uq &&
    expected.partial === actual.partial &&
    key(expected.cols) === key(actual.cols) &&
    (expected.origin !== 'c' || expected.idx === actual.idx)
  );
}
export function expectedChanges() {
  const db = new DatabaseSync(':memory:');
  const required = new Map();
  try {
    for (const f of files) {
      const before = localCatalog(db);
      db.exec(sql(f));
      if (!/^000[2-9]_/.test(f)) continue;
      const after = localCatalog(db);
      const tables = [...after.tables.keys()].filter((t) => !before.tables.has(t));
      const columns = diff(before.columns, after.columns);
      const indexes = after.indexes.filter((i) => !before.indexes.some((b) => indexMatches(i, b)));
      const foreignKeys = diff(before.foreignKeys, after.foreignKeys);
      // These CHECK clauses were introduced by 0002; require them, not just column names.
      const checks = f.startsWith('0002_')
        ? [
            ['events', 'CHECK(storage_limit_bytes > 0)'],
            ['events', 'CHECK(retention_days IN (0,30,90))'],
            ['photos', "CHECK(upload_state IN ('uploading','ready'))"],
          ]
        : [];
      const indexSql = new Map(
        indexes
          .filter((i) => i.origin === 'c')
          .map((i) => [
            i.idx,
            db.prepare("SELECT sql FROM sqlite_master WHERE type='index' AND name=?").get(i.idx)
              ?.sql,
          ])
      );
      required.set(f, { tables, columns, indexes, foreignKeys, checks, indexSql });
    }
    return required;
  } finally {
    db.close();
  }
}
// 0006 uses CREATE TABLE IF NOT EXISTS. Earlier installations can have
// stricter NOT NULL constraints and equivalent SQLite UTC time defaults.
function matchesColumn(c, a) {
  if (key(a) === key(c)) return true;
  if (a.tbl !== c.tbl || a.col !== c.col || a.type !== c.type || a.pk !== c.pk) return false;
  const name = c.tbl + '.' + c.col;
  if (c.nn !== 0 || ![0, 1].includes(a.nn)) return false;
  if (name === 'guests.invited')
    return c.def === '1' && ['1', "'1'", 'TRUE'].includes(a.def?.toUpperCase());
  if (!['guests.created_at', 'qr_code_history.replaced_at'].includes(name)) return false;
  return (
    c.def === "datetime('now')" &&
    ["datetime('now')", 'current_timestamp'].includes(a.def?.toLowerCase())
  );
}
export function verify(required, actual) {
  const problems = [];
  const missingIndexes = [];
  for (const t of required.tables) if (!actual.tables.has(t)) problems.push('tablica ' + t);
  for (const c of required.columns) {
    const a = actual.columns.find((item) => item.tbl === c.tbl && item.col === c.col);
    if (!a || !matchesColumn(c, a))
      problems.push(
        'stupac/definicija ' +
          c.tbl +
          '.' +
          c.col +
          ' očekivano ' +
          key(c) +
          ' pronađeno ' +
          (a ? key(a) : 'nedostaje')
      );
  }
  for (const fk of required.foreignKeys)
    if (!actual.foreignKeys.some((a) => key(a) === key(fk)))
      problems.push('veza ' + fk.tbl + '.' + fk.col + ' -> ' + fk.target);
  for (const [t, check] of required.checks)
    if (!normalize(actual.tables.get(t)).includes(normalize(check)))
      problems.push('ograničenje ' + t + ' ' + check);
  for (const i of required.indexes) {
    if (actual.indexes.some((a) => indexMatches(i, a))) continue;
    if (i.origin === 'c' && !actual.namedIndexes.has(i.idx) && required.indexSql.get(i.idx)) {
      missingIndexes.push(
        required.indexSql
          .get(i.idx)
          .replace(/^CREATE\s+(UNIQUE\s+)?INDEX\s+/i, 'CREATE $1INDEX IF NOT EXISTS ')
      );
    } else problems.push('indeks/ograničenje ' + i.tbl + '.' + i.idx);
  }
  return { problems, missingIndexes };
}
function wrangler(args, capture = false) {
  const result = spawnSync(
    process.execPath,
    [resolve(root, 'node_modules/wrangler/bin/wrangler.js'), ...args],
    {
      cwd: root,
      encoding: 'utf8',
      stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit',
      maxBuffer: 8 * 1024 * 1024,
    }
  );
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw new Error('Wrangler nije uspio. Zaustavljam prije sljedećeg koraka.');
  return result.stdout;
}
function execute(command) {
  const data = JSON.parse(
    wrangler(['d1', 'execute', database, '--remote', '--json', '--command', command], true)
  );
  if (!Array.isArray(data) || data.some((r) => r.success !== true || !Array.isArray(r.results)))
    throw new Error('Neočekivan D1 odgovor.');
  return data.map((r) => r.results);
}
function remoteSchema() {
  const results = execute([...queries, 'SELECT name FROM d1_migrations ORDER BY name'].join(';\n'));
  if (results.length !== queries.length + 1) throw new Error('Nedostaje rezultat provjere sheme.');
  return { schema: catalog(results), applied: new Set(results.at(-1).map((r) => r.name)) };
}
function report(remote, required) {
  const records = [];
  let unsafe = false;
  for (const f of files) {
    if (remote.applied.has(f)) {
      if (required.has(f)) {
        const checked = verify(required.get(f), remote.schema);
        if (checked.problems.length || checked.missingIndexes.length) {
          unsafe = true;
          console.log(
            'STOP ' +
              f +
              ' — evidentirana, ali shema nije potpuna: ' +
              [...checked.problems, ...checked.missingIndexes].join('; ')
          );
          continue;
        }
      }
      console.log('OK   ' + f);
      continue;
    }
    if (!legacy.has(f)) {
      console.log('NOVO ' + f + ' — nije primijenjena');
      continue;
    }
    const result = verify(required.get(f), remote.schema);
    records.push({ f, ...result });
    if (result.problems.length) {
      unsafe = true;
      console.log('STOP ' + f + ': ' + result.problems.join('; '));
    } else
      console.log(
        'EVID ' +
          f +
          (result.missingIndexes.length
            ? ' — nedostaju samo sigurni indeksi'
            : ' — struktura postoji')
      );
  }
  return { records, unsafe };
}
function main() {
  const action = process.argv[2] || '--check';
  if (!['--check', '--repair-history', '--deploy'].includes(action))
    throw new Error('Koristi --check, --repair-history ili --deploy.');
  console.log('PRODUKCIJA: ' + database + ' (remote)');
  const required = expectedChanges();
  let remote = remoteSchema();
  const result = report(remote, required);
  if (result.unsafe)
    throw new Error(
      'Struktura stare migracije nije potvrđena. Ništa nije evidentirano. Pošalji STOP rezultat.'
    );
  if (action === '--check') return;
  if (action === '--repair-history') {
    // All historical structures must validate before ANY history entry is written.
    const addIndexes = [...new Set(result.records.flatMap((r) => r.missingIndexes))];
    if (addIndexes.length) execute(addIndexes.join(';\n'));
    remote = remoteSchema();
    const verified = report(remote, required);
    if (verified.unsafe || verified.records.some((r) => r.missingIndexes.length))
      throw new Error('Provjera indeksa nije prošla. Evidencija nije mijenjana.');
    if (verified.records.length) {
      execute(
        verified.records
          .map(
            ({ f }) =>
              "INSERT INTO d1_migrations(name) SELECT '" +
              f +
              "' WHERE NOT EXISTS (SELECT 1 FROM d1_migrations WHERE name='" +
              f +
              "')"
          )
          .join(';\n')
      );
    }
    const final = remoteSchema();
    if (verified.records.some((r) => !final.applied.has(r.f)))
      throw new Error('Evidencija nije potvrđena.');
    console.log('Evidencija povijesnih migracija je usklađena. Stare ALTER naredbe nisu izvršene.');
    const check = report(final, required);
    if (check.unsafe || check.records.length || files.some((f) => !final.applied.has(f)))
      throw new Error('Završna provjera nije prošla. Objava je zaustavljena.');
    return;
  }
  if (result.records.length) throw new Error('Prvo pokreni --repair-history. Deploy nije izvršen.');
  // Never publish Worker code until all migrations are recorded on the production DB.
  if (files.some((f) => !remote.applied.has(f))) {
    wrangler(['d1', 'migrations', 'apply', database, '--remote']);
    remote = remoteSchema();
    if (files.some((f) => !remote.applied.has(f)) || report(remote, required).unsafe)
      throw new Error('Schema ili evidencija produkcije nije potpuna. Deploy je blokiran.');
  }
  wrangler(['deploy']);
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
