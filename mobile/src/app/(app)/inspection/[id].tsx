import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';

import { ApiError, messageFor } from '@/api/errors';
import { AppText, Banner, Button, Card, InfoRow, Screen, StatusPill, TextField } from '@/components';
import { ChecklistItemCard } from '@/components/ChecklistItemCard';
import { SavedCopyNote } from '@/components/SavedCopyNote';
import { SyncChip } from '@/components/SyncChip';
import {
  answeredCount,
  EMPTY_ANSWER,
  INSPECTION_ACTION_PAST,
  INSPECTION_STATUS_VIEW,
  isEditable,
  problemsBeforeSubmit,
  type Answer,
  type Answers,
} from '@/domain/inspections';
import { useInspection, type InspectionView } from '@/hooks/useQuality';
import { keepInspectionDraft, recordInspectionAnswers } from '@/services/actions';
import { colors, space } from '@/theme';
import { formatDateTime, formatRelative } from '@/utils/format';

export default function InspectionScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { view, error, isLoading, refetch } = useInspection(id);
  const [draft, setDraft] = useState<Answers | null>(null);
  const [showProblems, setShowProblems] = useState(false);
  const [submitNote, setSubmitNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  // The draft on screen starts from the one stored on the device (if the app was closed mid-way).
  const loadedDraft = useRef(false);
  useEffect(() => {
    if (view && !loadedDraft.current) {
      loadedDraft.current = true;
      const stored: Answers = {};
      for (const [k, a] of Object.entries(view.answers)) {
        if (JSON.stringify(a) !== JSON.stringify(view.savedAnswers[k])) stored[k] = a;
      }
      setDraft(view.hasDraft ? stored : {});
    }
  }, [view]);

  // Leaving the screen puts unsaved answers into the outbox, so they are never left behind.
  const latest = useRef<{ view: InspectionView | null; draft: Answers | null }>({ view: null, draft: null });
  useEffect(() => {
    latest.current = { view, draft };
  }, [view, draft]);
  useEffect(
    () => () => {
      const { view: v, draft: d } = latest.current;
      if (v && d && Object.keys(d).length > 0 && isEditable(v.status) && v.items) {
        void recordInspectionAnswers({
          inspectionId: v.id, siteId: v.siteId, baseVersion: v.serverVersion, answers: d, submit: false,
        }).catch(() => undefined); // the draft stays on the device if this fails
      }
    },
    [],
  );

  if (isLoading || (view && draft === null)) {
    return (
      <Screen edges={['bottom']}>
        <AppText muted>Loading inspection…</AppText>
      </Screen>
    );
  }
  if (!view) {
    const notFound = error instanceof ApiError && error.status === 404;
    return (
      <Screen edges={['bottom']}>
        <Banner
          tone={notFound ? 'danger' : 'warning'}
          icon={notFound ? 'error' : 'offline'}
          title={notFound ? 'Inspection not available' : 'Not downloaded yet'}
          message={notFound ? 'This inspection does not exist or is not assigned to you.'
            : `${messageFor(error)} This inspection has not been saved on this device before.`}
        />
        <Button label="Back" variant="secondary" onPress={() => router.back()} />
      </Screen>
    );
  }

  const d = draft ?? {};
  const answers: Answers = { ...view.savedAnswers, ...d };
  const items = view.items;
  const editable = isEditable(view.status) && !!items;
  const problems = items ? problemsBeforeSubmit(items, answers) : [];
  const problemByKey = new Map(problems.map((p) => [p.key, p.message]));
  const s = INSPECTION_STATUS_VIEW[view.status];
  const unsavedCount = Object.keys(d).length;

  const change = (key: string, a: Answer) => {
    const next = { ...d, [key]: a };
    setDraft(next);
    void keepInspectionDraft(view.id, next);
  };

  const record = async (submit: boolean) => {
    setSaving(true);
    try {
      await recordInspectionAnswers({
        inspectionId: view.id, siteId: view.siteId, baseVersion: view.serverVersion,
        // A submission carries every answer; a save carries only what changed.
        answers: submit ? answers : d, submit, note: submitNote,
      });
      latest.current.draft = {}; // already in the outbox: nothing for the leave-screen save to do
      setDraft({});
      if (submit) router.back();
    } catch (e) {
      Alert.alert('Could not save', !(e instanceof ApiError) && e instanceof Error ? e.message : messageFor(e));
    } finally {
      setSaving(false);
    }
  };

  const submit = () => {
    if (problems.length) {
      setShowProblems(true);
      Alert.alert('Not ready to submit', `${problems.length} item(s) still need attention. They are marked below.`);
      return;
    }
    Alert.alert('Submit inspection?', 'Your supervisor will review it. You cannot change it while it is being reviewed.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Submit', onPress: () => void record(true) },
    ]);
  };

  const onRefresh = async () => {
    setRefreshing(true);
    await refetch();
    setRefreshing(false);
  };

  const defectsFor = (key: string) =>
    (view.detail?.defects ?? []).filter((x) => x.inspection_item_key === key).map((x) => ({ number: x.number, title: x.title }));

  return (
    <Screen edges={['bottom']} onRefresh={onRefresh} refreshing={refreshing}>
      <Stack.Screen options={{ title: view.number ?? 'New inspection' }} />

      <View style={styles.gap}>
        <StatusPill label={s.label} tone={s.tone} />
        <AppText variant="title">{view.templateName}</AppText>
        <SyncChip rows={[...view.inFlight, ...view.problems]} />
      </View>

      {view.source === 'device' ? (
        <Banner tone="info" message="Started on this device. It gets its number when the server receives it." />
      ) : view.source === 'summary' ? (
        <Banner tone="warning" icon="offline"
          message="Only the summary of this inspection is on this device. Its checklist downloads when the server can be reached." />
      ) : (
        <SavedCopyNote fromCache={view.source === 'saved-copy'} fetchedAt={view.fetchedAt} />
      )}

      {view.problems.map((r) => (
        <Banner key={r.id} tone="danger" icon="error"
          title={r.sync_status === 'CONFLICT_REQUIRES_REVIEW' ? 'Changed on the server meanwhile' : 'Not accepted by the server'}
          message={`Recorded ${formatDateTime(r.device_recorded_at)}: ${r.error_details ?? 'No reason given.'}`} />
      ))}
      {view.status === 'RETURNED' && view.reviewNote ? (
        <Banner tone="danger" icon="warning" title={`Returned by ${view.reviewNote.by}`} message={view.reviewNote.note} />
      ) : null}

      <Card title="Details">
        <InfoRow label="Site" value={view.siteName} />
        <InfoRow label="Zone" value={view.zoneName} />
        <InfoRow label="Due" value={view.dueAt ? formatDateTime(view.dueAt) : 'No due date'} />
        <InfoRow label="Checklist version" value={view.templateVersion ? `Version ${view.templateVersion}` : null} last />
        {view.instructions ? <AppText>{view.instructions}</AppText> : null}
      </Card>

      {items ? (
        <>
          <AppText variant="heading" accessibilityRole="header">
            Checklist · {answeredCount(items, answers)} of {items.length} answered
          </AppText>
          {unsavedCount > 0 ? (
            <AppText variant="caption" color={colors.warning}>
              {unsavedCount} answer(s) kept on this device{view.draftUpdatedAt ? ` since ${formatRelative(view.draftUpdatedAt)}` : ''}, not yet saved.
              They are saved when you tap Save progress or leave this screen.
            </AppText>
          ) : null}
          {items.map((item, i) => (
            <ChecklistItemCard
              key={item.key}
              index={i}
              item={item}
              answer={answers[item.key] ?? EMPTY_ANSWER}
              editable={editable}
              problem={showProblems ? problemByKey.get(item.key) : null}
              onChange={(a) => change(item.key, a)}
              linkedDefects={defectsFor(item.key)}
              onReportDefect={editable ? () => router.push({
                pathname: '/defect/new',
                params: { inspectionId: view.id, itemKey: item.key, siteId: view.siteId, title: item.text },
              }) : undefined}
            />
          ))}
        </>
      ) : null}

      {editable ? (
        <Card title="Finish">
          <TextField label="Note for your supervisor (optional)" value={submitNote} onChangeText={setSubmitNote}
            multiline maxLength={2000} />
          <Button label="Save progress" variant="secondary" onPress={() => void record(false)}
            disabled={unsavedCount === 0} loading={saving} />
          <Button label="Submit inspection" onPress={submit} loading={saving} />
          <AppText variant="caption" muted>
            Saved on this device first, then sent to the server when it can be reached.
          </AppText>
        </Card>
      ) : view.status === 'SUBMITTED' ? (
        <AppText muted>Submitted. Waiting for your supervisor to review it.</AppText>
      ) : null}

      <Card title="History">
        {view.inFlight.map((r) => (
          <AppText key={r.id} variant="caption" color={colors.warning}>
            {r.event_type === 'INSPECTION_COMPLETED' ? 'Submitted' : r.event_type === 'INSPECTION_STARTED' ? 'Started' : 'Progress saved'}{' '}
            {formatDateTime(r.device_recorded_at)} · on this device, not yet confirmed
          </AppText>
        ))}
        {view.detail ? (
          [...view.detail.events].reverse().map((e) => (
            <View key={e.id} style={styles.event}>
              <AppText variant="bodyStrong">{INSPECTION_ACTION_PAST[e.action] ?? e.action}</AppText>
              <AppText variant="caption" muted>
                {formatDateTime(e.device_recorded_at ?? e.server_received_at)} · {e.actor.full_name}
              </AppText>
              {e.note ? <AppText>{e.note}</AppText> : null}
            </View>
          ))
        ) : (
          <AppText muted>History is not available on this device yet.</AppText>
        )}
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  gap: { gap: space.sm },
  event: { gap: 2 },
});
