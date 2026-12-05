import { Pressable, StyleSheet, View } from 'react-native';

import { colors, radius, space, toneColors, type Tone } from '@/theme';
import { AppText } from './AppText';

type Option<T extends string> = { value: T; label: string; detail?: string | null; tone?: Tone };

type Props<T extends string> = {
  label: string;
  options: Option<T>[];
  value: T | null;
  onChange: (v: T | null) => void;
  error?: string;
  allowClear?: boolean;
};

/** Large, glove-friendly single choice. Nothing is pre-selected unless the caller passes a value. */
export function ChoiceChips<T extends string>({ label, options, value, onChange, error, allowClear }: Props<T>) {
  return (
    <View style={styles.wrap} accessibilityRole="radiogroup" accessibilityLabel={label}>
      <AppText variant="label" muted>
        {label}
      </AppText>
      <View style={styles.row}>
        {options.map((o) => {
          const selected = o.value === value;
          const c = o.tone ? toneColors[o.tone] : null;
          return (
            <Pressable
              key={o.value}
              onPress={() => onChange(selected && allowClear ? null : o.value)}
              accessibilityRole="radio"
              accessibilityState={{ checked: selected }}
              accessibilityLabel={o.detail ? `${o.label}. ${o.detail}` : o.label}
              style={[
                styles.chip,
                selected && { backgroundColor: c?.bg ?? colors.infoBg, borderColor: c?.fg ?? colors.primary },
              ]}
            >
              <AppText variant="bodyStrong" color={selected ? (c?.fg ?? colors.text) : colors.textMuted}>
                {o.label}
              </AppText>
              {o.detail ? (
                <AppText variant="caption" muted>
                  {o.detail}
                </AppText>
              ) : null}
            </Pressable>
          );
        })}
      </View>
      {error ? (
        <AppText variant="caption" color={colors.danger}>
          {error}
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: space.sm },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  chip: {
    minHeight: 48,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    borderWidth: 1.5,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    justifyContent: 'center',
  },
});
