import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SQLiteDatabase } from 'expo-sqlite';
import { exportAll, parseBackup, restoreAll } from './backup';

const ok = JSON.stringify({ app: 'shiba-lift', schema: 6, exportedAt: 1, tables: { workouts: [], sets: [] } });
assert.equal(parseBackup(ok, 6).schema, 6);
assert.equal(parseBackup(ok, 7).schema, 6); // older backup restores into a newer app
assert.throws(() => parseBackup(ok, 5), /newer version/);
assert.throws(() => parseBackup('not json', 6), /isn’t a Shiba Lift backup/);
assert.throws(() => parseBackup('{"app":"hevy"}', 6), /isn’t a Shiba Lift backup/);
assert.throws(() => parseBackup('null', 6), /isn’t a Shiba Lift backup/);

test('backup exports workout settings and preserves the local draft and watch acknowledgment on restore', async () => {
  const kv = new Map([['draft', 'local draft'], ['watch_ack', '42'], ['deload_workouts', '5']]);
  const db = {
    async withTransactionAsync(callback: () => Promise<void>) { await callback(); },
    async getAllAsync(sql: string, keys: string[] = []) {
      if (sql === 'PRAGMA table_info(kv)') return [{ name: 'k' }, { name: 'v' }];
      if (!sql.startsWith('SELECT * FROM kv')) return [];
      assert.equal(sql, 'SELECT * FROM kv WHERE k NOT IN (?, ?)');
      return Array.from(kv, ([k, v]) => ({ k, v })).filter(row => !keys.includes(row.k));
    },
    async runAsync(sql: string, keys: string[] = []) {
      if (!sql.startsWith('DELETE FROM kv')) return;
      assert.equal(sql, 'DELETE FROM kv WHERE k NOT IN (?, ?)');
      for (const key of kv.keys()) if (!keys.includes(key)) kv.delete(key);
    },
    async prepareAsync(sql: string) {
      assert.equal(sql, 'INSERT INTO kv (k, v) VALUES (?, ?)');
      return {
        async executeAsync([key, value]: [string, string]) {
          assert.ok(!kv.has(key), `Restore tried to overwrite ${key}`);
          kv.set(key, value);
        },
        async finalizeAsync() {},
      };
    },
  } as unknown as SQLiteDatabase;

  const backup = await exportAll(db, 7);
  assert.deepEqual(backup.tables.kv, [{ k: 'deload_workouts', v: '5' }]);
  backup.tables.kv = [
    { k: 'draft', v: 'old draft' },
    { k: 'watch_ack', v: '900' },
    { k: 'deload_workouts', v: '9' },
  ];
  await restoreAll(db, backup);
  assert.deepEqual(kv, new Map([['draft', 'local draft'], ['watch_ack', '42'], ['deload_workouts', '9']]));
});
