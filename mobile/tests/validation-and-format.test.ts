import { describeSignOutReason } from '@/store/session';
import { formatRelative, initials } from '@/utils/format';
import { changePasswordSchema, loginSchema } from '@/validation/auth';

describe('login form', () => {
  it('requires every field and trims codes', () => {
    expect(loginSchema.safeParse({ organisationCode: '', employeeId: '', password: '' }).success).toBe(false);
    const ok = loginSchema.parse({ organisationCode: ' acme ', employeeId: ' e-1 ', password: 'x' });
    expect(ok).toMatchObject({ organisationCode: 'acme', employeeId: 'e-1' });
  });
  it('rejects characters the server would reject', () => {
    expect(loginSchema.safeParse({ organisationCode: 'a b', employeeId: 'e', password: 'x' }).success).toBe(false);
  });
});

describe('change password form (mirrors the server policy)', () => {
  const schema = changePasswordSchema('W-100');
  const base = { currentPassword: 'old-password-1', newPassword: 'a-good-new-password', confirmPassword: 'a-good-new-password' };

  it('accepts a valid change', () => expect(schema.safeParse(base).success).toBe(true));
  it('enforces length', () =>
    expect(schema.safeParse({ ...base, newPassword: 'short', confirmPassword: 'short' }).success).toBe(false));
  it('rejects a password containing the employee ID, case-insensitively', () =>
    expect(schema.safeParse({ ...base, newPassword: 'my-w-100-secret', confirmPassword: 'my-w-100-secret' }).success).toBe(false));
  it('requires matching confirmation', () =>
    expect(schema.safeParse({ ...base, confirmPassword: 'different-password' }).success).toBe(false));
  it('requires a different password', () =>
    expect(schema.safeParse({ ...base, currentPassword: base.newPassword }).success).toBe(false));
});

describe('format helpers', () => {
  it('builds initials', () => {
    expect(initials('Asha Rao')).toBe('AR');
    expect(initials('Asha')).toBe('A');
    expect(initials('  ')).toBe('?');
  });
  it('says "never" when there is no timestamp', () => {
    expect(formatRelative(null)).toBe('never');
    expect(formatRelative(new Date().toISOString())).toBe('just now');
  });
});

describe('sign-out reasons', () => {
  it('shows nothing after a normal sign-out and a message otherwise', () => {
    expect(describeSignOutReason('SIGNED_OUT')).toBeNull();
    expect(describeSignOutReason(null)).toBeNull();
    expect(describeSignOutReason('SESSION_REVOKED')).toMatch(/signed out/);
    expect(describeSignOutReason('SOMETHING_NEW')).toBe('Please sign in again.');
  });
});
