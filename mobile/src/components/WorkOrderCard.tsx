import { ChevronRight } from 'lucide-react-native';
import { Pressable, StyleSheet, View } from 'react-native';

import type { WorkOrderOut } from '@/api/types';
import type { OutboxRow } from '@/database/repositories';
import { effectiveStatus, isOverdue, PRIORITY_VIEW, STATUS_VIEW } from '@/domain/workOrders';
import { queuedActionsFor } from '@/hooks/useOperations';
import { colors, radius, space } from '@/theme';
import { formatDateTime } from '@/utils/format';
import { AppText } from './AppText';
import { StatusPill } from './StatusPill';
import { SyncChip } from './SyncChip';

type Props = { wo: WorkOrderOut; unsynced: OutboxRow[]; onPress: () => void };

export function WorkOrderCard({ wo, unsynced, onPress }: Props) {
  const mine = unsynced.filter((r) => r.entity_id === wo.id);
  const status = effectiveStatus(wo.status, queuedActionsFor(unsynced, wo.id));
  const s = STATUS_VIEW[status];
  const p = PRIORITY_VIEW[wo.priority];
  const overdue = isOverdue(wo.due_at, status);
  const place = [wo.site.name, wo.zone?.name].filter(Boolean).join(' · ');

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${wo.number}, ${wo.title}. ${p.label} priority. ${s.label}.${overdue ? ' Overdue.' : ''}`}
      style={({ pressed }) => [styles.card, pressed && { backgroundColor: colors.surfaceRaised }]}
    >
      <View style={styles.body}>
        <View style={styles.top}>
          <AppText variant="caption" muted>
            {wo.number}
          </AppText>
          <StatusPill label={p.label} tone={p.tone} />
        </View>
        <AppText variant="bodyStrong" numberOfLines={2}>
          {wo.title}
        </AppText>
        <AppText muted numberOfLines={1}>
          {place}
        </AppText>
        <View style={styles.pills}>
          <StatusPill label={s.label} tone={s.tone} />
          {wo.due_at ? (
            <AppText variant="caption" color={overdue ? colors.danger : colors.textMuted}>
              {overdue ? 'Overdue · ' : 'Due '}
              {formatDateTime(wo.due_at)}
            </AppText>
          ) : null}
        </View>
        <SyncChip rows={mine} />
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
  body: { flex: 1, gap: space.sm },
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  pills: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm },
});
