import { router, Stack } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useState } from 'react';
import { Alert, ScrollView, Switch, View } from 'react-native';
import { ProgressionFields, toText, type RangeText } from '../components/ProgressionFields';
import { Btn, Card, Input, Txt, screenTheme, useTheme } from '../components/ui';
import { getDeloadSettings, getProgDefaults, setDeloadSettings, setProgDefaults } from '../lib/db';
import { DEFAULT_RANGE, parseDeloadWorkouts, parseRange } from '../lib/progression';

export default function Settings() {
  const db = useSQLiteContext();
  const t = useTheme();
  const [range, setRange] = useState<RangeText>(toText(DEFAULT_RANGE));
  const [deload, setDeload] = useState(true);
  const [deloadWorkouts, setDeloadWorkouts] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [savingDeload, setSavingDeload] = useState(false);
  useEffect(() => {
    let mounted = true;
    Promise.all([getProgDefaults(db), getDeloadSettings(db)]).then(([r, settings]) => {
      if (!mounted) return;
      setRange(toText(r));
      setDeload(settings.enabled);
      setDeloadWorkouts(String(settings.workouts));
      setLoaded(true);
    }).catch(e => { if (mounted) Alert.alert('Could not load progression settings', String(e)); });
    return () => { mounted = false; };
  }, [db]);

  const saveDeload = async () => {
    const workouts = parseDeloadWorkouts(deloadWorkouts);
    if (workouts === null) return Alert.alert('Check the workout count', 'Enter a positive whole number.');
    setSavingDeload(true);
    try {
      await setDeloadSettings(db, deload, workouts);
      setDeloadWorkouts(String(workouts));
      Alert.alert('Deload settings saved');
    } catch (e) {
      Alert.alert('Could not save deload settings', String(e));
    } finally {
      setSavingDeload(false);
    }
  };

  const save = () => {
    const r = parseRange(range);
    if (typeof r === 'string') return Alert.alert('Check the numbers', r);
    const apply = async (all: boolean) => {
      await setProgDefaults(db, r, all);
      router.back();
      Alert.alert('Saved 🐾', all ? 'Every exercise now uses this rule.' : 'New exercises will use this rule.');
    };
    Alert.alert('Use this for which exercises?', 'All exercises replaces any per-exercise settings you made.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Only new ones', onPress: () => apply(false) },
      { text: 'All exercises', onPress: () => apply(true) },
    ]);
  };

  return (
    <ScrollView style={{ backgroundColor: t.bg }} contentContainerStyle={{ padding: 16, gap: 14 }} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ ...screenTheme(t), title: 'Progression' }} />
      <Card style={{ gap: 12 }}>
        <Txt weight="black" size={18}>Progressive overload</Txt>
        <ProgressionFields value={range} onChange={setRange} />
      </Card>
      <Btn title="Save progression rule" onPress={save} disabled={!loaded} />
      <Btn variant="ghost" title="Reset to 8–12 reps, +2.5 kg" onPress={() => setRange(toText(DEFAULT_RANGE))} disabled={!loaded} />
      <Card style={{ gap: 12 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <Txt weight="black" size={18} style={{ flex: 1 }}>Suggest deloads</Txt>
          <Switch value={deload} onValueChange={setDeload} trackColor={{ true: t.primary, false: t.line }} thumbColor="#fff"
            accessibilityLabel="Suggest deloads" disabled={!loaded || savingDeload} />
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <Txt weight="bold" style={{ flex: 1 }}>Workouts at the same weight before deloading</Txt>
          <Input value={deloadWorkouts} onChangeText={setDeloadWorkouts} keyboardType="number-pad" selectTextOnFocus
            editable={loaded && !savingDeload} accessibilityLabel="Workouts at the same weight before deloading"
            style={{ width: 72, textAlign: 'center' }} />
        </View>
        <Txt size={12} color={t.sub}>
          Shiba counts repeat workouts for each lift at its heaviest working weight, then suggests dropping about 10%. Changing the weight resets the count.
        </Txt>
        <Btn title="Save deload settings" variant="ghost" onPress={saveDeload}
          disabled={!loaded || savingDeload} busy={savingDeload} />
      </Card>
      <Txt size={12} color={t.sub} style={{ textAlign: 'center' }}>
        Want a different rule for one lift? Tap its “reps · kg” line during a workout, or tap it in the Exercises tab.
      </Txt>
    </ScrollView>
  );
}
