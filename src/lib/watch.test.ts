import assert from 'node:assert/strict';
import type { SQLInputValue } from 'node:sqlite';
import { test } from 'node:test';
import type { SQLiteDatabase } from 'expo-sqlite';
import { getDraft, getWatchAck, startDraft, updateDraft, type Block, type Draft } from './db';
import { newActions, watchState } from './watch';

const now = 1_000_000;
const raw = [
  { id: now - 10, type: 'set', bi: 0, si: 1, ex: 'bench', w: 60, r: 8, startedAt: 5 },
  { id: now - 20, type: 'undo', bi: 0, si: 0, ex: 'bench' }, // older watch payload
  { id: now - 4 * 60_000, type: 'rest', add: 0 }, // already handled
  { id: now - 3 * 60_000, type: 'start' }, // a start queued during a long disconnect
  { id: now - 5, type: 'start', routineId: 2 },
].map(a => JSON.stringify(a));
raw.push(raw[0], '{invalid', 'null', JSON.stringify({ id: 'invalid', type: 'finish' }));
const pending = newActions(raw, now - 4 * 60_000);
assert.deepEqual(pending.map(a => a.id), [now - 3 * 60_000, now - 20, now - 10, now - 5]);
assert.deepEqual(pending[2], JSON.parse(raw[0]));
assert.deepEqual(newActions(raw, now - 10).map(a => a.id), [now - 5]); // reconnect after phone saved earlier taps

const ex = { id: 'bench', name: 'Bench', muscle: 'chest', equipment: 'barbell', custom: 0, rep_min: 8, rep_max: 12, increment: 2.5 };
const block: Block = {
  ex, prev: [], sugg: [{ weight: 60, reps: 9 }],
  sets: [
    { weight: '62,5', reps: '8', done: true }, // typed (comma decimal)
    { weight: '', reps: '', done: false }, // suggestion
    { weight: '', reps: '10', done: false, warmup: true }, // no suggestion for this index: last suggestion, typed reps
  ],
};
const empty: Block = { ex: { ...ex, id: 'curl' }, prev: [], sugg: [], sets: [{ weight: '', reps: '', done: false }, { weight: '20', reps: '', done: false }] };
const d: Draft = { name: 'Push', startedAt: 5, blocks: [block, empty], restEnd: 99 };
const st = JSON.parse(watchState(d, [{ id: 2, name: 'Pull', items: [] }], 7));
assert.equal(st.ack, 7);
assert.deepEqual(st.routines, [{ id: 2, name: 'Pull' }]);
assert.equal(st.workout.startedAt, 5);
assert.deepEqual(st.workout.blocks[0].sets, [
  { w: 62.5, r: 8, done: true, warmup: false },
  { w: 60, r: 9, done: false, warmup: false },
  { w: 60, r: 10, done: false, warmup: true },
]);
// nothing typed or suggested: 0 kg x rep_min, then carries the set before it forward
assert.deepEqual(st.workout.blocks[1].sets.map((s: { w: number; r: number }) => [s.w, s.r]), [[0, 8], [20, 8]]);
assert.equal(JSON.parse(watchState(null, [], 0)).workout, null);

test('partially typed or invalid numbers keep the last finite set values in the watch state', () => {
  const typing: Block = { ...empty, sets: [
    { weight: ',', reps: 'Infinity', done: false },
    { weight: '20,5', reps: '6', done: false },
    { weight: 'Infinity', reps: '6.5', done: false },
  ] };
  const state = JSON.parse(watchState({ ...d, blocks: [typing] }, [], 7));
  assert.deepEqual(state.workout.blocks[0].sets.map((s: { w: number; r: number }) => [s.w, s.r]), [[0, 8], [20.5, 6], [20.5, 6]]);
});

test('a failed watch edit leaves its acknowledgment pending and a committed edit is applied once', async t => {
  const sqlite = await import('node:sqlite').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ERR_UNKNOWN_BUILTIN_MODULE') return null;
    throw error;
  });
  if (!sqlite) return t.skip('This Node version does not include SQLite.');

  const conn = new sqlite.DatabaseSync(':memory:');
  t.after(() => conn.close());
  conn.exec('CREATE TABLE kv (k TEXT PRIMARY KEY, v TEXT);');
  const db = {
    async getFirstAsync(sql: string, ...params: SQLInputValue[]) { return conn.prepare(sql).get(...params) ?? null; },
    async runAsync(sql: string, ...params: SQLInputValue[]) {
      const result = conn.prepare(sql).run(...params);
      return { changes: Number(result.changes), lastInsertRowId: Number(result.lastInsertRowid) };
    },
    async withTransactionAsync(callback: () => Promise<void>) {
      conn.exec('BEGIN');
      try {
        await callback();
        conn.exec('COMMIT');
      } catch (error) {
        conn.exec('ROLLBACK');
        throw error;
      }
    },
  } as unknown as SQLiteDatabase;

  assert.equal(await startDraft(db, d, 42), true);
  const rest = { ...d, restEnd: 114 };
  conn.exec(`CREATE TRIGGER fail_draft BEFORE UPDATE ON kv WHEN NEW.k = 'draft'
    BEGIN SELECT RAISE(ABORT, 'draft write failed'); END;`);
  await assert.rejects(updateDraft(db, rest, 43), /draft write failed/);
  assert.equal(await getWatchAck(db), 42);
  assert.equal((await getDraft(db))?.restEnd, 99);

  conn.exec('DROP TRIGGER fail_draft;');
  assert.equal((await updateDraft(db, rest, 43)).changes, 1);
  assert.equal(await getWatchAck(db), 43);
  assert.equal((await updateDraft(db, { ...rest, restEnd: 129 }, 43)).changes, 0);
  assert.equal((await getDraft(db))?.restEnd, 114);
});
