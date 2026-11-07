import { router, useFocusEffect } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useCallback, useRef, useState } from 'react';
import { Alert, Pressable, ScrollView, View } from 'react-native';
import { Icon } from '../../components/Icon';
import { Shiba } from '../../components/Shiba';
import { Btn, Card, Txt, kg, useTheme } from '../../components/ui';
import {
  getDraft, listRoutines, listWorkouts, makeBlock, newDraft, routineBlocks, startDraft, workoutExercises,
  type Draft, type Routine, type WorkoutRow,
} from '../../lib/db';

export default function Workout() {
  const db = useSQLiteContext();
  const t = useTheme();
  const [draft, setDraftState] = useState<Draft | null>(null);
  const [past, setPast] = useState<WorkoutRow[]>([]);
  const [routines, setRoutines] = useState<Routine[]>([]);
  const [draftStatus, setDraftStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [pending, setPending] = useState<string | null>(null);
  const focus = useRef<{ ready: boolean } | null>(null);
  const opening = useRef(false);

  useFocusEffect(useCallback(() => {
    const visit = { ready: false };
    focus.current = visit;
    setDraftStatus('loading');
    if (!opening.current) setPending(null);
    getDraft(db).then(existing => {
      if (focus.current !== visit) return;
      visit.ready = true;
      setDraftState(existing);
      setDraftStatus('ready');
    }).catch(() => {
      if (focus.current !== visit) return;
      setDraftStatus('error');
      Alert.alert('Could not check for a saved workout', 'Open this tab again to retry.');
    });
    listWorkouts(db).then(rows => {
      if (focus.current === visit) setPast(rows);
    }).catch(error => console.warn('Could not load workouts', error));
    listRoutines(db).then(rows => {
      if (focus.current === visit) setRoutines(rows);
    }).catch(error => console.warn('Could not load routines', error));
    return () => { focus.current = null; };
  }, [db]));

  const open = async (action: string, create?: () => Draft | Promise<Draft>) => {
    const visit = focus.current;
    if (!visit?.ready || opening.current) return;
    opening.current = true;
    setPending(action);
    try {
      const existing = await getDraft(db);
      if (focus.current !== visit) return;
      setDraftState(existing);
      if (create) {
        if (existing) return Alert.alert('Workout in progress', 'Finish or discard your current workout first.');
        const next = await create();
        if (focus.current !== visit) return;
        if (!(await startDraft(db, next))) {
          const current = await getDraft(db);
          if (focus.current !== visit) return;
          setDraftState(current);
          if (!current) return Alert.alert('Could not open the workout', 'Please try again.');
          return Alert.alert('Workout in progress', 'Resume your current workout before starting another.');
        }
      } else if (!existing) {
        return Alert.alert('No workout to resume', 'You can start a new workout here.');
      }
      if (focus.current !== visit) return;
      router.push('/active');
      visit.ready = false;
    } catch {
      if (focus.current === visit) Alert.alert('Could not open the workout', 'Please try again.');
    } finally {
      opening.current = false;
      if (focus.current && (focus.current !== visit || visit.ready)) setPending(null);
    }
  };
  const repeat = (w: WorkoutRow) => open(`repeat-${w.id}`, async () => {
    const exercises = await workoutExercises(db, w.id);
    return newDraft(w.name, await Promise.all(exercises.map(e => makeBlock(db, e))));
  });
  const openDisabled = draftStatus !== 'ready' || pending !== null;
  const sets = draft?.blocks.flatMap(b => b.sets) ?? [];
  const completed = sets.filter(s => s.done).length;

  return (
    <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }}>
      <Card style={{ gap: 16, padding: 20 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
          <View style={{ flex: 1, gap: 4 }}>
            <Txt weight="black" size={12} color={t.sub}>{draft ? 'IN PROGRESS' : 'TRAINING'}</Txt>
            <Txt accessibilityRole="header" weight="black" size={24}>{draft ? draft.name : 'Ready to lift, fren?'}</Txt>
            {!draft && <Txt size={13} color={t.sub}>Build your workout as you go.</Txt>}
          </View>
          <View style={{ backgroundColor: t.primary + '22', borderRadius: 44, padding: 6 }}>
            <Shiba size={70} mood={draft ? 'hype' : 'happy'} />
          </View>
        </View>
        {draft && (
          <View style={{ gap: 6 }}>
            <Txt weight="bold" size={13} color={t.sub}>{sets.length ? `${completed} of ${sets.length} sets complete` : 'Add an exercise to start logging sets.'}</Txt>
            {sets.length > 0 && (
              <View style={{ height: 6, borderRadius: 3, backgroundColor: t.line, overflow: 'hidden' }}>
                <View style={{ width: `${(completed / sets.length) * 100}%`, height: 6, borderRadius: 3, backgroundColor: t.primary }} />
              </View>
            )}
          </View>
        )}
        {draftStatus !== 'ready' ? (
          <Btn title={draftStatus === 'loading' ? 'Checking for a workout…' : 'Workout unavailable'} icon="clock" disabled busy={draftStatus === 'loading'} onPress={() => {}} />
        ) : draft ? (
          <Btn title={pending === 'resume' ? 'Opening workout…' : 'Resume workout'} icon="play" disabled={openDisabled} busy={pending === 'resume'} onPress={() => open('resume')} />
        ) : (
          <Btn title={pending === 'empty' ? 'Starting workout…' : 'Start empty workout'} icon="plus" disabled={openDisabled} busy={pending === 'empty'} onPress={() => open('empty', () => newDraft('Workout', []))} />
        )}
      </Card>

      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8 }}>
        <Txt accessibilityRole="header" weight="black" size={18} style={{ flex: 1 }}>Routines</Txt>
        <Btn small variant="ghost" title="New routine" icon="plus" onPress={() => router.push('/routine')} />
      </View>
      {routines.length === 0 && (
        <Card><Txt size={13} color={t.sub}>Save a routine to start your next workout with exercises already picked.</Txt></Card>
      )}
      {routines.map(r => (
        <Card key={r.id} style={{ gap: 10 }}>
          <View style={{ gap: 2 }}>
            <Txt weight="black" size={16}>{r.name}</Txt>
            <Txt size={12} color={t.sub} numberOfLines={2}>{r.items.map(i => i.name).join(' · ')}</Txt>
          </View>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <Btn small title={pending === `routine-${r.id}` ? 'Starting…' : 'Start'} icon="play" accessibilityLabel={`Start ${r.name}`} disabled={openDisabled} busy={pending === `routine-${r.id}`}
              onPress={() => open(`routine-${r.id}`, async () => newDraft(r.name, await routineBlocks(db, r), r.id))} />
            <Btn small variant="ghost" title="Edit" icon="edit" accessibilityLabel={`Edit ${r.name}`} onPress={() => router.push({ pathname: '/routine', params: { id: r.id } })} />
          </View>
        </Card>
      ))}

      {past.length > 0 && <>
        <Txt accessibilityRole="header" weight="black" size={18} style={{ marginTop: 8 }}>Repeat a workout</Txt>
        <Txt size={13} color={t.sub} style={{ marginTop: -8 }}>Same exercises, with Shiba’s suggested weights and reps.</Txt>
        {past.filter((w, i) => past.findIndex(x => x.name === w.name) === i).slice(0, 10).map(w => (
          <Pressable key={w.id} accessibilityRole="button" accessibilityState={{ disabled: openDisabled, busy: pending === `repeat-${w.id}` }}
            disabled={openDisabled} onPress={() => repeat(w)} style={({ pressed }) => ({ opacity: openDisabled ? 0.5 : pressed ? 0.75 : 1 })}>
            <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <View style={{ flex: 1, gap: 2 }}>
                <Txt weight="bold">{w.name}</Txt>
                <Txt size={12} color={t.sub}>{new Date(w.started_at).toLocaleDateString()} · {w.sets} set{w.sets === 1 ? '' : 's'} · {kg(w.volume)}</Txt>
              </View>
              <View style={{ flexDirection: 'row', gap: 4, alignItems: 'center', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 6, backgroundColor: t.primary + '22' }}>
                <Icon name="repeat" size={16} color={t.primaryDark} />
                <Txt weight="black" size={12}>{pending === `repeat-${w.id}` ? 'Starting…' : 'Repeat'}</Txt>
              </View>
            </Card>
          </Pressable>
        ))}
      </>}
    </ScrollView>
  );
}
