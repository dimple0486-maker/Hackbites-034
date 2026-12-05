import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { colors, space } from '@/theme';
import { AppText } from './AppText';

type Props = { label: string; value?: string | null; right?: ReactNode; detail?: string | null; last?: boolean };

/** A labelled value. Missing values say so instead of being left blank. */
export function InfoRow({ label, value, right, detail, last }: Props) {
  return (
    <View style={[styles.row, !last && styles.divider]} accessible accessibilityLabel={`${label}: ${value ?? 'not set'}`}>
      <View style={styles.text}>
        <AppText variant="label" muted>
          {label}
        </AppText>
        {value !== undefined ? (
          <AppText variant="bodyStrong" color={value ? colors.text : colors.textFaint}>
            {value || 'Not set'}
          </AppText>
        ) : null}
        {detail ? (
          <AppText variant="caption" muted>
            {detail}
          </AppText>
        ) : null}
      </View>
      {right}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.sm },
  divider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  text: { flex: 1, gap: 2 },
});
