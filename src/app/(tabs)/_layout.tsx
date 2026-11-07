import { Tabs } from 'expo-router';
import type { ColorValue } from 'react-native';
import { Icon, type IconName } from '../../components/Icon';
import { font, useTheme } from '../../components/ui';

function icon(name: IconName) {
  return function TabIcon({ color, size }: { color: ColorValue; size: number }) {
    return <Icon name={name} color={color} size={size} />;
  };
}

export default function TabsLayout() {
  const t = useTheme();
  return (
    <Tabs
      screenOptions={{
        headerStyle: { backgroundColor: t.bg },
        headerTitleStyle: { fontFamily: font.black, color: t.text, fontSize: 22 },
        headerShadowVisible: false,
        tabBarStyle: { backgroundColor: t.card, borderTopColor: t.line },
        tabBarActiveTintColor: t.primaryDark,
        tabBarInactiveTintColor: t.sub,
        tabBarLabelStyle: { fontFamily: font.bold },
        sceneStyle: { backgroundColor: t.bg },
      }}>
      <Tabs.Screen name="index" options={{ title: 'Pack', tabBarIcon: icon('paw') }} />
      <Tabs.Screen name="workout" options={{ title: 'Workout', tabBarIcon: icon('dumbbell') }} />
      <Tabs.Screen name="exercises" options={{ title: 'Exercises', tabBarIcon: icon('library') }} />
      <Tabs.Screen name="profile" options={{ title: 'Me', tabBarIcon: icon('user') }} />
    </Tabs>
  );
}
