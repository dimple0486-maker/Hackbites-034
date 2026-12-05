import { CloudOff, CloudUpload, TriangleAlert } from 'lucide-react-native';
import { StyleSheet, View } from 'react-native';

import type { OutboxRow } from '@/database/repositories';
import { radius, space, toneColors } from '@/theme';
import { AppText } from './AppText';

/**
 * How far a record saved on this device has got. Never claims delivery: only the server's
 * confirmation (which removes the chip) means the record has arrived.
 */
export function SyncChip({ rows }: { rows: OutboxRow[] }) {
  if (rows.length === 0) return null;
  const problem = rows.some((r) => r.sync_status === 'FAILED' || r.sync_status === 'CONFLICT_REQUIRES_REVIEW');
  const retry = rows.some((r) => r.sync_status === 'RETRY_REQUIRED');
  const { tone, Icon, text } = problem
    ? { tone: 'danger' as const, Icon: TriangleAlert, text: 'Not accepted by the server' }
    : retry
      ? { tone: 'warning' as const, Icon: CloudOff, text: 'Saved on this device · waiting for connection' }
      : { tone: 'warning' as const, Icon: CloudUpload, text: 'Saved on this device · not yet confirmed' };
  const c = toneColors[tone];
  return (
    <View style={[styles.chip, { backgroundColor: c.bg }]} accessible accessibilityLabel={text}>
      <Icon color={c.fg} size={16} />
      <AppText variant="caption" color={c.fg}>
        {text}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs + 2,
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
    borderRadius: radius.pill,
    alignSelf: 'flex-start',
  },
});
