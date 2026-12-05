import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { colors, radius, space } from '@/theme';
import { AppText } from './AppText';

type Props = { icon?: ReactNode; title: string; message: string; action?: ReactNode };

/** The honest replacement for missing data. Never filled with sample content. */
export function EmptyState({ icon, title, message, action }: Props) {
  return (
    <View style={styles.box} accessible accessibilityLabel={`${title}. ${message}`}>
      {icon ? <View style={styles.icon}>{icon}</View> : null}
      <AppText variant="bodyStrong" style={styles.center}>
        {title}
      </AppText>
      <AppText muted style={styles.center}>
        {message}
      </AppText>
      {action ? <View style={styles.action}>{action}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    alignItems: 'center',
    gap: space.sm,
    padding: space.xl,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.border,
  },
  icon: { marginBottom: space.xs },
  center: { textAlign: 'center' },
  action: { alignSelf: 'stretch', marginTop: space.sm },
});
