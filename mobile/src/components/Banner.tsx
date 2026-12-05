import { CircleAlert, Info, TriangleAlert, WifiOff } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { radius, space, toneColors, type Tone } from '@/theme';
import { AppText } from './AppText';

type Props = { tone?: Tone; title?: string; message: string; icon?: 'info' | 'warning' | 'error' | 'offline'; action?: ReactNode };

export function Banner({ tone = 'info', title, message, icon = 'info', action }: Props) {
  const c = toneColors[tone];
  const Icon = { info: Info, warning: TriangleAlert, error: CircleAlert, offline: WifiOff }[icon];
  return (
    <View
      style={[styles.box, { backgroundColor: c.bg, borderColor: c.fg }]}
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
    >
      <Icon color={c.fg} size={22} />
      <View style={styles.text}>
        {title ? (
          <AppText variant="bodyStrong" color={c.fg}>
            {title}
          </AppText>
        ) : null}
        <AppText>{message}</AppText>
        {action}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { flexDirection: 'row', gap: space.md, padding: space.lg, borderRadius: radius.md, borderWidth: 1 },
  text: { flex: 1, gap: space.xs },
});
