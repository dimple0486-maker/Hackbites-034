import { Tabs } from 'expo-router';
import { ClipboardList, FileWarning, House, Navigation, ShieldAlert } from 'lucide-react-native';

import { colors } from '@/theme';

export default function TabsLayout() {
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.textMuted,
        tabBarStyle: { backgroundColor: colors.surface, borderTopColor: colors.border, minHeight: 64 },
        tabBarLabelStyle: { fontSize: 12, fontWeight: '600' },
        sceneStyle: { backgroundColor: colors.bg },
      }}
    >
      <Tabs.Screen name="index" options={{ title: 'Home', tabBarIcon: ({ color }) => <House color={color} size={24} /> }} />
      <Tabs.Screen
        name="tasks"
        options={{ title: 'My Tasks', tabBarIcon: ({ color }) => <ClipboardList color={color} size={24} /> }}
      />
      <Tabs.Screen
        name="navigate"
        options={{ title: 'Navigate', tabBarIcon: ({ color }) => <Navigation color={color} size={24} /> }}
      />
      <Tabs.Screen
        name="report"
        options={{ title: 'Report', tabBarIcon: ({ color }) => <FileWarning color={color} size={24} /> }}
      />
      <Tabs.Screen
        name="safety"
        options={{
          title: 'Safety',
          tabBarActiveTintColor: colors.danger,
          tabBarIcon: ({ color }) => <ShieldAlert color={color} size={24} />,
        }}
      />
    </Tabs>
  );
}
