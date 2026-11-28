import { router } from 'expo-router';
import { useSQLiteContext, type SQLiteDatabase } from 'expo-sqlite';
import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import ShibaWear from '../../modules/shiba-wear';
import { acknowledgeWatchAction, getDraft, getRoutine, getWatchAck, getWatchSnapshot, newDraft, routineBlocks, serializeDbWrite, startDraft } from '../lib/db';
import { newActions, watchState, type WatchAction } from '../lib/watch';

type ActionHandler = (action: WatchAction) => Promise<boolean>;
let activeHandler: ActionHandler | null = null;
let requestDrain: (() => void) | undefined;
let publishTimer: ReturnType<typeof setTimeout> | undefined;
let publishTail = Promise.resolve();

function sendWatchState(db: SQLiteDatabase) {
  const wear = ShibaWear;
  if (!wear) return Promise.resolve();
  const result = publishTail.then(async () => {
    const { draft, routines, ack } = await getWatchSnapshot(db);
    wear.setWorkoutActive(!!draft);
    await wear.publish(watchState(draft, routines, ack));
  });
  publishTail = result.catch(() => {});
  return result;
}

// Debounce draft edits and serialize state sends so a delayed send cannot put an older acknowledgment back.
export function publishWatch(db: SQLiteDatabase) {
  if (!ShibaWear) return;
  clearTimeout(publishTimer);
  publishTimer = setTimeout(() => {
    void sendWatchState(db).catch(() => requestDrain?.());
  }, 300);
}

export function WatchActions({ onAction }: { onAction: ActionHandler }) {
  const latest = useRef(onAction);
  useEffect(() => { latest.current = onAction; });
  useEffect(() => {
    const run: ActionHandler = action => latest.current(action);
    activeHandler = run;
    requestDrain?.();
    return () => { if (activeHandler === run) activeHandler = null; };
  }, []);
  return null;
}

async function handle(db: SQLiteDatabase, action: WatchAction): Promise<boolean> {
  if (action.type !== 'start' && activeHandler) return activeHandler(action);

  const draft = await serializeDbWrite(db, () => getDraft(db));
  if (action.type === 'start') {
    if (draft) {
      await acknowledgeWatchAction(db, action.id);
    } else {
      const routine = action.routineId ? await getRoutine(db, action.routineId) : null;
      const next = newDraft(routine?.name ?? 'Workout', routine ? await routineBlocks(db, routine) : [], routine?.id);
      if (await startDraft(db, next, action.id)) router.navigate('/active');
    }
    return true;
  }

  if (!draft || (action.startedAt !== undefined && action.startedAt !== draft.startedAt)) {
    await acknowledgeWatchAction(db, action.id);
    return true;
  }
  // Opening the screen only arranges for the handler to become ready. The tap stays on the watch until then.
  if (activeHandler) return activeHandler(action);
  router.navigate('/active');
  return false;
}

export function WatchSync() {
  const db = useSQLiteContext();
  useEffect(() => {
    const wear = ShibaWear;
    if (!wear) return;
    let mounted = true;
    let busy = false;
    let requested = false;
    let retry: ReturnType<typeof setTimeout> | undefined;

    const drain = async () => {
      if (!mounted) return;
      if (busy) { requested = true; return; }
      busy = true;
      clearTimeout(retry);
      let retryNeeded = false;
      try {
        const ack = await getWatchAck(db);
        const actions = newActions(await wear.pendingActions(), ack);
        for (const action of actions) {
          if (!mounted) return;
          if (!(await handle(db, action))) { retryNeeded = true; break; }
        }
      } catch {
        retryNeeded = true;
      } finally {
        // Publish progress even if a later tap failed. The first unfinished tap remains queued.
        if (mounted) {
          try { await sendWatchState(db); } catch { retryNeeded = true; }
        }
        busy = false;
        if (mounted && requested) {
          requested = false;
          void drain();
        } else if (mounted && retryNeeded) {
          retry = setTimeout(() => void drain(), 1500);
        }
      }
    };

    const request = () => { void drain(); };
    requestDrain = request;
    const data = wear.addListener('onAction', request);
    const foreground = AppState.addEventListener('change', state => { if (state === 'active') request(); });
    request();
    return () => {
      mounted = false;
      if (requestDrain === request) requestDrain = undefined;
      clearTimeout(retry);
      clearTimeout(publishTimer);
      data.remove();
      foreground.remove();
    };
  }, [db]);
  return null;
}
