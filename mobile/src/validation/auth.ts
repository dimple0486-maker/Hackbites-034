import { z } from 'zod';

export const loginSchema = z.object({
  organisationCode: z
    .string()
    .trim()
    .min(1, 'Enter your organisation code.')
    .max(32, 'Organisation codes are at most 32 characters.')
    .regex(/^[A-Za-z0-9_-]+$/, 'Use letters, numbers, - or _ only.'),
  employeeId: z
    .string()
    .trim()
    .min(1, 'Enter your employee ID.')
    .max(64, 'Employee IDs are at most 64 characters.')
    .regex(/^[A-Za-z0-9._/-]+$/, 'Use letters, numbers, . _ / or - only.'),
  password: z.string().min(1, 'Enter your password.'),
});
export type LoginForm = z.infer<typeof loginSchema>;

/** Mirrors the server policy so problems show before submitting. The server still decides. */
export const PASSWORD_MIN = 10;

export function changePasswordSchema(employeeId: string) {
  return z
    .object({
      currentPassword: z.string().min(1, 'Enter your current password.'),
      newPassword: z
        .string()
        .min(PASSWORD_MIN, `Use at least ${PASSWORD_MIN} characters.`)
        .max(128, 'Use at most 128 characters.')
        .refine((p) => !employeeId || !p.toLowerCase().includes(employeeId.toLowerCase()), {
          message: 'The password must not contain your employee ID.',
        }),
      confirmPassword: z.string(),
    })
    .refine((v) => v.newPassword === v.confirmPassword, {
      message: 'The passwords do not match.',
      path: ['confirmPassword'],
    })
    .refine((v) => v.newPassword !== v.currentPassword, {
      message: 'Choose a password different from the current one.',
      path: ['newPassword'],
    });
}
export type ChangePasswordForm = z.infer<ReturnType<typeof changePasswordSchema>>;
