import { router, Stack, useLocalSearchParams } from 'expo-router';
import { ScrollView, View } from 'react-native';
import { Icon, type IconName } from '../components/Icon';
import { Shiba } from '../components/Shiba';
import { Btn, Card, Txt, screenTheme, useTheme } from '../components/ui';

// Heaviest thing you out-lifted wins. Weights are rough on purpose.
const THINGS: [kg: number, emoji: string, one: string, many: string][] = [
  [10, '🐕', 'Shiba Inu', 'Shiba Inus'],
  [200, '🏍️', 'motorcycle', 'motorcycles'],
  [450, '🎹', 'grand piano', 'grand pianos'],
  [1500, '🚗', 'car', 'cars'],
  [6000, '🐘', 'elephant', 'elephants'],
  [8000, '🦖', 'T-rex', 'T-rexes'],
  [150000, '🐋', 'blue whale', 'blue whales'],
];

function funFact(volume: number) {
  const [kg, emoji, one, many] = [...THINGS].reverse().find(([kg]) => volume >= kg) ?? THINGS[0];
  const n = volume / kg;
  const nice = n >= 10 ? Math.round(n).toLocaleString() : String(Math.round(n * 10) / 10);
  return `${emoji} That's about ${nice} ${n === 1 ? one : many}!`;
}

export default function Summary() {
  const t = useTheme();
  const p = useLocalSearchParams<{ name: string; minutes: string; volume: string; sets: string; prs: string; hevy: string }>();
  const volume = Number(p.volume) || 0, prs = Number(p.prs) || 0;
  const stat = (icon: IconName, value: string, label: string) => (
    <Card style={{ flex: 1, alignItems: 'center', gap: 4, paddingVertical: 12, paddingHorizontal: 6 }}>
      <View style={{ backgroundColor: t.primary + '22', borderRadius: 20, padding: 6 }}>
        <Icon name={icon} size={18} color={t.primaryDark} />
      </View>
      <Txt weight="black" size={20} style={{ textAlign: 'center' }}>{value}</Txt>
      <Txt size={12} color={t.sub} style={{ textAlign: 'center' }}>{label}</Txt>
    </Card>
  );
  return (
    <ScrollView style={{ backgroundColor: t.bg }} contentContainerStyle={{ padding: 20, gap: 14 }}>
      <Stack.Screen options={screenTheme(t)} />
      <View style={{ alignItems: 'center', gap: 6, paddingBottom: 4 }}>
        <View style={{ backgroundColor: t.primary + '22', borderRadius: 60, padding: 6 }}>
          <Shiba size={100} mood="hype" />
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
          <Icon name="check" size={18} color={t.good} />
          <Txt weight="black" size={13} color={t.sub}>WORKOUT SAVED</Txt>
        </View>
        <Txt accessibilityRole="header" weight="black" size={26} style={{ textAlign: 'center' }}>{p.name || 'Workout'}</Txt>
      </View>
      <Card style={{ alignItems: 'center', gap: 4, paddingVertical: 18 }}>
        <Txt weight="bold" color={t.sub}>Total weight lifted</Txt>
        <Txt weight="black" size={42} style={{ textAlign: 'center' }}>{Math.round(volume).toLocaleString()} <Txt weight="black" size={24} color={t.sub}>kg</Txt></Txt>
        <Txt weight="bold" size={14} style={{ textAlign: 'center' }}>{volume > 0 ? funFact(volume) : 'Bodyweight day. Still counts!'}</Txt>
      </Card>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        {stat('clock', `${p.minutes ?? 0} min`, 'Duration')}
        {stat('dumbbell', String(p.sets ?? 0), 'Sets')}
        {stat('trophy', String(prs), prs === 1 ? 'PR' : 'PRs')}
      </View>
      {p.hevy === 'queued' && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 8 }}>
          <Icon name="cloud" size={20} color={t.sub} />
          <Txt size={13} color={t.sub} style={{ flex: 1 }}>Hevy upload queued. Sync runs in the background.</Txt>
        </View>
      )}
      <Btn title="Done" icon="check" onPress={() => router.back()} />
    </ScrollView>
  );
}
