import { useRouter } from 'expo-router';
import { ChevronRight } from 'lucide-react-native';
import { useState } from 'react';
import { Alert, Pressable, StyleSheet, View } from 'react-native';

import { AppText, Button, Card, InfoRow, Screen } from '@/components';
import { apiConfig } from '@/config/env';
import { outbox, unsyncedTotal } from '@/database/repositories';
import { useLocalStatus } from '@/hooks/useLocalStatus';
import { signOut } from '@/services/auth/session';
import { appVersion, buildNumber, deviceDescription } from '@/services/device';
import { useSession } from '@/store/session';
import { colors, space, touchTarget } from '@/theme';

function NavRow({ label, detail, href, last }: { label: string; detail?: string; href: string; last?: boolean }) {
  const router = useRouter();
  return (
    <Pressable
      onPress={() => router.push(href as never)}
      accessibilityRole="button"
      accessibilityLabel={detail ? `${label}, ${detail}` : label}
      style={({ pressed }) => [
        styles.navRow,
        !last && styles.divider,
        pressed && { backgroundColor: colors.surfaceRaised },
      ]}
    >
      <View style={styles.navText}>
        <AppText variant="bodyStrong">{label}</AppText>
        {detail ? (
          <AppText variant="caption" muted>
            {detail}
          </AppText>
        ) : null}
      </View>
      <ChevronRight color={colors.textMuted} size={22} />
    </Pressable>
  );
}

export default function SettingsScreen() {
  const local = useLocalStatus();
  const userId = useSession((s) => s.userId);
  const [signingOut, setSigningOut] = useState(false);

  const confirmSignOut = async () => {
    const pending = userId ? unsyncedTotal(await outbox.countsFor(userId).catch(() => null) ?? emptyCounts) : 0;
    const warning =
      pending > 0
        ? `\n\n${pending} record${pending > 1 ? 's have' : ' has'} not reached the server yet. ${pending > 1 ? 'They stay' : 'It stays'} on this device and will upload the next time you sign in here.`
        : '';
    Alert.alert('Sign out?', `You will need your password to sign in again.${warning}`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Sign out',
        style: 'destructive',
        onPress: async () => {
          setSigningOut(true);
          await signOut();
        },
      },
    ]);
  };

  const serverHost = apiConfig.ok ? new URL(apiConfig.baseUrl).host : 'Not configured';

  return (
    <Screen edges={['bottom']}>
      <Card title="Account">
        <NavRow label="Change password" href="/change-password" />
        <NavRow label="Signed-in devices" href="/devices" last />
      </Card>

      <Card title="Offline data">
        <InfoRow
          label="Offline storage"
          value={local.storageError ? 'Unavailable' : local.storageReady ? 'Ready' : 'Opening…'}
        />
        <NavRow
          label="Sync centre"
          detail={local.unsynced ? `${local.unsynced} waiting` : 'Nothing waiting'}
          href="/sync"
          last
        />
      </Card>

      <Card title="Permissions">
        <InfoRow
          label="Location"
          value="Only when you tap Use GPS"
          detail="Shown on this phone only, never tracked in the background. Sent only if you attach it to a defect report. Checkpoint scans are sent because they confirm where you were."
        />
        <InfoRow
          label="Camera"
          value="Photos and checkpoint codes"
          detail="Used when you photograph evidence or scan a checkpoint. Photos are stripped of location and other details."
        />
        <InfoRow
          label="Step counter"
          value="Only for the experimental estimate"
          detail="Used only while the experimental step-based estimate is switched on in Navigate. Off by default."
          last
        />
      </Card>

      <Card title="Privacy">
        <AppText muted>
          This version stores on this device: your profile as last sent by the server, and a sign-in token
          kept in the phone&apos;s secure keystore. Your password is never stored. Signing out removes both.
        </AppText>
      </Card>

      <Card title="About">
        <InfoRow label="App version" value={`${appVersion} (build ${buildNumber})`} />
        <InfoRow label="Device" value={deviceDescription()} />
        <InfoRow label="Operations server" value={serverHost} last />
      </Card>

      <Button label="Sign out" variant="danger" onPress={() => void confirmSignOut()} loading={signingOut} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  navRow: { flexDirection: 'row', alignItems: 'center', minHeight: touchTarget, gap: space.md },
  navText: { flex: 1, gap: 2 },
  divider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
});

const emptyCounts = {
  PENDING: 0,
  UPLOADING: 0,
  SYNCED: 0,
  FAILED: 0,
  RETRY_REQUIRED: 0,
  CONFLICT_REQUIRES_REVIEW: 0,
  DISMISSED: 0,
};
