import { useRouter } from 'expo-router';
import { ClipboardCheck } from 'lucide-react-native';
import { useState } from 'react';
import { Alert } from 'react-native';

import { ApiError, messageFor } from '@/api/errors';
import { AppText, Banner, Button, Card, EmptyState, Screen } from '@/components';
import { ChoiceChips } from '@/components/ChoiceChips';
import { SavedCopyNote } from '@/components/SavedCopyNote';
import { useCurrentShift } from '@/hooks/useOperations';
import { useChecklistTemplates } from '@/hooks/useQuality';
import { useWorkerProfile } from '@/hooks/useWorkerProfile';
import { startInspection } from '@/services/actions';
import { colors } from '@/theme';

export default function NewInspectionScreen() {
  const router = useRouter();
  const templates = useChecklistTemplates();
  const { profile } = useWorkerProfile();
  const { shift } = useCurrentShift();
  const sites = profile?.sites ?? [];
  const defaultSite = shift?.siteId ?? (sites.length === 1 ? sites[0]!.id : null);

  const [templateId, setTemplateId] = useState<string | null>(null);
  const [siteId, setSiteId] = useState<string | null>(defaultSite);
  const [zoneId, setZoneId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const list = (templates.data?.data ?? []).filter((t) => t.current);
  const zones = (profile?.zones ?? []).filter((z) => z.site_id === siteId);
  const template = list.find((t) => t.id === templateId);
  const site = sites.find((s) => s.id === siteId);

  const start = async () => {
    if (!template || !site) return;
    setSaving(true);
    try {
      const zone = zones.find((z) => z.id === zoneId);
      const id = await startInspection({
        template,
        site: { id: site.id, code: site.code, name: site.name },
        zone: zone ? { id: zone.id, code: zone.code, name: zone.name } : null,
        workOrderId: null,
      });
      router.replace({ pathname: '/inspection/[id]', params: { id } });
    } catch (e) {
      Alert.alert('Could not start', !(e instanceof ApiError) && e instanceof Error ? e.message : messageFor(e));
      setSaving(false);
    }
  };

  return (
    <Screen edges={['bottom']}>
      {templates.isLoading ? (
        <AppText muted>Loading checklists…</AppText>
      ) : !templates.data ? (
        <Banner tone="warning" icon="offline" title="Checklists not downloaded"
          message={`${messageFor(templates.error)} Connect once so the checklists can be saved on this device.`} />
      ) : list.length === 0 ? (
        <EmptyState icon={<ClipboardCheck color={colors.textMuted} size={28} />} title="No checklists available"
          message="Your organisation has not published any inspection checklists yet. An administrator needs to add them." />
      ) : (
        <>
          <SavedCopyNote fromCache={templates.data.fromCache} fetchedAt={templates.data.fetchedAt} />
          <Card title="Checklist">
            <ChoiceChips label="Choose a checklist" value={templateId} onChange={setTemplateId}
              options={list.map((t) => ({
                value: t.id, label: t.name,
                detail: `${t.current!.items.length} items · version ${t.current!.version}`,
              }))} />
          </Card>
          <Card title="Where">
            {sites.length === 0 ? (
              <AppText muted>You are not assigned to any site, so you cannot start an inspection.</AppText>
            ) : (
              <ChoiceChips label="Site" value={siteId} onChange={(v) => { setSiteId(v); setZoneId(null); }}
                options={sites.map((s) => ({ value: s.id, label: s.name, detail: s.code }))} />
            )}
            {zones.length ? (
              <ChoiceChips label="Zone (optional)" value={zoneId} onChange={setZoneId} allowClear
                options={zones.map((z) => ({ value: z.id, label: z.name, detail: z.is_restricted ? 'Restricted' : null }))} />
            ) : null}
          </Card>
          <Button label="Start inspection" onPress={() => void start()} disabled={!template || !site} loading={saving} />
          <AppText variant="caption" muted>
            The inspection is created on this device and can be filled in without a connection.
          </AppText>
        </>
      )}
    </Screen>
  );
}
