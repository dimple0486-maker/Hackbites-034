import { zodResolver } from '@hookform/resolvers/zod';
import { useEffect, useRef, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { KeyboardAvoidingView, Platform, StyleSheet, View, type TextInputInstance } from 'react-native';

import { ApiError } from '@/api/errors';
import { AppText, Banner, Button, Screen, TextField } from '@/components';
import { meta } from '@/database/repositories';
import { signIn } from '@/services/auth/session';
import { useConnectivity } from '@/services/connectivity';
import { describeSignOutReason, useSession } from '@/store/session';
import { colors, space } from '@/theme';
import { loginSchema, type LoginForm } from '@/validation/auth';

const LOGIN_ERRORS: Record<string, string> = {
  INVALID_CREDENTIALS: 'Organisation code, employee ID or password is incorrect.',
  ACCOUNT_LOCKED:
    'Too many failed sign-in attempts. Try again later or ask your supervisor to reset your password.',
  ACCOUNT_INACTIVE: 'This account is not active. Contact your supervisor.',
};

function loginErrorMessage(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.isConnectivity) return 'Unable to connect to the operations server. Check your connection and try again.';
    return LOGIN_ERRORS[e.code] ?? e.message;
  }
  return 'Sign-in failed. Please try again.';
}

export default function LoginScreen() {
  const reason = describeSignOutReason(useSession((s) => s.signOutReason));
  const noNetwork = useConnectivity((s) => s.networkConnected === false);
  const [formError, setFormError] = useState<string | null>(null);
  const employeeRef = useRef<TextInputInstance>(null);
  const passwordRef = useRef<TextInputInstance>(null);

  const { control, handleSubmit, setValue, setError, formState } = useForm<LoginForm>({
    resolver: zodResolver(loginSchema),
    defaultValues: { organisationCode: '', employeeId: '', password: '' },
  });

  // Prefill the last organisation code and employee ID used on this device (never the password).
  useEffect(() => {
    void (async () => {
      const [org, emp] = await Promise.all([meta.get('last_org_code'), meta.get('last_employee_id')]);
      if (org) setValue('organisationCode', org);
      if (emp) setValue('employeeId', emp);
    })().catch(() => undefined);
  }, [setValue]);

  const onSubmit = handleSubmit(async (v) => {
    setFormError(null);
    try {
      await signIn(v.organisationCode, v.employeeId, v.password);
    } catch (e) {
      setValue('password', '');
      if (e instanceof ApiError && e.code === 'VALIDATION_ERROR') {
        const map = { organisation_code: 'organisationCode', employee_id: 'employeeId', password: 'password' } as const;
        for (const [field, msgs] of Object.entries(e.fields)) {
          const key = map[field as keyof typeof map];
          if (key) setError(key, { message: msgs[0] });
        }
      }
      setFormError(loginErrorMessage(e));
    }
  });

  return (
    <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen edges={['top', 'bottom']}>
        <View style={styles.brand}>
          <AppText variant="title" color={colors.primary} style={styles.wordmark}>
            NAVI-SYNC
          </AppText>
          <AppText variant="heading">Worker sign-in</AppText>
          <AppText muted>Use the details given to you by your organisation.</AppText>
        </View>

        {reason ? <Banner tone="warning" icon="warning" message={reason} /> : null}
        {noNetwork ? (
          <Banner
            tone="warning"
            icon="offline"
            title="No network"
            message="Signing in needs a connection to the operations server."
          />
        ) : null}
        {formError ? <Banner tone="danger" icon="error" message={formError} /> : null}

        <Controller
          control={control}
          name="organisationCode"
          render={({ field, fieldState }) => (
            <TextField
              label="Organisation code"
              value={field.value}
              onChangeText={field.onChange}
              onBlur={field.onBlur}
              error={fieldState.error?.message}
              autoCapitalize="characters"
              autoCorrect={false}
              returnKeyType="next"
              onSubmitEditing={() => employeeRef.current?.focus()}
            />
          )}
        />
        <Controller
          control={control}
          name="employeeId"
          render={({ field, fieldState }) => (
            <TextField
              ref={employeeRef}
              label="Employee ID"
              value={field.value}
              onChangeText={field.onChange}
              onBlur={field.onBlur}
              error={fieldState.error?.message}
              autoCapitalize="characters"
              autoCorrect={false}
              autoComplete="username"
              textContentType="username"
              returnKeyType="next"
              onSubmitEditing={() => passwordRef.current?.focus()}
            />
          )}
        />
        <Controller
          control={control}
          name="password"
          render={({ field, fieldState }) => (
            <TextField
              ref={passwordRef}
              label="Password"
              secure
              value={field.value}
              onChangeText={field.onChange}
              onBlur={field.onBlur}
              error={fieldState.error?.message}
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="current-password"
              textContentType="password"
              returnKeyType="go"
              onSubmitEditing={() => void onSubmit()}
            />
          )}
        />

        <Button label="Sign in" onPress={() => void onSubmit()} loading={formState.isSubmitting} />

        <AppText muted variant="caption" style={styles.help}>
          Forgotten your password or locked out? Ask your supervisor or administrator to issue a new
          temporary password.
        </AppText>
      </Screen>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: colors.bg },
  brand: { gap: space.xs, marginTop: space.xl, marginBottom: space.sm },
  wordmark: { letterSpacing: 2 },
  help: { textAlign: 'center' },
});
