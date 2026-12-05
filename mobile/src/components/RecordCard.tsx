import { ChevronRight } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import type { OutboxRow } from '@/database/repositories';
import { colors, radius, space, type Tone } from '@/theme';
import { AppText } from './AppText';
import { StatusPill } from './StatusPill';
import { SyncChip } from './SyncChip';

type Props = {
  eyebrow: string;
  title: string;
  lines: (string | null | undefined)[];
  status: { label: string; tone: Tone };
  extra?: ReactNode;
  rows?: OutboxRow[];
  onPress: () => void;
};

/** A tappable summary of an inspection or a defect report in a list. */
export function RecordCard({ eyebrow, title, lines, status, extra, rows = [], onPress }: Props) {
  const text = lines.filter(Boolean) as string[];
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${eyebrow}, ${title}. ${status.label}. ${text.join('. ')}`}
      style={({ pressed }) => [styles.card, pressed && { backgroundColor: colors.surfaceRaised }]}
    >
      <View style={styles.body}>
        <AppText variant="caption" muted>
          {eyebrow}
        </AppText>
        <AppText variant="bodyStrong" numberOfLines={2}>
          {title}
        </AppText>
        {text.map((l) => (
          <AppText key={l} muted numberOfLines={1}>
            {l}
          </AppText>
        ))}
        <View style={styles.pills}>
          <StatusPill label={status.label} tone={status.tone} />
          {extra}
        </View>
        <SyncChip rows={rows} />
      </View>
      <ChevronRight color={colors.textMuted} size={22} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: space.lg,
  },
  body: { flex: 1, gap: space.xs + 2 },
  pills: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm },
});
