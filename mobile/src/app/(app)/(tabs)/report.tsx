import { useRouter } from 'expo-router';
import { ClipboardCheck, FileWarning } from 'lucide-react-native';
import { useState } from 'react';

import { messageFor } from '@/api/errors';
import { AppText, Banner, Button, Card, EmptyState, Screen } from '@/components';
import { AppHeader } from '@/components/AppHeader';
import { RecordCard } from '@/components/RecordCard';
import { SavedCopyNote } from '@/components/SavedCopyNote';
import { DEFECT_STATUS_VIEW } from '@/domain/defects';
import { useUnsynced } from '@/hooks/useOperations';
import { localDefectReports, useDefectOptions, useMyDefects } from '@/hooks/useQuality';
import { useWorkerProfile } from '@/hooks/useWorkerProfile';
import { colors } from '@/theme';
import { formatDateTime } from '@/utils/format';

export default function ReportScreen() {
  const router = useRouter();
  const mine = useMyDefects();
  const unsynced = useUnsynced();
  const options = useDefectOptions();
  const { profile } = useWorkerProfile();
  const [refreshing, setRefreshing] = useState(false);

  const onRefresh = async () => {
    setRefreshing(true);
    await Promise.allSettled([mine.refetch(), unsynced.refetch(), options.refetch()]);
    setRefreshing(false);
  };

  const local = localDefectReports(unsynced.data ?? []);
  const localIds = new Set(local.map((l) => l.row.id));
  const server = (mine.data?.data ?? []).filter((d) => !localIds.has(d.id));
  const catName = (id: string) => options.data?.data.categories.find((c) => c.id === id)?.name;
  const siteName = (id: string) => profile?.sites.find((s) => s.id === id)?.name;

  return (
    <Screen onRefresh={onRefresh} refreshing={refreshing}>
      <AppHeader title="Report" />
      <Banner tone="warning" icon="warning"
        message="For immediate danger, use your site's emergency procedure. Defect reports are not emergency alerts." />

      <Card title="New">
        <Button label="Report a defect" icon={<FileWarning color={colors.onPrimary} size={20} />}
          onPress={() => router.push('/defect/new')} />
        <Button label="Start an inspection" variant="secondary" icon={<ClipboardCheck color={colors.text} size={20} />}
          onPress={() => router.push('/inspection/new')} />
      </Card>

      <AppText variant="heading" accessibilityRole="header">My defect reports</AppText>
      {mine.data ? <SavedCopyNote fromCache={mine.data.fromCache} fetchedAt={mine.data.fetchedAt} /> : null}
      {mine.isError && local.length === 0 ? (
        <Banner tone="warning" icon="offline" title="Not downloaded yet"
          message={`${messageFor(mine.error)} Your reports have not been saved on this device before.`} />
      ) : null}

      {local.map(({ row, payload }) => (
        <RecordCard
          key={row.id}
          eyebrow="Not yet numbered"
          title={payload.title}
          lines={[siteName(payload.site_id), catName(payload.category_id), `Recorded ${formatDateTime(payload.device_recorded_at)}`]}
          status={{ label: 'Saved on this device', tone: 'warning' }}
          rows={[row]}
          onPress={() => router.push({ pathname: '/defect/[id]', params: { id: row.id } })}
        />
      ))}
      {server.map((d) => (
        <RecordCard
          key={d.id}
          eyebrow={d.number}
          title={d.title}
          lines={[d.site.name, `${d.category.name} · ${d.severity.name}`, `Reported ${formatDateTime(d.reported_at)}`]}
          status={DEFECT_STATUS_VIEW[d.status]}
          onPress={() => router.push({ pathname: '/defect/[id]', params: { id: d.id } })}
        />
      ))}
      {mine.data && server.length === 0 && local.length === 0 ? (
        <EmptyState icon={<FileWarning color={colors.textMuted} size={28} />} title="No reports yet"
          message="Defects you report are listed here with what happens to them." />
      ) : null}
    </Screen>
  );
}
