import { Text, type TextProps } from 'react-native';

import { colors, type } from '@/theme';

type Variant = keyof typeof type;

export type AppTextProps = TextProps & {
  variant?: Variant;
  color?: string;
  muted?: boolean;
};

export function AppText({ variant = 'body', color, muted, style, ...rest }: AppTextProps) {
  return (
    <Text
      maxFontSizeMultiplier={1.6}
      style={[type[variant], { color: color ?? (muted ? colors.textMuted : colors.text) }, style]}
      {...rest}
    />
  );
}
