import { Pressable, StyleSheet, View } from 'react-native';

import { colors, radius, space, touchTarget } from '@/theme';
import { AppText } from './AppText';

type Props<T extends string> = { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void };

export function Segmented<T extends string>({ value, options, onChange }: Props<T>) {
  return (
    <View style={styles.row} accessibilityRole="tablist">
      {options.map((o) => {
        const selected = o.value === value;
        return (
          <Pressable
            key={o.value}
            onPress={() => onChange(o.value)}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            accessibilityLabel={o.label}
            style={[styles.item, selected && styles.selected]}
          >
            <AppText variant="label" color={selected ? colors.onPrimary : colors.textMuted} numberOfLines={1}>
              {o.label}
            </AppText>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    backgroundColor: colors.surface,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    padding: space.xs,
    gap: space.xs,
  },
  item: {
    flex: 1,
    minHeight: touchTarget - 8,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.sm,
  },
  selected: { backgroundColor: colors.primary },
});
