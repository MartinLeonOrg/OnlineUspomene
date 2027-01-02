import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { expectedChanges, localCatalog, verify } from './d1-release.mjs';

test('legacy production schema supports safe reconciliation and later migrations', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(readFileSync(new URL('../tests/live-schema-fixture.sql', import.meta.url), 'utf8'));
    for (const f of readdirSync(new URL('../migrations/', import.meta.url))
      .filter((f) => /^\d+_.*\.sql$/.test(f) && !f.startsWith('0001'))
      .sort())
      db.exec(readFileSync(new URL('../migrations/' + f, import.meta.url), 'utf8'));
    const expected = expectedChanges();
    for (const [name, required] of expected)
      assert.deepEqual(
        verify(required, localCatalog(db)),
        { problems: [], missingIndexes: [] },
        name
      );
    db.exec('DROP INDEX idx_qr_history_event_time');
    const indexes = verify(expected.get('0006_guests.sql'), localCatalog(db));
    assert.deepEqual(indexes.problems, []);
    assert.equal(indexes.missingIndexes.length, 1);
    db.exec(indexes.missingIndexes[0]);
    assert.deepEqual(verify(expected.get('0006_guests.sql'), localCatalog(db)), {
      problems: [],
      missingIndexes: [],
    });
    db.exec('DROP TABLE organizer_requests');
    const broken = verify(expected.get('0009_organizer_requests.sql'), localCatalog(db));
    assert.ok(broken.problems.some((p) => p.includes('organizer_requests')));
  } finally {
    db.close();
  }
});

test('missing historical schema cannot be marked as applied', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(readFileSync(new URL('../tests/live-schema-fixture.sql', import.meta.url), 'utf8'));
    const r = verify(expectedChanges().get('0002_upload_safety.sql'), localCatalog(db));
    assert.ok(r.problems.some((p) => p.includes('storage_limit_bytes')));
  } finally {
    db.close();
  }
});

test('0006 accepts stricter guest columns with equivalent defaults, rejects incompatible ones', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(
      readFileSync(new URL('../migrations/0001_initial_schema.sql', import.meta.url), 'utf8')
    );
    db.exec(
      readFileSync(new URL('../migrations/0006_guests.sql', import.meta.url), 'utf8')
        .replace('invited INTEGER DEFAULT 1', "invited INTEGER NOT NULL DEFAULT '1'")
        .replaceAll("TEXT DEFAULT (datetime('now'))", 'TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP')
    );
    const schema = localCatalog(db);
    const required = expectedChanges().get('0006_guests.sql');
    assert.deepEqual(verify(required, schema), { problems: [], missingIndexes: [] });
    for (const [tbl, col, bad] of [
      ['guests', 'invited', '0'],
      ['guests', 'created_at', null],
      ['qr_code_history', 'replaced_at', "'yesterday'"],
    ]) {
      const row = schema.columns.find((c) => c.tbl === tbl && c.col === col);
      const old = row.def;
      row.def = bad;
      assert.equal(verify(required, schema).problems.length, 1);
      row.def = old;
    }
  } finally {
    db.close();
  }
});
