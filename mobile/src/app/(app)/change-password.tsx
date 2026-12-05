import { useRouter } from 'expo-router';
import { Alert, KeyboardAvoidingView, Platform } from 'react-native';

import { Banner, Screen } from '@/components';
import { ChangePasswordForm } from '@/components/ChangePasswordForm';
import { useWorkerProfile } from '@/hooks/useWorkerProfile';
import { useConnectivity } from '@/services/connectivity';
import { colors } from '@/theme';

export default function ChangePasswordScreen() {
  const router = useRouter();
  const { profile } = useWorkerProfile();
  const offline = useConnectivity((s) => s.networkConnected === false || s.server === 'unreachable');

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: colors.bg }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <Screen edges={['bottom']}>
        {offline ? (
          <Banner
            tone="warning"
            icon="offline"
            message="Changing your password needs a connection to the operations server."
          />
        ) : null}
        <Banner tone="info" message="After the change, every other device signed in to your account is signed out." />
        <ChangePasswordForm
          employeeId={profile?.employee_id ?? ''}
          currentLabel="Current password"
          submitLabel="Change password"
          onDone={() => {
            Alert.alert('Password changed', 'Use your new password the next time you sign in.');
            router.back();
          }}
        />
      </Screen>
    </KeyboardAvoidingView>
  );
}
