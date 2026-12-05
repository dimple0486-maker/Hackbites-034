import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert } from 'react-native';

import { apiRequest } from '@/api/client';
import { messageFor } from '@/api/errors';
import type { SessionOut } from '@/api/types';
import { fetchMySessions } from '@/api/worker';
import { AppText, Banner, Button, Card, EmptyState, InfoRow, Screen, StatusPill } from '@/components';
import { formatDateTime, formatRelative } from '@/utils/format';

export default function DevicesScreen() {
  const qc = useQueryClient();
  const sessions = useQuery({ queryKey: ['auth', 'sessions'], queryFn: fetchMySessions });
  const revoke = useMutation({
    mutationFn: (id: string) => apiRequest<void>(`/auth/sessions/${id}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['auth', 'sessions'] }),
    onError: (e) => Alert.alert('Could not sign out that device', messageFor(e)),
  });

  const confirmRevoke = (s: SessionOut) =>
    Alert.alert('Sign out this device?', s.device_name ?? 'Unknown device', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Sign out', style: 'destructive', onPress: () => revoke.mutate(s.id) },
    ]);

  return (
    <Screen edges={['bottom']} onRefresh={() => void sessions.refetch()} refreshing={sessions.isRefetching}>
      <AppText muted>
        Devices currently signed in to your account. If you do not recognise one, sign it out and change your
        password.
      </AppText>

      {sessions.isError ? (
        <Banner tone="warning" icon="offline" message={messageFor(sessions.error)} />
      ) : sessions.isLoading ? (
        <AppText muted>Loading…</AppText>
      ) : !sessions.data?.length ? (
        <EmptyState title="No active sessions" message="The server reports no signed-in devices." />
      ) : (
        sessions.data.map((s) => (
          <Card key={s.id} title={s.device_name ?? 'Unknown device'} right={s.is_current ? <StatusPill label="This device" tone="success" /> : null}>
            <InfoRow label="Platform" value={[s.platform, s.app_version && `app ${s.app_version}`].filter(Boolean).join(' · ') || null} />
            <InfoRow label="Signed in" value={formatDateTime(s.created_at)} />
            <InfoRow label="Last active" value={formatRelative(s.last_used_at)} last={s.is_current} />
            {!s.is_current ? (
              <Button
                label="Sign out this device"
                variant="secondary"
                onPress={() => confirmRevoke(s)}
                loading={revoke.isPending && revoke.variables === s.id}
              />
            ) : null}
          </Card>
        ))
      )}
    </Screen>
  );
}
