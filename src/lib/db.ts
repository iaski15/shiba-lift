import type { SQLiteDatabase, SQLiteRunResult } from 'expo-sqlite';
import { DEFAULT_DELOAD_WORKOUTS, DEFAULT_RANGE, e1rm, parseDeloadWorkouts, stalled, suggest, type Range, type S, type Session } from './progression';
import { inGroup } from './superset';

export type Exercise = {
  id: string;
  name: string;
  muscle: string;
  equipment: string;
  custom: number;
  rep_min: number;
  rep_max: number;
  increment: number;
};
export type DraftSet = { weight: string; reps: string; done: boolean; warmup?: boolean };
// linked = superset with the next block (rest only starts after the last exercise of the superset).
// prev/sugg/sets line up by index; a warm-up's suggestion is just last time's warm-up. deload = lift has stalled (see progression).
export type Block = { ex: Exercise; prev: PrevSet[]; sugg: S[]; sets: DraftSet[]; linked?: boolean; deload?: boolean; deloadWorkouts?: number };
export type PrevSet = S & { warmup: number };
export type Draft = { name: string; startedAt: number; blocks: Block[]; prs?: number; routineId?: number; restEnd?: number };
export const newDraft = (name: string, blocks: Block[], routineId?: number): Draft => ({ name, startedAt: Date.now(), blocks, routineId });
// Typed weight/reps text -> number (empty = not typed, so the suggestion applies).
export const num = (s: string) => (s.trim() === '' ? undefined : Number(s.replace(',', '.')));

export const SCHEMA = 7;
export const HEVY_PUSH_ENABLED = 'hevy_push';
export const HEVY_PUSH_QUEUE = 'hevy_push_queue';

// Expo's shared connection lets other async writes join an open transaction.
const writeTails = new WeakMap<SQLiteDatabase, Promise<void>>();
export function serializeDbWrite<T>(db: SQLiteDatabase, write: () => Promise<T>): Promise<T> {
  const result = (writeTails.get(db) ?? Promise.resolve()).then(write);
  writeTails.set(db, result.then(() => {}, () => {}));
  return result;
}

export const withDbTransaction = (db: SQLiteDatabase, write: () => Promise<void>) =>
  serializeDbWrite(db, () => db.withTransactionAsync(write));

async function readWatchAck(db: SQLiteDatabase) {
  const id = Number(await getKv(db, 'watch_ack'));
  return Number.isSafeInteger(id) && id > 0 ? id : 0;
}

export const getWatchAck = (db: SQLiteDatabase) => serializeDbWrite(db, () => readWatchAck(db));

export const getWatchSnapshot = (db: SQLiteDatabase) => serializeDbWrite(db, async () => ({
  draft: await getDraft(db), routines: await listRoutines(db), ack: await readWatchAck(db),
}));

function advanceWatchAck(db: SQLiteDatabase, id: number) {
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error('Invalid watch action ID.');
  return db.runAsync(`INSERT INTO kv (k, v) VALUES ('watch_ack', ?)
    ON CONFLICT(k) DO UPDATE SET v = excluded.v WHERE COALESCE(CAST(kv.v AS INTEGER), 0) < ?`, String(id), id);
}

export async function acknowledgeWatchAction(db: SQLiteDatabase, id: number) {
  await serializeDbWrite(db, () => advanceWatchAck(db, id));
}

// Mutations from the watch and their acknowledgments commit together. A retransmission
// of a committed action is a no-op, including relative edits such as adding rest time.
async function withWatchAction<T>(db: SQLiteDatabase, id: number, write: () => Promise<T>) {
  let result: T | undefined;
  await withDbTransaction(db, async () => {
    if ((await advanceWatchAck(db, id)).changes) result = await write();
  });
  return result;
}

export async function migrate(db: SQLiteDatabase) {
  const { user_version } = (await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version'))!;
  if (user_version < 1) await v1(db);
  if (user_version < 2) {
    await db.execAsync(`
      CREATE TABLE routines (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, items TEXT NOT NULL);
      CREATE INDEX workouts_started ON workouts(started_at);
    `);
  }
  if (user_version < 3) {
    await db.execAsync(`
      ALTER TABLE workouts ADD COLUMN hevy_id TEXT;
      CREATE UNIQUE INDEX workouts_hevy ON workouts(hevy_id);
    `);
  }
  if (user_version < 4) {
    // Workouts synced from Hevy before this had no warm-up flags: forget the sync point so the next sync re-pulls them all.
    await db.execAsync(`ALTER TABLE sets ADD COLUMN warmup INTEGER NOT NULL DEFAULT 0; DELETE FROM kv WHERE k = 'hevy_since';`);
  }
  if (user_version < 5) {
    await db.execAsync('ALTER TABLE exercises ADD COLUMN hevy_template TEXT; ALTER TABLE sets ADD COLUMN superset INTEGER;');
  }
  if (user_version < 6) await db.execAsync('CREATE TABLE bodyweight (at INTEGER PRIMARY KEY, kg REAL NOT NULL);');
  if (user_version < 7) {
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS injections (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        compound TEXT NOT NULL,
        date TEXT NOT NULL,
        mg REAL NOT NULL CHECK (mg > 0),
        ml REAL NOT NULL CHECK (ml > 0)
      );
    `);
  }
  await db.execAsync(`PRAGMA user_version = ${SCHEMA}`);
}

async function v1(db: SQLiteDatabase) {
  await db.execAsync(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE exercises (id TEXT PRIMARY KEY, name TEXT NOT NULL, muscle TEXT, equipment TEXT,
      custom INTEGER DEFAULT 0, rep_min INTEGER DEFAULT 8, rep_max INTEGER DEFAULT 12, increment REAL DEFAULT 2.5);
    CREATE TABLE workouts (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, started_at INTEGER, ended_at INTEGER);
    CREATE TABLE sets (id INTEGER PRIMARY KEY AUTOINCREMENT, workout_id INTEGER REFERENCES workouts(id) ON DELETE CASCADE,
      exercise_id TEXT, idx INTEGER, weight REAL, reps INTEGER);
    CREATE INDEX sets_ex ON sets(exercise_id, workout_id);
    CREATE TABLE kv (k TEXT PRIMARY KEY, v TEXT);
  `);
  const lib: { id: string; name: string; muscle: string; equipment: string }[] = require('../../assets/exercises.json');
  await withDbTransaction(db, async () => {
    const st = await db.prepareAsync('INSERT INTO exercises (id, name, muscle, equipment) VALUES (?, ?, ?, ?)');
    try {
      for (const e of lib) await st.executeAsync(e.id, e.name, e.muscle, e.equipment);
    } finally {
      await st.finalizeAsync();
    }
  });
}

export const getExercises = (db: SQLiteDatabase) =>
  db.getAllAsync<Exercise>('SELECT * FROM exercises ORDER BY custom DESC, name');

export const saveExercise = (db: SQLiteDatabase, e: Exercise) =>
  serializeDbWrite(db, () => db.runAsync(
    `INSERT INTO exercises (id, name, muscle, equipment, custom, rep_min, rep_max, increment)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET name = excluded.name, muscle = excluded.muscle,
        equipment = excluded.equipment, custom = excluded.custom, rep_min = excluded.rep_min,
        rep_max = excluded.rep_max, increment = excluded.increment`,
    e.id, e.name, e.muscle, e.equipment, e.custom, e.rep_min, e.rep_max, e.increment,
  ));

// Sets from the most recent workout (by date, so older imported workouts don't win) that had this exercise.
export const lastSets = (db: SQLiteDatabase, exId: string) =>
  db.getAllAsync<PrevSet>(
    `SELECT weight, reps, warmup FROM sets WHERE exercise_id = ? AND workout_id = (
      SELECT s.workout_id FROM sets s JOIN workouts w ON w.id = s.workout_id WHERE s.exercise_id = ? ORDER BY w.started_at DESC, w.id DESC LIMIT 1
    ) ORDER BY idx, id`,
    exId, exId,
  );

export const history = (db: SQLiteDatabase, exId: string) =>
  db.getAllAsync<S>('SELECT weight, reps FROM sets WHERE exercise_id = ? AND warmup = 0', exId); // warm-ups never count for PRs

export async function makeBlock(db: SQLiteDatabase, ex: Exercise, sets?: number, linked?: boolean): Promise<Block> {
  const last = await lastSets(db, ex.id);
  // Last time's warm-ups come back first; `sets` (from a routine) is the number of working sets.
  const warm = last.filter(s => s.warmup), work = last.filter(s => !s.warmup);
  const n = sets || work.length || 3;
  const empty = (warmup: boolean): DraftSet => ({ weight: '', reps: '', done: false, warmup });
  const prev = [...warm, ...work.slice(0, n)];
  const { enabled, workouts } = await getDeloadSettings(db);
  const deload = enabled && work.length > 0 && stalled(await recentWorkingWeights(db, ex.id, workouts + 1), workouts);
  return {
    ex, linked, prev, deload, deloadWorkouts: deload ? workouts : undefined,
    sugg: suggestFor(prev, ex, deload),
    sets: [...warm.map(() => empty(true)), ...Array.from({ length: n }, () => empty(false))],
  };
}

async function recentWorkingWeights(db: SQLiteDatabase, exerciseId: string, limit: number) {
  const rows = await db.getAllAsync<{ top: number }>(`
    SELECT MAX(s.weight) AS top FROM sets s JOIN workouts w ON w.id = s.workout_id
    WHERE s.exercise_id = ? AND s.warmup = 0
    GROUP BY w.id ORDER BY w.started_at DESC, w.id DESC LIMIT ?`, exerciseId, limit);
  return rows.map(row => row.top);
}

// Suggestions lined up with `prev`: warm-ups repeat as they were, working sets follow the exercise's progression rule.
export function suggestFor(prev: PrevSet[], ex: Range, deload?: boolean): S[] {
  return [...prev.filter(s => s.warmup), ...suggest(prev.filter(s => !s.warmup), ex, deload)];
}

export async function saveWorkout(db: SQLiteDatabase, d: Draft, endedAt: number, watchActionId?: number) {
  let hevyQueued = false;
  let saved = false;
  const write = async () => {
    const deleted = await deleteMatchingDraft(db, d.startedAt);
    if (!deleted.changes) {
      if (watchActionId !== undefined) return;
      throw new Error('This workout draft is no longer active.');
    }
    const id = (await db.runAsync('INSERT INTO workouts (name, started_at, ended_at) VALUES (?, ?, ?)', d.name, d.startedAt, endedAt))
      .lastInsertRowId;
    let group = 0;
    for (const [bi, b] of d.blocks.entries()) {
      if (bi === 0 || !d.blocks[bi - 1].linked) group++;
      const superset = inGroup(d.blocks, bi) ? group : null; // same number = same superset (used when posting to Hevy)
      let idx = 0;
      for (const s of b.sets.filter(s => s.done)) {
        const weight = num(s.weight), reps = num(s.reps);
        if (weight === undefined || !Number.isFinite(weight) || weight < 0 || reps === undefined || !Number.isInteger(reps) || reps <= 0) {
          throw new Error(`Check the weight and reps on the logged sets for ${b.ex.name}.`);
        }
        await db.runAsync('INSERT INTO sets (workout_id, exercise_id, idx, weight, reps, warmup, superset) VALUES (?, ?, ?, ?, ?, ?, ?)',
          id, b.ex.id, idx++, weight, reps, s.warmup ? 1 : 0, superset);
      }
    }
    const queued = await db.runAsync(`INSERT INTO kv (k, v)
      SELECT ?, json_array(?) WHERE EXISTS (SELECT 1 FROM kv WHERE k = ? AND v = '1')
      ON CONFLICT(k) DO UPDATE SET v = json_insert(COALESCE(kv.v, '[]'), '$[#]', ?)`, HEVY_PUSH_QUEUE, id, HEVY_PUSH_ENABLED, id);
    hevyQueued = queued.changes > 0;
    saved = true;
  };
  if (watchActionId === undefined) await withDbTransaction(db, write);
  else await withWatchAction(db, watchActionId, write);
  return { hevyQueued, saved };
}

export type WorkoutRow = { id: number; name: string; started_at: number; ended_at: number; sets: number; volume: number };
export const listWorkouts = (db: SQLiteDatabase) =>
  db.getAllAsync<WorkoutRow>(`SELECT w.*, COUNT(s.id) AS sets, COALESCE(SUM(s.weight * s.reps), 0) AS volume
    FROM workouts w LEFT JOIN sets s ON s.workout_id = w.id GROUP BY w.id ORDER BY w.started_at DESC LIMIT 50`);

export const totals = async (db: SQLiteDatabase) =>
  (await db.getFirstAsync<{ workouts: number; volume: number }>(
    'SELECT (SELECT COUNT(*) FROM workouts) AS workouts, COALESCE((SELECT SUM(weight * reps) FROM sets), 0) AS volume',
  ))!;

export const workoutExercises = (db: SQLiteDatabase, workoutId: number) =>
  db.getAllAsync<Exercise>(`SELECT e.* FROM sets s JOIN exercises e ON e.id = s.exercise_id
    WHERE s.workout_id = ? GROUP BY e.id ORDER BY MIN(s.id)`, workoutId);

export type SetRow = { workout_id: number; started_at: number; exercise_id: string; name: string; weight: number; reps: number; warmup: number };
// Every set of one workout (exercises in the order they were done), or of one exercise across all workouts (newest first).
export const workoutSets = (db: SQLiteDatabase, workoutId: number) =>
  db.getAllAsync<SetRow>(`SELECT s.workout_id, w.started_at, s.exercise_id, e.name, s.weight, s.reps, s.warmup FROM sets s
    JOIN workouts w ON w.id = s.workout_id JOIN exercises e ON e.id = s.exercise_id WHERE s.workout_id = ? ORDER BY s.id`, workoutId);
export const exerciseSets = (db: SQLiteDatabase, exId: string) =>
  db.getAllAsync<SetRow>(`SELECT s.workout_id, w.started_at, s.exercise_id, e.name, s.weight, s.reps, s.warmup FROM sets s
    JOIN workouts w ON w.id = s.workout_id JOIN exercises e ON e.id = s.exercise_id WHERE s.exercise_id = ? ORDER BY w.started_at DESC, w.id DESC, s.idx`, exId);

// Per workout and exercise, oldest first: heaviest working weight and total reps at it (input for progression's `overload`).
export const overloadSessions = (db: SQLiteDatabase, exId?: string) =>
  db.getAllAsync<Session>(`WITH t AS (SELECT workout_id, exercise_id, MAX(weight) AS top FROM sets
      WHERE warmup = 0${exId ? ' AND exercise_id = ?' : ''} GROUP BY workout_id, exercise_id)
    SELECT t.workout_id, t.exercise_id, t.top, SUM(s.reps) AS reps FROM t
    JOIN sets s ON s.workout_id = t.workout_id AND s.exercise_id = t.exercise_id AND s.weight = t.top AND s.warmup = 0
    JOIN workouts w ON w.id = t.workout_id
    GROUP BY t.workout_id, t.exercise_id ORDER BY w.started_at, w.id`, exId ? [exId] : []);

export type PRRow ={ name: string; weight: number; best: number };
// Best reps at each weight per exercise is enough to find both the heaviest weight and the best estimated 1RM.
export async function personalRecords(db: SQLiteDatabase): Promise<PRRow[]> {
  const rows = await db.getAllAsync<{ id: string; name: string; weight: number; reps: number }>(
    `SELECT e.id, e.name, s.weight, MAX(s.reps) AS reps FROM sets s JOIN exercises e ON e.id = s.exercise_id WHERE s.warmup = 0 GROUP BY e.id, s.weight`,
  );
  const byEx = new Map<string, PRRow>();
  for (const r of rows) {
    const p = byEx.get(r.id) ?? { name: r.name, weight: 0, best: 0 };
    p.weight = Math.max(p.weight, r.weight);
    p.best = Math.max(p.best, e1rm(r));
    byEx.set(r.id, p);
  }
  return [...byEx.values()].sort((a, b) => b.best - a.best || b.weight - a.weight);
}

// In-progress workout survives app kills.
export const getDraft = async (db: SQLiteDatabase) => {
  const row = await db.getFirstAsync<{ v: string }>("SELECT v FROM kv WHERE k = 'draft'");
  return row ? (JSON.parse(row.v) as Draft) : null;
};
export async function startDraft(db: SQLiteDatabase, d: Draft, watchActionId?: number): Promise<boolean> {
  const value = JSON.stringify(d);
  const write = () => db.runAsync("INSERT OR IGNORE INTO kv (k, v) VALUES ('draft', ?)", value);
  const result = watchActionId === undefined ? await serializeDbWrite(db, write) : await withWatchAction(db, watchActionId, write);
  return (result?.changes ?? 0) > 0;
}
const matchingDraft = "k = 'draft' AND json_extract(v, '$.startedAt') = ?";
const deleteMatchingDraft = (db: SQLiteDatabase, startedAt: number) =>
  db.runAsync(`DELETE FROM kv WHERE ${matchingDraft}`, startedAt);

export async function updateDraft(db: SQLiteDatabase, d: Draft, watchActionId?: number): Promise<SQLiteRunResult> {
  const value = JSON.stringify(d);
  const write = () => db.runAsync(`UPDATE kv SET v = ? WHERE ${matchingDraft}`, value, d.startedAt);
  if (watchActionId === undefined) return serializeDbWrite(db, write);
  return (await withWatchAction(db, watchActionId, write)) ?? { changes: 0, lastInsertRowId: 0 };
}

export const discardDraft = (db: SQLiteDatabase, startedAt: number) =>
  serializeDbWrite(db, () => deleteMatchingDraft(db, startedAt));

// Routines (e.g. Push / Pull / Legs). Name is stored for display; id is what links to history.
export type RoutineItem = { id: string; name: string; sets: number; linked?: boolean };
export type Routine = { id?: number; name: string; items: RoutineItem[] };

export const listRoutines = async (db: SQLiteDatabase) =>
  (await db.getAllAsync<{ id: number; name: string; items: string }>('SELECT * FROM routines ORDER BY id'))
    .map(r => ({ ...r, items: JSON.parse(r.items) as RoutineItem[] }));

export const getRoutine = async (db: SQLiteDatabase, id: number) => (await listRoutines(db)).find(r => r.id === id) ?? null;

export const saveRoutine = (db: SQLiteDatabase, r: Routine) => serializeDbWrite(db, async () =>
  r.id
    ? (await db.runAsync('UPDATE routines SET name = ?, items = ? WHERE id = ?', r.name, JSON.stringify(r.items), r.id), r.id)
    : (await db.runAsync('INSERT INTO routines (name, items) VALUES (?, ?)', r.name, JSON.stringify(r.items))).lastInsertRowId);

export const deleteRoutine = (db: SQLiteDatabase, id: number) =>
  serializeDbWrite(db, () => db.runAsync('DELETE FROM routines WHERE id = ?', id));

export async function routineBlocks(db: SQLiteDatabase, r: Routine) {
  const blocks: Block[] = [];
  for (const it of r.items) {
    const ex = await db.getFirstAsync<Exercise>('SELECT * FROM exercises WHERE id = ?', it.id);
    if (ex) blocks.push(await makeBlock(db, ex, it.sets, it.linked));
  }
  return blocks;
}

// Imported exercise names that aren't in the library become custom exercises ("Bench Press (Barbell)" -> equipment barbell).
export async function importWorkouts(db: SQLiteDatabase, ws: import('./csv').ImportedWorkout[]) {
  const res = { workouts: 0, sets: 0, skipped: 0, newExercises: 0 };
  // Hundreds of workouts are 10k+ set rows: prepared statements + 150-row multi-inserts (900 params, under SQLite's 999).
  const BATCH = 150, COLS = 6;
  const insW = await db.prepareAsync('INSERT INTO workouts (name, started_at, ended_at, hevy_id) VALUES (?, ?, ?, ?)');
  const insE = await db.prepareAsync('INSERT OR IGNORE INTO exercises (id, name, muscle, equipment, custom, rep_min, rep_max, increment) VALUES (?, ?, ?, ?, 1, ?, ?, ?)');
  const insS = await db.prepareAsync(`INSERT INTO sets (workout_id, exercise_id, idx, weight, reps, warmup) VALUES ${Array(BATCH).fill('(?, ?, ?, ?, ?, ?)').join(', ')}`);
  let buf: (string | number)[] = [];
  const flush = async (all = false) => {
    while (buf.length >= BATCH * COLS) { await insS.executeAsync(buf.slice(0, BATCH * COLS)); buf = buf.slice(BATCH * COLS); }
    for (let i = 0; all && i < buf.length; i += COLS) {
      await db.runAsync('INSERT INTO sets (workout_id, exercise_id, idx, weight, reps, warmup) VALUES (?, ?, ?, ?, ?, ?)', buf.slice(i, i + COLS));
    }
    if (all) buf = [];
  };
  try {
    await withDbTransaction(db, async () => {
      const byName = new Map((await getExercises(db)).map(e => [e.name.toLowerCase(), e.id]));
      const seen = new Set((await db.getAllAsync<{ started_at: number }>('SELECT started_at FROM workouts')).map(r => r.started_at));
      const def = await getProgDefaults(db);
      for (const w of ws) {
        if (w.hevyId) {
          // Synced from Hevy: replace the old copy (same Hevy id, or the CSV-imported one with the same start time).
          await flush(true);
          await removeWorkouts(db, 'hevy_id = ? OR (hevy_id IS NULL AND started_at = ?)', [w.hevyId, w.start]);
        } else if (seen.has(w.start)) { res.skipped++; continue; } // re-importing the same export is a no-op
        seen.add(w.start);
        const wid = (await insW.executeAsync(w.name, w.start, w.end, w.hevyId ?? null)).lastInsertRowId;
        const idx = new Map<string, number>();
        for (const st of w.sets) {
          let exId = byName.get(st.exercise.toLowerCase());
          if (!exId) {
            exId = `custom-import-${st.exercise.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
            const equipment = st.exercise.match(/\(([^)]+)\)\s*$/)?.[1].toLowerCase() ?? 'other';
            await insE.executeAsync(exId, st.exercise, 'other', equipment, def.rep_min, def.rep_max, def.increment);
            byName.set(st.exercise.toLowerCase(), exId);
            res.newExercises++;
          }
          const i = idx.get(exId) ?? 0;
          idx.set(exId, i + 1);
          buf.push(wid, exId, i, st.weight, st.reps, st.warmup ? 1 : 0);
          res.sets++;
        }
        res.workouts++;
        await flush();
      }
      await flush(true);
    });
  } finally {
    await Promise.all([insW.finalizeAsync(), insE.finalizeAsync(), insS.finalizeAsync()]);
  }
  return res;
}

const removeWorkouts = async (db: SQLiteDatabase, where: string, params: (string | number)[]) => {
  await db.runAsync(`DELETE FROM sets WHERE workout_id IN (SELECT id FROM workouts WHERE ${where})`, params);
  await db.runAsync(`DELETE FROM workouts WHERE ${where}`, params);
};

export async function deleteHevyWorkouts(db: SQLiteDatabase, hevyIds: string[]) {
  await withDbTransaction(db, async () => {
    for (const id of hevyIds) await removeWorkouts(db, 'hevy_id = ?', [id]);
  });
}

export const getKv = async (db: SQLiteDatabase, k: string) => (await db.getFirstAsync<{ v: string }>('SELECT v FROM kv WHERE k = ?', k))?.v ?? null;
export const setKv = (db: SQLiteDatabase, k: string, v: string | null) =>
  serializeDbWrite(db, () => v === null ? db.runAsync('DELETE FROM kv WHERE k = ?', k) : db.runAsync('REPLACE INTO kv (k, v) VALUES (?, ?)', k, v));

export async function getDeloadSettings(db: SQLiteDatabase) {
  const rows = await db.getAllAsync<{ k: string; v: string }>("SELECT k, v FROM kv WHERE k IN ('deload_off', 'deload_workouts')");
  const settings = new Map(rows.map(row => [row.k, row.v]));
  return {
    enabled: settings.get('deload_off') !== '1',
    workouts: parseDeloadWorkouts(settings.get('deload_workouts') ?? '') ?? DEFAULT_DELOAD_WORKOUTS,
  };
}

export const setDeloadSettings = (db: SQLiteDatabase, enabled: boolean, workouts: number) =>
  serializeDbWrite(db, () => db.runAsync("REPLACE INTO kv (k, v) VALUES ('deload_off', ?), ('deload_workouts', ?)", enabled ? '0' : '1', String(workouts)));

// Progression defaults: used for new/custom/imported exercises; "apply to all" also rewrites every exercise.
export const getProgDefaults = async (db: SQLiteDatabase): Promise<Range> => {
  const v = await getKv(db, 'prog_defaults');
  return v ? { ...DEFAULT_RANGE, ...JSON.parse(v) } : DEFAULT_RANGE;
};
export async function setProgDefaults(db: SQLiteDatabase, r: Range, applyToAll: boolean) {
  await setKv(db, 'prog_defaults', JSON.stringify(r));
  if (applyToAll) await serializeDbWrite(db, () => db.runAsync(
    'UPDATE exercises SET rep_min = ?, rep_max = ?, increment = ?', r.rep_min, r.rep_max, r.increment,
  ));
}

// Bodyweight log: one entry per day (logging again the same day replaces it).
export type BodyweightRow = { at: number; kg: number };
export const listBodyweight = (db: SQLiteDatabase) => db.getAllAsync<BodyweightRow>('SELECT * FROM bodyweight ORDER BY at');
export async function logBodyweight(db: SQLiteDatabase, kg: number) {
  const today = new Date().setHours(0, 0, 0, 0);
  await withDbTransaction(db, async () => {
    await db.runAsync('DELETE FROM bodyweight WHERE at >= ?', today);
    await db.runAsync('INSERT INTO bodyweight (at, kg) VALUES (?, ?)', Date.now(), kg);
  });
}
