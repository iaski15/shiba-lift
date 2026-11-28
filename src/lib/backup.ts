import type { SQLiteDatabase } from 'expo-sqlite';
import { withDbTransaction } from './db';

// Workout backup as JSON. Injection logs, the in-progress workout, and the watch's sync state stay on the device.
const TABLES = ['exercises', 'workouts', 'sets', 'routines', 'bodyweight', 'kv'] as const;
const LOCAL_KEYS = ['draft', 'watch_ack'];
const EXCLUDE_LOCAL_KEYS = ` WHERE k NOT IN (${LOCAL_KEYS.map(() => '?').join(', ')})`;
type Row = Record<string, string | number | null>;
export type Backup = { app: 'shiba-lift'; schema: number; exportedAt: number; tables: Record<string, Row[]> };

export async function exportAll(db: SQLiteDatabase, schema: number): Promise<Backup> {
  const tables: Record<string, Row[]> = {};
  for (const t of TABLES) {
    tables[t] = t === 'kv'
      ? await db.getAllAsync<Row>(`SELECT * FROM kv${EXCLUDE_LOCAL_KEYS}`, LOCAL_KEYS)
      : await db.getAllAsync<Row>(`SELECT * FROM ${t}`);
  }
  return { app: 'shiba-lift', schema, exportedAt: Date.now(), tables };
}

// Throws a readable message for anything that isn't a backup this version of the app can restore.
export function parseBackup(text: string, schema: number): Backup {
  let b: Backup;
  try { b = JSON.parse(text); } catch { throw new Error('That file isn’t a Shiba Lift backup.'); }
  if (b?.app !== 'shiba-lift' || typeof b.tables !== 'object' || !Array.isArray(b.tables?.workouts)) throw new Error('That file isn’t a Shiba Lift backup.');
  if (b.schema > schema) throw new Error('That backup is from a newer version of Shiba Lift. Update the app first.');
  return b;
}

// Replaces the backed-up data in one transaction: a bad file leaves the old data untouched.
// Only columns that exist in this app's tables are written; columns an older backup lacks get their defaults.
export async function restoreAll(db: SQLiteDatabase, b: Backup) {
  await withDbTransaction(db, async () => {
    for (const t of TABLES) {
      if (t === 'kv') await db.runAsync(`DELETE FROM kv${EXCLUDE_LOCAL_KEYS}`, LOCAL_KEYS);
      else await db.runAsync(`DELETE FROM ${t}`);
      const rows = (b.tables[t] ?? []).filter(r => t !== 'kv' || typeof r.k !== 'string' || !LOCAL_KEYS.includes(r.k));
      if (!rows.length) continue;
      const known = new Set((await db.getAllAsync<{ name: string }>(`PRAGMA table_info(${t})`)).map(c => c.name));
      const cols = Object.keys(rows[0]).filter(c => known.has(c));
      const st = await db.prepareAsync(`INSERT INTO ${t} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`);
      try {
        for (const r of rows) await st.executeAsync(cols.map(c => r[c] ?? null));
      } finally {
        await st.finalizeAsync();
      }
    }
  });
  return { workouts: b.tables.workouts.length, sets: b.tables.sets?.length ?? 0 };
}
