import * as Haptics from 'expo-haptics';
import { router, Stack } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useRef, useState } from 'react';
import { Alert, BackHandler, Keyboard, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ExerciseForm, ExerciseList } from '../components/ExerciseList';
import { uploadQueuedHevy } from '../components/HevyCard';
import { Icon } from '../components/Icon';
import { OrderControls, PairBanner } from '../components/OrderControls';
import { PRPopup, type PRInfo } from '../components/PRPopup';
import { RestTimer, cancelRestNotification } from '../components/RestTimer';
import { Btn, Card, Txt, font, screenTheme, useTheme } from '../components/ui';
import { WatchActions, publishWatch } from '../components/WatchSync';
import { acknowledgeWatchAction, discardDraft, getDraft, history, makeBlock, num, saveRoutine, saveWorkout, serializeDbWrite, suggestFor, updateDraft, type Draft } from '../lib/db';
import { isPR, plates } from '../lib/progression';
import { removeAt } from '../lib/superset';
import { supabase } from '../lib/supabase';
import type { WatchAction } from '../lib/watch';

const REST_SECONDS = 120; // ponytail: one global rest time; per-exercise rest if people ask

export default function Active() {
  const db = useSQLiteContext();
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const [d, setD] = useState<Draft | null>(null);
  const draft = useRef<Draft | null>(null);
  const closing = useRef(false);
  const deferredEdits = useRef<((draft: Draft) => void)[] | null>(null);
  const setChecks = useRef(new Set<string>());
  const [checking, setChecking] = useState(false);
  const [pr, setPr] = useState<PRInfo | null>(null);
  const [picking, setPicking] = useState(false);
  const [pairFrom, setPairFrom] = useState<number | null>(null);
  const [editingEx, setEditingEx] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [plateFor, setPlateFor] = useState<string | null>(null); // `${bi}:${si}` of the focused weight field

  useEffect(() => {
    let mounted = true;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const load = () => {
      serializeDbWrite(db, () => getDraft(db)).then(x => {
        if (!mounted) return;
        if (!x) return router.back();
        if (x.restEnd && x.restEnd <= Date.now()) delete x.restEnd; // no stray buzz on return
        draft.current = x;
        setD(x);
      }).catch(() => { if (mounted) retry = setTimeout(load, 1500); });
    };
    load();
    return () => { mounted = false; clearTimeout(retry); };
  }, [db]);
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => closing.current || deferredEdits.current !== null);
    return () => sub.remove();
  }, []);

  const showDraft = (next: Draft) => {
    draft.current = next;
    setD(next);
  };

  const edit = (change: (x: Draft) => void) => {
    if (closing.current || !draft.current) return;
    if (deferredEdits.current) {
      deferredEdits.current.push(change);
      return;
    }
    const next: Draft = JSON.parse(JSON.stringify(draft.current));
    change(next);
    showDraft(next);
    void updateDraft(db, next).then(() => publishWatch(db)).catch(e => console.warn('Could not autosave workout', e));
  };

  const saveWatchEdit = async (id: number, change: (x: Draft) => void) => {
    if (!draft.current) return false;
    const next: Draft = JSON.parse(JSON.stringify(draft.current));
    change(next);
    const result = await updateDraft(db, next, id);
    if (result.changes) showDraft(next);
    return result.changes > 0;
  };

  if (!d) return null;

  // Rest end time lives in the draft, so leaving the screen (or the app being killed) doesn't lose the timer.
  const restEnd = d.restEnd ?? null;
  const setRestEnd = (t: number | null) => edit(x => { if ((x.restEnd ?? null) === restEnd) x.restEnd = t ?? undefined; });

  // w/r: values set on the watch (they win over what's typed here).
  const toggle = async (bi: number, si: number, watch?: { id: number; w: number; r: number }) => {
    const current = draft.current;
    const b = current?.blocks[bi], s = b?.sets[si];
    const key = `${bi}:${si}`;
    if (!current || !b || !s || closing.current || setChecks.current.has(key) || (!watch && deferredEdits.current)) return false;
    if (s.done) {
      edit(x => { x.blocks[bi].sets[si].done = false; });
      return true;
    }
    const sg = b.sugg[si] ?? b.sugg[b.sugg.length - 1];
    const weight = watch ? watch.w : num(s.weight) ?? sg?.weight;
    const reps = watch ? watch.r : num(s.reps) ?? sg?.reps;
    if (weight === undefined || !Number.isFinite(weight) || weight < 0 || reps === undefined || reps <= 0 || !Number.isInteger(reps)) {
      if (watch) {
        await saveWatchEdit(watch.id, () => {});
        return true;
      }
      Alert.alert('Hmm 🐕', 'Enter a weight (0 for bodyweight) and whole reps first.');
      return false;
    }
    setChecks.current.add(key);
    setChecking(true);
    try {
      const hist = s.warmup ? [] : await history(db, b.ex.id);
      const latest = draft.current;
      const block = latest?.blocks[bi], set = block?.sets[si];
      if (!latest || !block || !set || closing.current || block.ex.id !== b.ex.id ||
        set.done || set.weight !== s.weight || set.reps !== s.reps || set.warmup !== s.warmup) return false;
      const logged = block.sets.filter(o => o.done && !o.warmup).map(o => ({ weight: +o.weight, reps: +o.reps }));
      const kind = s.warmup ? null : isPR({ weight, reps }, [...hist, ...logged]);
      const logSet = (x: Draft) => {
        x.blocks[bi].sets[si] = { weight: String(weight), reps: String(reps), done: true, warmup: s.warmup };
        if (kind) x.prs = (x.prs ?? 0) + 1;
        if (!(block.linked && bi < latest.blocks.length - 1)) x.restEnd = Date.now() + REST_SECONDS * 1000;
      };
      if (watch) {
        if (!(await saveWatchEdit(watch.id, logSet))) return true;
      } else {
        edit(logSet);
      }
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
      if (kind) setPr({ kind, exercise: b.ex.name, weight, reps });
      return true;
    } catch (e) {
      if (watch) throw e;
      Alert.alert('Could not log set', String(e));
      return false;
    } finally {
      setChecks.current.delete(key);
      setChecking(setChecks.current.size > 0);
    }
  };

  const finish = async (watchId?: number) => {
    const current = draft.current;
    if (!current || closing.current || setChecks.current.size || (watchId === undefined && deferredEdits.current)) return false;
    if (!current.blocks.some(b => b.sets.some(s => s.done))) {
      if (watchId !== undefined) {
        await saveWatchEdit(watchId, () => {});
        return true;
      }
      Alert.alert('No sets logged yet', 'Complete a set before finishing your workout.');
      return false;
    }
    closing.current = true;
    setSaving(true);
    Keyboard.dismiss();
    const endedAt = Date.now();
    let hevyQueued: boolean;
    try {
      const result = await saveWorkout(db, current, endedAt, watchId);
      if (!result.saved) {
        closing.current = false;
        setSaving(false);
        return true;
      }
      hevyQueued = result.hevyQueued;
    } catch (e) {
      closing.current = false;
      setSaving(false);
      if (watchId !== undefined) throw e;
      Alert.alert('Could not save', String(e));
      return false;
    }
    draft.current = null;
    cancelRestNotification();
    publishWatch(db);
    const summary = summarize(current, endedAt);
    const { minutes, volume, sets, prs } = summary;
    router.replace({ pathname: '/summary', params: { name: current.name, minutes, volume, sets, prs, hevy: hevyQueued ? 'queued' : 'off' } });
    if (hevyQueued) void uploadQueuedHevy(db).catch(() => {});
    void shareWorkout(current.name, summary).catch(() => {});
    return true;
  };

  // Taps from the watch. Stale ones (set moved, or already in that state) are ignored.
  const onWatch = async (a: WatchAction): Promise<boolean> => {
    const current = draft.current;
    if (!current || closing.current || setChecks.current.size || deferredEdits.current) return false;

    // Apply phone edits to the committed draft if they arrive while the watch transaction is in flight.
    const pending: ((draft: Draft) => void)[] = [];
    deferredEdits.current = pending;
    try {
      if (a.startedAt === undefined || a.startedAt === current.startedAt) {
        if (a.type === 'finish') return await finish(a.id);
        if (a.type === 'rest' && Number.isFinite(a.add)) {
          await saveWatchEdit(a.id, x => { x.restEnd = a.add && x.restEnd ? x.restEnd + a.add : undefined; });
          return true;
        }
        if (a.type === 'set' || a.type === 'undo') {
          const block = current.blocks[a.bi];
          const set = block?.sets[a.si];
          if (set && block.ex.id === a.ex && set.done !== (a.type === 'set')) {
            if (a.type === 'set') return await toggle(a.bi, a.si, a);
            await saveWatchEdit(a.id, x => { x.blocks[a.bi].sets[a.si].done = false; });
            return true;
          }
        }
        // The already-matching state may include a phone edit whose autosave failed.
        await saveWatchEdit(a.id, () => {});
      } else {
        await acknowledgeWatchAction(db, a.id);
      }
      return true;
    } finally {
      deferredEdits.current = null;
      if (pending.length) edit(next => { for (const change of pending) change(next); });
    }
  };

  const saveAsRoutine = async () => {
    const items = d.blocks.map(b => ({
      id: b.ex.id, name: b.ex.name, sets: Math.max(1, b.sets.filter(s => !s.warmup).length), linked: b.linked,
    }));
    const id = await saveRoutine(db, { id: d.routineId, name: d.name.trim() || 'Routine', items });
    edit(x => { x.routineId = id; });
    Alert.alert(d.routineId ? 'Routine updated 🐾' : 'Routine saved 🐾', `"${d.name.trim() || 'Routine'}" is on the Workout tab.`);
  };

  const discard = () => {
    if (closing.current || deferredEdits.current) return;
    Alert.alert('Discard workout?', 'Nothing will be saved.', [
      { text: 'Keep going', style: 'cancel' },
      { text: 'Discard', style: 'destructive', onPress: async () => {
        const current = draft.current;
        if (!current || closing.current || deferredEdits.current) return;
        closing.current = true;
        try {
          await discardDraft(db, current.startedAt);
        } catch (e) {
          closing.current = false;
          return Alert.alert('Could not discard', String(e));
        }
        draft.current = null;
        publishWatch(db);
        setD(null);
        cancelRestNotification();
        router.back();
      } },
    ]);
  };

  const sets = d.blocks.flatMap(b => b.sets);
  const logged = sets.filter(s => s.done).length;
  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen options={{
        ...screenTheme(t),
        headerLeft: () => <Btn small variant="ghost" title="Discard" disabled={saving} onPress={discard} />,
        headerRight: () => <Btn small icon={saving ? undefined : 'check'} title={saving ? 'Saving…' : 'Finish'}
          disabled={saving || checking} busy={saving} onPress={() => void finish()} />,
        headerTitle: () => <Elapsed since={d.startedAt} />,
      }} />
      <KeyboardAvoidingView style={{ flex: 1 }} pointerEvents={saving ? 'none' : 'auto'}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={100}>
        <ScrollView contentContainerStyle={{ padding: 16, gap: 12, paddingBottom: 140 }} keyboardShouldPersistTaps="handled">
          <Card style={{ gap: 10 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Icon name="dumbbell" color={t.primaryDark} size={18} />
              <Txt weight="black" size={12} color={t.sub}>CURRENT WORKOUT</Txt>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <TextInput
                accessibilityLabel="Workout name"
                editable={!saving}
                value={d.name}
                onChangeText={v => edit(x => { x.name = v; })}
                style={{ flex: 1, fontFamily: font.black, fontSize: 24, color: t.text, paddingVertical: 2 }}
                placeholder="Workout name"
                placeholderTextColor={t.sub}
              />
              <Icon name="edit" color={t.sub} size={18} />
            </View>
            <View style={{ height: 5, borderRadius: 5, overflow: 'hidden', backgroundColor: t.line }}>
              <View style={{ flex: 1, width: `${sets.length ? logged / sets.length * 100 : 0}%`, backgroundColor: t.good }} />
            </View>
            <Txt weight="bold" size={12} color={t.sub}>{logged} of {sets.length} sets logged</Txt>
          </Card>
          {pairFrom !== null && d.blocks[pairFrom] && <PairBanner name={d.blocks[pairFrom].ex.name} onCancel={() => setPairFrom(null)} />}
          {/* Keyed by exercise (not position): after reordering, Android otherwise keeps stale placeholder hints in reused inputs */}
          {d.blocks.map((b, bi) => {
            const linkedNext = !!b.linked && bi < d.blocks.length - 1;
            const inSuperset = linkedNext || !!d.blocks[bi - 1]?.linked;
            const lighter = b.deload && b.sugg.some((s, i) => s.weight < b.prev[i].weight);
            const heavier = b.sugg.some((s, i) => s.weight > b.prev[i].weight);
            return (
            <Card key={`${b.ex.id}#${d.blocks.slice(0, bi).filter(o => o.ex.id === b.ex.id).length}`} style={[{ gap: 6 }, inSuperset && { borderLeftWidth: 6, borderLeftColor: t.superset }, linkedNext && { marginBottom: -6 }]}>
              <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12 }}>
                <View style={{ flex: 1 }}>
                  {inSuperset && <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                    <Icon name="link" color={t.superset} size={14} />
                    <Txt weight="black" size={11} color={t.superset}>SUPERSET</Txt>
                  </View>}
                  <Txt weight="black" size={18}>{b.ex.name}</Txt>
                  <Pressable onPress={() => setEditingEx(bi)} accessibilityRole="button"
                    accessibilityLabel={`Change progression for ${b.ex.name}`}
                    style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 5, paddingVertical: 4, opacity: pressed ? 0.6 : 1 })}>
                    <Txt size={12} color={t.sub}>{b.ex.rep_min}–{b.ex.rep_max} reps · +{b.ex.increment} kg at top</Txt>
                    <Icon name="edit" color={t.sub} size={14} />
                  </Pressable>
                  {lighter ? <Txt size={12} color={t.sub}>
                    {b.deloadWorkouts ? `No weight increase for ${b.deloadWorkouts} workout${b.deloadWorkouts === 1 ? '' : 's'}. ` : ''}
                    Deload suggested.
                  </Txt> : heavier ? <Txt size={12} color={t.sub}>Time to go heavier!</Txt> : null}
                </View>
                <Pressable accessibilityRole="button" accessibilityLabel={`Remove ${b.ex.name}`}
                  style={({ pressed }) => ({ width: 44, height: 44, alignItems: 'center', justifyContent: 'center',
                    borderRadius: 14, backgroundColor: pressed ? t.line : t.input })}
                  onPress={() => Alert.alert('Remove exercise?', b.ex.name, [
                  { text: 'Cancel', style: 'cancel' },
                  { text: 'Remove', style: 'destructive', onPress: () => { setPairFrom(null); edit(x => { x.blocks = removeAt(x.blocks, bi); }); } },
                ])}>
                  <Icon name="x" color={t.sub} size={18} />
                </Pressable>
              </View>
              <OrderControls items={d.blocks} index={bi} pairFrom={pairFrom} setPairFrom={setPairFrom}
                onChange={update => edit(x => { x.blocks = update(x.blocks); })} />
              <View style={{ flexDirection: 'row', gap: 6, paddingHorizontal: 4 }}>
                {['SET', 'PREV', 'KG', 'REPS', 'LOG'].map((h, i) => (
                  <Txt key={h} weight="bold" size={11} color={t.sub} style={{ width: [32, undefined, 64, 54, 44][i], flex: i === 1 ? 1 : undefined, textAlign: 'center' }}>{h}</Txt>
                ))}
              </View>
              {b.sets.map((s, si) => {
                const sg = b.sugg[si] ?? b.sugg[b.sugg.length - 1];
                const p = b.prev[si];
                const label = s.warmup ? 'W' : String(b.sets.slice(0, si + 1).filter(o => !o.warmup).length);
                const setName = s.warmup ? `${b.ex.name}, warm-up set ${si + 1}` : `${b.ex.name}, set ${label}`;
                const cell = { width: 64, minHeight: 44, textAlign: 'center' as const, fontFamily: font.bold, fontSize: 16, color: t.text, backgroundColor: s.done ? 'transparent' : t.input, borderRadius: 10, paddingVertical: 6 };
                const plateW = plateFor === `${bi}:${si}` && b.ex.equipment === 'barbell' ? num(s.weight) ?? sg?.weight : undefined;
                return (
                  <View key={`${si}:${sg?.weight}x${sg?.reps}`}>
                  <View /* new key when the hint changes: Android never repaints a changed placeholder */ style={{ flexDirection: 'row', gap: 6, alignItems: 'center', backgroundColor: s.done ? t.good + '26' : 'transparent', borderRadius: 12, padding: 4 }}>
                    <Pressable style={{ width: 32 }} hitSlop={6} accessibilityRole="button"
                      accessibilityLabel={`${setName} options`}
                      onPress={() => Alert.alert(s.warmup ? 'Warm-up set' : `Set ${label}`, b.ex.name, [
                        { text: 'Cancel', style: 'cancel' },
                        { text: 'Delete', style: 'destructive', onPress: () => edit(x => { x.blocks[bi].sets.splice(si, 1); }) },
                        { text: s.warmup ? 'Make working set' : 'Mark as warm-up', onPress: () => edit(x => { x.blocks[bi].sets[si].warmup = !s.warmup; }) },
                      ])}>
                      <Txt weight="black" color={s.warmup ? t.primary : undefined} style={{ textAlign: 'center' }}>{label}</Txt>
                    </Pressable>
                    <Txt size={13} color={t.sub} style={{ flex: 1, textAlign: 'center' }}>{p ? `${p.weight}×${p.reps}` : '—'}</Txt>
                    <TextInput style={cell} keyboardType="decimal-pad" value={s.weight} placeholder={sg ? String(sg.weight) : ''} placeholderTextColor={t.sub}
                      editable={!saving && !s.done} accessibilityLabel={`${setName}, weight in kilograms`}
                      onChangeText={v => edit(x => { const set = x.blocks[bi]?.sets[si]; if (set && !set.done) set.weight = v; })} selectTextOnFocus
                      onFocus={() => setPlateFor(`${bi}:${si}`)} onBlur={() => setPlateFor(p => (p === `${bi}:${si}` ? null : p))} />
                    <TextInput style={{ ...cell, width: 54 }} keyboardType="number-pad" value={s.reps} placeholder={sg ? String(sg.reps) : ''} placeholderTextColor={t.sub}
                      editable={!saving && !s.done} accessibilityLabel={`${setName}, reps`}
                      onChangeText={v => edit(x => { const set = x.blocks[bi]?.sets[si]; if (set && !set.done) set.reps = v; })} selectTextOnFocus />
                    <Pressable accessibilityRole="checkbox" accessibilityLabel={`${setName}, logged`} accessibilityState={{ checked: s.done }}
                      onPress={() => toggle(bi, si)}
                      style={({ pressed }) => ({ width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center',
                        backgroundColor: s.done ? t.good : t.input, borderWidth: 1, borderColor: s.done ? t.good : t.line, opacity: pressed ? 0.65 : 1 })}>
                      <Icon name={s.done ? 'check' : 'circle'} color={s.done ? '#1E1A17' : t.sub} size={19} />
                    </Pressable>
                  </View>
                  {plateW !== undefined && Number.isFinite(plateW) && plateW > 0 && <Txt size={12} color={t.primaryDark} style={{ textAlign: 'center' }}>{plateText(plateW)}</Txt>}
                  </View>
                );
              })}
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <View style={{ flex: 1 }}>
                  <Btn small variant="ghost" icon="minus" title="Remove set" disabled={b.sets.length <= 1}
                    onPress={() => edit(x => { x.blocks[bi].sets.pop(); })} />
                </View>
                <View style={{ flex: 1 }}>
                  <Btn small variant="ghost" icon="plus" title="Add set" onPress={() => edit(x => { x.blocks[bi].sets.push({ weight: '', reps: '', done: false }); })} />
                </View>
              </View>
            </Card>
            );
          })}
          {d.blocks.length === 0 && <Txt color={t.sub} style={{ textAlign: 'center', marginVertical: 20 }}>Add an exercise to get started 🐾</Txt>}
          <Btn icon="plus" title="Add exercise" onPress={() => setPicking(true)} />
          {d.blocks.length > 0 && <Btn variant="ghost" icon="save" title={d.routineId ? 'Update routine' : 'Save as routine'} onPress={saveAsRoutine} />}
          {d.blocks.length > 0 && <Txt size={12} color={t.sub} style={{ textAlign: 'center' }}>Tap the circle to log or uncheck a set. Uncheck a logged set to edit it. Tap a set number for warm-up and delete options.</Txt>}
        </ScrollView>
      </KeyboardAvoidingView>

      <View style={{ position: 'absolute', left: 12, right: 12, bottom: insets.bottom + 12 }}>
        {!saving && <RestTimer endAt={restEnd} setEndAt={setRestEnd} />}
      </View>

      <Modal visible={picking} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setPicking(false)}>
        <View style={{ flex: 1, backgroundColor: t.bg, paddingTop: (Platform.OS === 'android' ? insets.top : 0) + 16 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, marginBottom: 10 }}>
            <Txt weight="black" size={22} style={{ flex: 1 }}>Add exercise</Txt>
            <Btn small variant="ghost" title="Close" onPress={() => setPicking(false)} />
          </View>
          <ExerciseList onPick={async ex => {
            setPicking(false);
            const block = await makeBlock(db, ex);
            edit(x => { x.blocks.push(block); });
          }} />
        </View>
      </Modal>

      {editingEx !== null && d.blocks[editingEx] && (
        <ExerciseForm initial={d.blocks[editingEx].ex} onClose={saved => {
          setEditingEx(null);
          if (saved) edit(x => { // re-suggest every card of this exercise with the new rule
            for (const b of x.blocks) if (b.ex.id === saved.id) { b.ex = saved; b.sugg = suggestFor(b.prev, saved, b.deload); }
          });
        }} />
      )}

      <PRPopup pr={pr} onClose={() => setPr(null)} />
      <WatchActions onAction={onWatch} />
    </View>
  );
}

async function shareWorkout(title: string, summary: ReturnType<typeof summarize>) {
  if (supabase && (await supabase.auth.getSession()).data.session) {
    await supabase.from('posts').insert({ title, summary });
  }
}

function summarize(d: Draft, endedAt: number) {
  const completed = d.blocks.map(b => ({
    name: b.ex.name,
    sets: b.sets.filter(s => s.done).map(s => ({ weight: num(s.weight)!, reps: num(s.reps)!, warmup: s.warmup })),
  })).filter(b => b.sets.length > 0);
  const done = completed.flatMap(b => b.sets);
  return {
    minutes: Math.round((endedAt - d.startedAt) / 60000),
    volume: done.reduce((a, s) => a + s.weight * s.reps, 0),
    sets: done.length,
    prs: d.prs ?? 0,
    exercises: completed.map(({ name, sets }) => {
      const working = sets.filter(s => !s.warmup);
      const best = (working.length ? working : sets).reduce((a, s) => (s.weight > a.weight || (s.weight === a.weight && s.reps > a.reps) ? s : a));
      return { name, sets: sets.length, best: `${best.weight} kg × ${best.reps}` };
    }),
  };
}

function plateText(w: number) {
  const p = plates(w);
  if (p.underBar) return `🏋 ${w} kg is lighter than the 20 kg bar`;
  return `🏋 Each side: ${p.plates.join(' + ') || 'just the bar'}${p.rest ? ` (+${p.rest} kg you can’t make)` : ''}`;
}

function Elapsed({ since }: { since: number }) {
  const t = useTheme();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const iv = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(iv); }, []);
  const s = Math.floor((now - since) / 1000);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
    <Icon name="clock" color={t.primaryDark} size={17} />
    <Txt weight="black" size={17} style={{ fontVariant: ['tabular-nums'] }}>
      {h ? `${h}:` : ''}{String(m).padStart(h ? 2 : 1, '0')}:{String(s % 60).padStart(2, '0')}
    </Txt>
  </View>;
}
