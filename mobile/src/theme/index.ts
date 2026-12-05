/**
 * NAVI-SYNC design tokens. Dark navy foundation, restrained blue accent, high-contrast text.
 * Every text/background pair used in the app meets WCAG AA (4.5:1) for body text.
 */
export const colors = {
  bg: '#0E1428', // app background
  surface: '#1A2240', // cards
  surfaceRaised: '#232C4F', // inputs, pressed cards
  border: '#334070',
  borderStrong: '#4A5891',

  text: '#F2F4FC',
  textMuted: '#A9B2D6', // 7.4:1 on surface
  textFaint: '#8590BB', // labels only; 4.6:1 on surface

  primary: '#6B8CFF',
  primaryPressed: '#5577F0',
  onPrimary: '#0B1024',

  success: '#2FCB8E',
  successBg: '#11352B',
  warning: '#F5B841',
  warningBg: '#3A2E12',
  danger: '#FF6B6B',
  dangerBg: '#3D1A22',
  dangerSolid: '#D93A3A', // SOS / destructive buttons, white text 4.7:1
  info: '#6B8CFF',
  infoBg: '#1B2756',
} as const;

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;
export const radius = { sm: 8, md: 12, lg: 16, pill: 999 } as const;

/** Minimum touch target in dp: larger than the 48dp guideline because users may wear gloves. */
export const touchTarget = 52;

export const type = {
  title: { fontSize: 24, lineHeight: 30, fontWeight: '700' },
  heading: { fontSize: 18, lineHeight: 24, fontWeight: '700' },
  body: { fontSize: 16, lineHeight: 22, fontWeight: '400' },
  bodyStrong: { fontSize: 16, lineHeight: 22, fontWeight: '600' },
  label: { fontSize: 14, lineHeight: 18, fontWeight: '500' },
  caption: { fontSize: 13, lineHeight: 18, fontWeight: '400' },
} as const;

export type Tone = 'neutral' | 'success' | 'warning' | 'danger' | 'info';

export const toneColors: Record<Tone, { fg: string; bg: string }> = {
  neutral: { fg: colors.textMuted, bg: colors.surfaceRaised },
  success: { fg: colors.success, bg: colors.successBg },
  warning: { fg: colors.warning, bg: colors.warningBg },
  danger: { fg: colors.danger, bg: colors.dangerBg },
  info: { fg: colors.info, bg: colors.infoBg },
};
