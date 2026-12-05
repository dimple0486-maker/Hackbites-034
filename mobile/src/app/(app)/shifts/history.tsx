import { History } from 'lucide-react-native';
import { useState } from 'react';

import { messageFor } from '@/api/errors';
import { AppText, Banner, Card, EmptyState, InfoRow, Screen, StatusPill } from '@/components';
import { SavedCopyNote } from '@/components/SavedCopyNote';
import { durationText, SHIFT_EVENT_LABELS, SHIFT_STATUS_VIEW } from '@/domain/shifts';
import { useShiftHistory } from '@/hooks/useOperations';
import { colors } from '@/theme';
import { formatDateTime } from '@/utils/format';

export default function ShiftHistoryScreen() {
  const query = useShiftHistory();
  const [refreshing, setRefreshing] = useState(false);

  const onRefresh = async () => {
    setRefreshing(true);
    await query.refetch();
    setRefreshing(false);
  };

  return (
    <Screen edges={['bottom']} onRefresh={onRefresh} refreshing={refreshing}>
      {query.isLoading ? (
        <AppText muted>Loading shift history…</AppText>
      ) : !query.data ? (
        <Banner
          tone="warning"
          icon="offline"
          title="Not downloaded yet"
          message={`${messageFor(query.error)} Your shift history has not been saved on this device before.`}
        />
      ) : (
        <>
          <SavedCopyNote fromCache={query.data.fromCache} fetchedAt={query.data.fetchedAt} />
          <AppText variant="caption" muted>
            Shifts confirmed by the server. Check-ins saved on this device but not yet uploaded are not listed here.
          </AppText>
          {query.data.data.length === 0 ? (
            <EmptyState
              icon={<History color={colors.textMuted} size={28} />}
              title="No shifts yet"
              message="Shifts you check in to will be listed here once the server has received them."
            />
          ) : (
            query.data.data.map((s) => {
              const v = SHIFT_STATUS_VIEW[s.status];
              return (
                <Card key={s.id} title={s.site.name} right={<StatusPill label={v.label} tone={v.tone} />}>
                  <InfoRow
                    label="Time"
                    value={`${formatDateTime(s.check_in_at)} → ${s.check_out_at ? formatDateTime(s.check_out_at) : 'still open'}`}
                    detail={durationText(s.check_in_at, s.check_out_at)}
                  />
                  {s.events.map((e, i) => (
                    <InfoRow
                      key={e.id}
                      label={SHIFT_EVENT_LABELS[e.event_type] ?? e.event_type}
                      value={formatDateTime(e.device_recorded_at)}
                      detail={e.note}
                      last={i === s.events.length - 1}
                    />
                  ))}
                </Card>
              );
            })
          )}
        </>
      )}
    </Screen>
  );
}
