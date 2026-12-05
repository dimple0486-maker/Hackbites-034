import { Stack } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { SafetyWatch } from '@/components/SafetyWatch';
import { colors } from '@/theme';

export default function SignedInLayout() {
  return (
    <View style={styles.fill}>
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: colors.bg },
          headerTintColor: colors.text,
          headerTitleStyle: { fontWeight: '700' },
          headerShadowVisible: false,
          contentStyle: { backgroundColor: colors.bg },
        }}
      >
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="profile" options={{ title: 'Profile' }} />
        <Stack.Screen name="settings" options={{ title: 'Settings' }} />
        <Stack.Screen name="change-password" options={{ title: 'Change password' }} />
        <Stack.Screen name="devices" options={{ title: 'Signed-in devices' }} />
        <Stack.Screen name="sync" options={{ title: 'Sync centre' }} />
        <Stack.Screen name="notifications" options={{ title: 'Notifications' }} />
        <Stack.Screen name="work-order/[id]" options={{ title: 'Work order' }} />
        <Stack.Screen name="shifts/history" options={{ title: 'Shift history' }} />
        <Stack.Screen name="inspection/new" options={{ title: 'Start an inspection' }} />
        <Stack.Screen name="inspection/[id]" options={{ title: 'Inspection' }} />
        <Stack.Screen name="defect/new" options={{ title: 'Report a defect' }} />
        <Stack.Screen name="defect/[id]" options={{ title: 'Defect report' }} />
        <Stack.Screen name="scan" options={{ title: 'Scan checkpoint' }} />
        <Stack.Screen name="safety-console" options={{ title: 'Safety console' }} />
        <Stack.Screen name="add-worker" options={{ title: 'Add a person' }} />
      </Stack>
      {/* SOS, alarms and evacuation alerts are shown above every screen. */}
      <SafetyWatch />
    </View>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1, backgroundColor: colors.bg } });
