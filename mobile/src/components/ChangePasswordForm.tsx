import { zodResolver } from '@hookform/resolvers/zod';
import { forwardRef, useMemo, useRef, useState, type ComponentProps } from 'react';
import { Controller, useForm, type Control } from 'react-hook-form';
import { View, type TextInputInstance } from 'react-native';

import { ApiError, messageFor } from '@/api/errors';
import { changePassword, endSession } from '@/services/auth/session';
import { space } from '@/theme';
import { changePasswordSchema, PASSWORD_MIN, type ChangePasswordForm as Values } from '@/validation/auth';
import { Banner } from './Banner';
import { Button } from './Button';
import { TextField } from './TextField';

type Props = {
  employeeId: string;
  currentLabel: string;
  submitLabel: string;
  onDone?: () => void;
};

export function ChangePasswordForm({ employeeId, currentLabel, submitLabel, onDone }: Props) {
  const schema = useMemo(() => changePasswordSchema(employeeId), [employeeId]);
  const [formError, setFormError] = useState<string | null>(null);
  const newRef = useRef<TextInputInstance>(null);
  const confirmRef = useRef<TextInputInstance>(null);
  const { control, handleSubmit, setError, formState } = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { currentPassword: '', newPassword: '', confirmPassword: '' },
  });

  const onSubmit = handleSubmit(async (v) => {
    setFormError(null);
    try {
      await changePassword(v.currentPassword, v.newPassword);
      onDone?.();
    } catch (e) {
      if (e instanceof ApiError && e.kind === 'http' && e.status === 401) {
        await endSession(e.code);
        return;
      }
      if (e instanceof ApiError && e.code === 'VALIDATION_ERROR') {
        if (e.fields.current_password?.[0]) setError('currentPassword', { message: e.fields.current_password[0] });
        if (e.fields.new_password?.length) setError('newPassword', { message: e.fields.new_password.join(' ') });
        return;
      }
      setFormError(messageFor(e));
    }
  });

  return (
    <View style={{ gap: space.lg }}>
      {formError ? <Banner tone="danger" icon="error" message={formError} /> : null}
      <PasswordField
        control={control}
        name="currentPassword"
        label={currentLabel}
        autoComplete="current-password"
        returnKeyType="next"
        onSubmitEditing={() => newRef.current?.focus()}
      />
      <PasswordField
        control={control}
        name="newPassword"
        label="New password"
        ref={newRef}
        autoComplete="new-password"
        textContentType="newPassword"
        hint={`At least ${PASSWORD_MIN} characters, not containing your employee ID.`}
        returnKeyType="next"
        onSubmitEditing={() => confirmRef.current?.focus()}
      />
      <PasswordField
        control={control}
        name="confirmPassword"
        label="Confirm new password"
        ref={confirmRef}
        autoComplete="new-password"
        returnKeyType="go"
        onSubmitEditing={() => void onSubmit()}
      />
      <Button label={submitLabel} onPress={() => void onSubmit()} loading={formState.isSubmitting} />
    </View>
  );
}

type PasswordFieldProps = Omit<ComponentProps<typeof TextField>, 'value' | 'onChangeText' | 'onBlur' | 'error'> & {
  control: Control<Values>;
  name: keyof Values;
};

const PasswordField = forwardRef<TextInputInstance, PasswordFieldProps>(function PasswordField(
  { control, name, ...rest },
  ref,
) {
  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => (
        <TextField
          ref={ref}
          secure
          value={field.value}
          onChangeText={field.onChange}
          onBlur={field.onBlur}
          error={fieldState.error?.message}
          autoCapitalize="none"
          autoCorrect={false}
          {...rest}
        />
      )}
    />
  );
});
