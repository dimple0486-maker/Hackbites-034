import { KeyboardAvoidingView, Platform, StyleSheet, View } from 'react-native';

import { AppText, Banner, Button, Screen } from '@/components';
import { ChangePasswordForm } from '@/components/ChangePasswordForm';
import { useWorkerProfile } from '@/hooks/useWorkerProfile';
import { signOut } from '@/services/auth/session';
import { colors, space } from '@/theme';
import { firstName } from '@/utils/format';

/** Shown after signing in with an administrator-issued temporary password. */
export default function FirstTimeSetupScreen() {
  const { profile } = useWorkerProfile();

  return (
    <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen edges={['top', 'bottom']}>
        <View style={styles.head}>
          <AppText variant="title">{profile ? `Welcome, ${firstName(profile.full_name)}` : 'Welcome'}</AppText>
          {profile ? (
            <AppText muted>
              {profile.employee_id} · {profile.organisation.name}
            </AppText>
          ) : null}
        </View>
        <Banner
          tone="info"
          title="Set your own password"
          message="You signed in with a temporary password. Choose a new one that only you know before using the app."
        />
        <ChangePasswordForm
          employeeId={profile?.employee_id ?? ''}
          currentLabel="Temporary password"
          submitLabel="Save password and continue"
        />
        <Button label="Sign out" variant="ghost" onPress={() => void signOut()} />
      </Screen>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: colors.bg },
  head: { gap: space.xs, marginTop: space.lg },
});
