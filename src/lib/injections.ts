import type { SQLiteDatabase } from 'expo-sqlite';
import { serializeDbWrite } from './db';

export type Injection = { id: number; compound: string; date: string; mg: number; ml: number };

export const listInjections = (db: SQLiteDatabase) =>
  db.getAllAsync<Injection>('SELECT id, compound, date, mg, ml FROM injections ORDER BY date DESC, id DESC');

export async function addInjection(db: SQLiteDatabase, entry: Omit<Injection, 'id'>): Promise<Injection> {
  const result = await serializeDbWrite(db, () => db.runAsync(
    'INSERT INTO injections (compound, date, mg, ml) VALUES (?, ?, ?, ?)',
    entry.compound, entry.date, entry.mg, entry.ml,
  ));
  return { ...entry, id: result.lastInsertRowId };
}

export const removeInjection = (db: SQLiteDatabase, id: number) =>
  serializeDbWrite(db, () => db.runAsync('DELETE FROM injections WHERE id = ?', id));

export function positiveDecimal(text: string): number | undefined {
  const input = text.trim();
  if (!/^(?:\d+(?:[.,]\d*)?|[.,]\d+)$/.test(input)) return;
  const number = Number(input.replace(',', '.'));
  if (Number.isFinite(number) && number > 0) return number;
}

export function localDate(date = new Date()): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${String(date.getFullYear()).padStart(4, '0')}-${month}-${day}`;
}

export function validInjectionDate(text: string, today = localDate()): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || text < '0001-01-01' || text > today) return false;
  const date = new Date(`${text}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === text;
}

export function splitWeeklyAmount(weeklyMg: number, concentration: number, days: number) {
  const mg = weeklyMg / days;
  const ml = mg / concentration;
  if (Number.isFinite(mg) && Number.isFinite(ml) && mg > 0 && ml > 0) return { mg, ml };
}
