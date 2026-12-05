import { useLocalSearchParams, useRouter } from 'expo-router';
import { TriangleAlert } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { Alert, StyleSheet, Switch, View } from 'react-native';

import { ApiError, messageFor } from '@/api/errors';
import { AppText, Banner, Button, Card, EmptyState, Screen, TextField } from '@/components';
import { ChoiceChips } from '@/components/ChoiceChips';
import { PhotoStrip } from '@/components/PhotoStrip';
import { SavedCopyNote } from '@/components/SavedCopyNote';
import { defectProblems, DESCRIPTION_MAX, MAX_PHOTOS, TITLE_MAX } from '@/domain/defects';
import { isStale } from '@/domain/geo';
import { useCurrentShift } from '@/hooks/useOperations';
import { useDefectOptions } from '@/hooks/useQuality';
import { useWorkerProfile } from '@/hooks/useWorkerProfile';
import { reportDefect } from '@/services/actions';
import { discardPhoto } from '@/services/photos';
import { useCurrentFix } from '@/services/positioning';
import { colors, space } from '@/theme';
import { formatRelative } from '@/utils/format';

export default function NewDefectScreen() {
  const params = useLocalSearchParams<{ inspectionId?: string; itemKey?: string; siteId?: string; title?: string }>();
  const router = useRouter();
  const options = useDefectOptions();
  const { profile } = useWorkerProfile();
  const { shift } = useCurrentShift();
  const sites = profile?.sites ?? [];
  const fromInspection = !!params.inspectionId;

  const [siteId, setSiteId] = useState<string | null>(
    params.siteId ?? shift?.siteId ?? (sites.length === 1 ? sites[0]!.id : null),
  );
  const [zoneId, setZoneId] = useState<string | null>(null);
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [severityId, setSeverityId] = useState<string | null>(null);
  const [title, setTitle] = useState(params.title ?? '');
  const [description, setDescription] = useState('');
  const [photos, setPhotos] = useState<string[]>([]);
  const [showErrors, setShowErrors] = useState(false);
  const [saving, setSaving] = useState(false);
  const [attachPosition, setAttachPosition] = useState(false);
  const currentFix = useCurrentFix();
  // Only a real, recent GPS or checkpoint position may be attached; the experimental estimate never is.
  const fix = currentFix && currentFix.source !== 'PDR' && !isStale(currentFix) ? currentFix : null;

  // Photos taken for a report that is then abandoned are removed from the device.
  const state = useRef({ photos: [] as string[], saved: false });
  useEffect(() => {
    state.current.photos = photos;
  }, [photos]);
  useEffect(
    () => () => {
      if (!state.current.saved) for (const id of state.current.photos) void discardPhoto(id);
    },
    [],
  );

  const cats = options.data?.data.categories ?? [];
  const sevs = options.data?.data.severity_levels ?? [];
  const zones = (profile?.zones ?? []).filter((z) => z.site_id === siteId);
  const severity = sevs.find((s) => s.id === severityId);
  const problems = defectProblems({ siteId, categoryId, severityId, title, description });

  const save = async () => {
    if (Object.keys(problems).length) {
      setShowErrors(true);
      return;
    }
    setSaving(true);
    try {
      await reportDefect({
        site_id: siteId!,
        zone_id: zoneId,
        category_id: categoryId!,
        severity_id: severityId!,
        title: title.trim(),
        description: description.trim(),
        inspection_id: params.inspectionId ?? null,
        inspection_item_key: params.itemKey ?? null,
        work_order_id: null,
        file_ids: photos,
      }, attachPosition && fix ? {
        source: fix.source,
        latitude: fix.latitude,
        longitude: fix.longitude,
        accuracy_m: fix.accuracyM,
        recorded_at: fix.recordedAt,
      } : { source: 'NONE' });
      state.current.saved = true;
      Alert.alert('Report saved on this device', 'It will be sent to the server as soon as it can be reached. You can follow it under My reports.');
      router.back();
    } catch (e) {
      Alert.alert('Could not save', !(e instanceof ApiError) && e instanceof Error ? e.message : messageFor(e));
    } finally {
      setSaving(false);
    }
  };

  if (options.isLoading) {
    return (
      <Screen edges={['bottom']}>
        <AppText muted>Loading…</AppText>
      </Screen>
    );
  }
  if (!options.data) {
    return (
      <Screen edges={['bottom']}>
        <Banner tone="warning" icon="offline" title="Defect categories not downloaded"
          message={`${messageFor(options.error)} Connect once so your organisation's categories and severity levels can be saved on this device.`} />
      </Screen>
    );
  }
  if (cats.length === 0 || sevs.length === 0) {
    return (
      <Screen edges={['bottom']}>
        <EmptyState icon={<TriangleAlert color={colors.textMuted} size={28} />} title="Defect reporting is not set up"
          message="Your organisation has not configured defect categories and severity levels yet. Report the defect to your supervisor directly; an administrator needs to set these up." />
      </Screen>
    );
  }

  const err = (k: keyof typeof problems) => (showErrors ? problems[k] : undefined);

  return (
    <Screen edges={['bottom']}>
      <SavedCopyNote fromCache={options.data.fromCache} fetchedAt={options.data.fetchedAt} />
      <Banner tone="warning" icon="warning"
        message="This is a defect report, not an emergency alert. If anyone is in immediate danger, use your site's emergency procedure." />
      {fromInspection ? <Banner tone="info" message="This report will be linked to the inspection item you came from." /> : null}

      <Card title="Where">
        <ChoiceChips label="Site" value={siteId} error={err('siteId')}
          onChange={(v) => { if (!fromInspection) { setSiteId(v); setZoneId(null); } }}
          options={sites.filter((s) => !fromInspection || s.id === siteId).map((s) => ({ value: s.id, label: s.name, detail: s.code }))} />
        {zones.length ? (
          <ChoiceChips label="Zone (optional)" value={zoneId} onChange={setZoneId} allowClear
            options={zones.map((z) => ({ value: z.id, label: z.name }))} />
        ) : null}
        {fix ? (
          <View style={styles.switchRow}>
            <AppText style={styles.flex}>
              Attach my position ({fix.source === 'GPS' ? 'GPS' : `checkpoint ${fix.label ?? ''}`}, within about{' '}
              {Math.round(fix.accuracyM)} m, {formatRelative(fix.recordedAt)})
            </AppText>
            <Switch value={attachPosition} onValueChange={setAttachPosition} accessibilityLabel="Attach my position"
              trackColor={{ true: colors.primary, false: colors.border }} />
          </View>
        ) : (
          <AppText variant="caption" muted>
            No position is attached. To attach one, scan a checkpoint or use GPS on the Navigate tab first.
          </AppText>
        )}
      </Card>

      <Card title="What">
        <ChoiceChips label="Category" value={categoryId} onChange={setCategoryId} error={err('categoryId')}
          options={cats.map((c) => ({ value: c.id, label: c.name, detail: c.description }))} />
        <ChoiceChips label="Severity" value={severityId} onChange={setSeverityId} error={err('severityId')}
          options={sevs.map((s) => ({
            value: s.id, label: s.name, tone: s.requires_immediate_action ? 'danger' : 'neutral',
            detail: s.description,
          }))} />
        {severity?.requires_immediate_action ? (
          <AppText variant="caption" color={colors.danger}>
            Reports at this severity notify your supervisor and the safety officers when they reach the server.
          </AppText>
        ) : null}
        <TextField label="Title" value={title} onChangeText={setTitle} maxLength={TITLE_MAX} error={err('title')} />
        <TextField label="Description" value={description} onChangeText={setDescription} multiline
          maxLength={DESCRIPTION_MAX} error={err('description')} />
      </Card>

      <Card title="Evidence">
        <PhotoStrip fileIds={photos} onChange={setPhotos} max={MAX_PHOTOS} />
      </Card>

      <Button label="Save report" onPress={() => void save()} loading={saving} />
      <AppText variant="caption" muted>
        Saved on this device first, then sent to the server (photos first) when it can be reached.
      </AppText>
    </Screen>
  );
}

const styles = StyleSheet.create({
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  flex: { flex: 1 },
});
