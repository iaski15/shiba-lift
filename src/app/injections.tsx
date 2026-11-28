import { Stack } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useRef, useState } from 'react';
import { FlatList, Pressable, View, type TextInputProps } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Btn, Card, Input, Txt, screenTheme, useTheme } from '../components/ui';
import { addInjection, listInjections, localDate, positiveDecimal, removeInjection, splitWeeklyAmount, validInjectionDate, type Injection } from '../lib/injections';

const WEEKDAYS = [
  ['Mon', 'Monday'], ['Tue', 'Tuesday'], ['Wed', 'Wednesday'], ['Thu', 'Thursday'],
  ['Fri', 'Friday'], ['Sat', 'Saturday'], ['Sun', 'Sunday'],
] as const;

const formatAmount = (value: number) => value.toLocaleString(undefined, { maximumSignificantDigits: 8 });

function Field({ label, ...props }: TextInputProps & { label: string }) {
  return (
    <View style={{ gap: 4 }}>
      <Txt size={13} weight="bold">{label}</Txt>
      <Input accessibilityLabel={label} {...props} />
    </View>
  );
}

function CompoundCalculator() {
  const t = useTheme();
  const [concentration, setConcentration] = useState('');
  const [weekly, setWeekly] = useState('');
  const [days, setDays] = useState<string[]>([]);
  const strength = positiveDecimal(concentration);
  const total = positiveDecimal(weekly);
  const result = strength && total && days.length ? splitWeeklyAmount(total, strength, days.length) : undefined;
  const invalid = (concentration.trim() !== '' && !strength) || (weekly.trim() !== '' && !total);

  return (
    <Card style={{ gap: 12 }}>
      <Txt size={18} weight="black" accessibilityRole="header">Compound calculator</Txt>
      <Txt size={13} color={t.sub}>Enter your weekly amount and concentration to calculate an equal split across the days you select.</Txt>
      <Field label="Concentration (mg/mL)" keyboardType="decimal-pad" value={concentration} onChangeText={setConcentration} />
      <Field label="Weekly amount (mg)" keyboardType="decimal-pad" value={weekly} onChangeText={setWeekly} />
      <Txt size={13} weight="bold">Injection days</Txt>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        {WEEKDAYS.map(([short, day]) => {
          const selected = days.includes(day);
          return (
            <Pressable key={day} accessibilityRole="checkbox" accessibilityLabel={day} accessibilityState={{ checked: selected }}
              onPress={() => setDays(current => current.includes(day) ? current.filter(item => item !== day) : [...current, day])}
              style={({ pressed }) => ({ minWidth: 44, minHeight: 44, paddingHorizontal: 8, borderRadius: 12, alignItems: 'center', justifyContent: 'center',
                borderWidth: 1, borderColor: selected ? t.primary : t.line, backgroundColor: selected ? t.primary : t.input, opacity: pressed ? 0.75 : 1 })}>
              <Txt size={13} weight="bold" color={selected ? '#2B2118' : t.text}>{short}</Txt>
            </Pressable>
          );
        })}
      </View>
      {invalid ? <Txt color={t.danger}>Enter positive numbers for the concentration and weekly amount.</Txt> : null}
      {strength && total && days.length > 0 && !result ? <Txt color={t.danger}>These values are outside the calculator’s range.</Txt> : null}
      {result && (
        <View accessibilityLiveRegion="polite" style={{ backgroundColor: t.input, borderRadius: 14, padding: 12, gap: 3 }}>
          <Txt size={13} color={t.sub}>{WEEKDAYS.filter(([, day]) => days.includes(day)).map(([, day]) => day).join(', ')}</Txt>
          <Txt weight="black" size={19}>≈ {formatAmount(result.mg)} mg · {formatAmount(result.ml)} mL per selected day</Txt>
        </View>
      )}
    </Card>
  );
}

export default function Injections() {
  const db = useSQLiteContext();
  const t = useTheme();
  const { bottom } = useSafeAreaInsets();
  const [entries, setEntries] = useState<Injection[] | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [loadFailed, setLoadFailed] = useState(false);
  const [compound, setCompound] = useState('');
  const [date, setDate] = useState(localDate);
  const [mg, setMg] = useState('');
  const [ml, setMl] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [deleteId, setDeleteId] = useState<number>();
  const [deleteError, setDeleteError] = useState('');
  const writing = useRef(false);

  useEffect(() => {
    let current = true;
    listInjections(db).then(rows => {
      if (current) setEntries(rows);
    }).catch(() => {
      if (current) setLoadFailed(true);
    });
    return () => { current = false; };
  }, [db, loadAttempt]);

  const save = async () => {
    if (writing.current || !entries) return;
    const name = compound.trim();
    const day = date.trim();
    const amount = positiveDecimal(mg);
    const volume = positiveDecimal(ml);
    if (!name) return setError('Enter the compound name.');
    if (!validInjectionDate(day)) return setError('Enter a valid date in YYYY-MM-DD format, up to today.');
    if (!amount || !volume) return setError('Enter positive amounts in both mg and mL.');
    setError('');
    writing.current = true;
    setBusy(true);
    try {
      const entry = await addInjection(db, { compound: name, date: day, mg: amount, ml: volume });
      setEntries(current => [entry, ...(current ?? [])].sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id));
      setCompound('');
      setDate(localDate());
      setMg('');
      setMl('');
    } catch {
      setError('Couldn’t save this entry. Try again.');
    } finally {
      writing.current = false;
      setBusy(false);
    }
  };

  const remove = async (id: number) => {
    if (writing.current) return;
    writing.current = true;
    setBusy(true);
    setDeleteError('');
    try {
      await removeInjection(db, id);
      setEntries(current => current?.filter(entry => entry.id !== id) ?? []);
      setDeleteId(undefined);
    } catch {
      setDeleteError('Couldn’t delete this entry. Try again.');
    } finally {
      writing.current = false;
      setBusy(false);
    }
  };

  return (
    <>
      <Stack.Screen options={screenTheme(t)} />
      <FlatList
        data={entries ?? []}
        keyExtractor={entry => String(entry.id)}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ padding: 16, paddingBottom: 16 + bottom, gap: 10 }}
        ListHeaderComponent={(
          <View style={{ gap: 16 }}>
            <Card style={{ gap: 12 }}>
              <Txt size={18} weight="black" accessibilityRole="header">Log an injection</Txt>
              <Txt size={13} color={t.sub}>Your log is stored on this device and stays out of workout backups.</Txt>
              <Field label="Compound" value={compound} onChangeText={setCompound} maxLength={100} editable={!busy} />
              <Field label="Date (YYYY-MM-DD)" value={date} onChangeText={setDate} maxLength={10} editable={!busy} />
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <View style={{ flex: 1 }}><Field label="Amount (mg)" keyboardType="decimal-pad" value={mg} onChangeText={setMg} editable={!busy} /></View>
                <View style={{ flex: 1 }}><Field label="Volume (mL)" keyboardType="decimal-pad" value={ml} onChangeText={setMl} editable={!busy} /></View>
              </View>
              {error ? <Txt accessibilityRole="alert" color={t.danger}>{error}</Txt> : null}
              <Btn title="Save injection" onPress={save} disabled={busy || !entries} busy={busy} />
            </Card>
            <CompoundCalculator />
            <Txt size={18} weight="black" accessibilityRole="header">Injection history</Txt>
          </View>
        )}
        ListEmptyComponent={loadFailed ? (
          <Card style={{ gap: 8 }}>
            <Txt accessibilityRole="alert">Couldn’t load injection history.</Txt>
            <Btn small variant="ghost" title="Retry" onPress={() => { setLoadFailed(false); setLoadAttempt(n => n + 1); }} />
          </Card>
        ) : <Txt color={t.sub}>{entries ? 'No injections logged yet.' : 'Loading injection history…'}</Txt>}
        renderItem={({ item }) => (
          <Card style={{ gap: 8 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <View style={{ flex: 1 }}>
                <Txt weight="bold">{item.compound}</Txt>
                <Txt size={13} color={t.sub}>{item.date} · {item.mg} mg · {item.ml} mL</Txt>
              </View>
              {deleteId !== item.id && <Btn small variant="ghost" title="Delete" accessibilityLabel={`Delete ${item.compound} entry from ${item.date}`}
                disabled={busy} onPress={() => { setDeleteError(''); setDeleteId(item.id); }} />}
            </View>
            {deleteId === item.id && (
              <View style={{ gap: 8 }}>
                <Txt>Delete this injection from your history?</Txt>
                {deleteError ? <Txt accessibilityRole="alert" color={t.danger}>{deleteError}</Txt> : null}
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  <Btn small variant="ghost" title="Cancel" disabled={busy} onPress={() => setDeleteId(undefined)} />
                  <Btn small variant="danger" title="Delete entry" disabled={busy} onPress={() => remove(item.id)} />
                </View>
              </View>
            )}
          </Card>
        )}
      />
    </>
  );
}
