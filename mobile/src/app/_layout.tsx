import { QueryClientProvider } from '@tanstack/react-query';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';

import { bindQueryClientToDevice, queryClient } from '@/api/queryClient';
import { AppText, Banner } from '@/components';
import { apiConfig } from '@/config/env';
import { restoreSession } from '@/services/auth/session';
import { startConnectivityMonitor } from '@/services/connectivity';
import { startSyncTriggers } from '@/services/synchronization/syncEngine';
import { useSession } from '@/store/session';
import { colors, space } from '@/theme';

void SplashScreen.preventAutoHideAsync();
void SystemUI.setBackgroundColorAsync(colors.bg);

export default function RootLayout() {
  const status = useSession((s) => s.status);

  useEffect(() => {
    if (!apiConfig.ok) return;
    const unbindQuery = bindQueryClientToDevice();
    const stopSync = startSyncTriggers(); // before the monitor, so the first reachable check triggers a sync
    const stopMonitor = startConnectivityMonitor();
    restoreSession().catch(() => useSession.getState().setSignedOut('STORAGE_ERROR'));
    return () => {
      unbindQuery();
      stopMonitor();
      stopSync();
    };
  }, []);

  useEffect(() => {
    if (status !== 'loading' || !apiConfig.ok) SplashScreen.hide();
  }, [status]);

  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      {!apiConfig.ok ? (
        <ConfigurationError problem={apiConfig.problem} />
      ) : status === 'loading' ? (
        <View style={styles.fill} />
      ) : (
        <QueryClientProvider client={queryClient}>
          <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg }, animation: 'fade' }}>
            <Stack.Protected guard={status === 'signedIn'}>
              <Stack.Screen name="(app)" />
            </Stack.Protected>
            <Stack.Protected guard={status === 'passwordChangeRequired'}>
              <Stack.Screen name="first-time-setup" />
            </Stack.Protected>
            <Stack.Protected guard={status === 'signedOut'}>
              <Stack.Screen name="login" />
            </Stack.Protected>
          </Stack>
        </QueryClientProvider>
      )}
    </SafeAreaProvider>
  );
}

function ConfigurationError({ problem }: { problem: string }) {
  return (
    <SafeAreaView style={[styles.fill, styles.pad]}>
      <AppText variant="title">NAVI-SYNC</AppText>
      <Banner
        tone="danger"
        icon="error"
        title="This build is not configured"
        message={`${problem} The app cannot connect to an operations server. Contact the person who installed it.`}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: colors.bg },
  pad: { padding: space.lg, gap: space.lg },
});
