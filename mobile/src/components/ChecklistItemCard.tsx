import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import type { ChecklistItem, ResponseValue } from '@/api/types';
import { VALUE_VIEW, type Answer } from '@/domain/inspections';
import { colors, radius, space, toneColors } from '@/theme';
import { AppText } from './AppText';
import { Button } from './Button';
import { PhotoStrip } from './PhotoStrip';
import { TextField } from './TextField';

type Props = {
  index: number;
  item: ChecklistItem;
  answer: Answer;
  editable: boolean;
  problem?: string | null;
  onChange: (a: Answer) => void;
  onReportDefect?: () => void;
  linkedDefects: { number: string; title: string }[];
};

export function ChecklistItemCard({ index, item, answer, editable, problem, onChange, onReportDefect, linkedDefects }: Props) {
  const [note, setNote] = useState(answer.note ?? '');
  const [showNote, setShowNote] = useState(!!answer.note);
  const values: ResponseValue[] = ['COMPLIANT', 'NON_COMPLIANT', ...(item.allow_not_applicable === false ? [] : ['NOT_APPLICABLE' as const])];
  const noteNeeded = answer.value === 'NON_COMPLIANT' && item.note_required_if_non_compliant !== false;

  const commitNote = () => {
    const n = note.trim() || null;
    if (n !== (answer.note ?? null)) onChange({ ...answer, note: n });
  };

  return (
    <View style={[styles.card, problem ? { borderColor: colors.danger } : null]}>
      <AppText variant="bodyStrong">
        {index + 1}. {item.text}
      </AppText>
      {item.guidance ? <AppText muted>{item.guidance}</AppText> : null}

      {editable ? (
        <View style={styles.row} accessibilityRole="radiogroup" accessibilityLabel={item.text}>
          {values.map((v) => {
            const selected = answer.value === v;
            const c = toneColors[VALUE_VIEW[v].tone];
            return (
              <Pressable
                key={v}
                onPress={() => {
                  commitNote();
                  onChange({ ...answer, note: note.trim() || null, value: selected ? null : v });
                  if (v === 'NON_COMPLIANT') setShowNote(true);
                }}
                accessibilityRole="radio"
                accessibilityState={{ checked: selected }}
                accessibilityLabel={VALUE_VIEW[v].label}
                style={[styles.choice, selected && { backgroundColor: c.bg, borderColor: c.fg }]}
              >
                <AppText variant="label" color={selected ? c.fg : colors.textMuted} style={styles.center}>
                  {VALUE_VIEW[v].label}
                </AppText>
              </Pressable>
            );
          })}
        </View>
      ) : (
        <AppText color={answer.value ? toneColors[VALUE_VIEW[answer.value].tone].fg : colors.textFaint}>
          {answer.value ? VALUE_VIEW[answer.value].label : 'Not answered'}
        </AppText>
      )}

      {editable && (showNote || noteNeeded) ? (
        <TextField
          label={noteNeeded ? 'What did you find? (required)' : 'Note (optional)'}
          value={note}
          onChangeText={setNote}
          onBlur={commitNote}
          onEndEditing={commitNote}
          multiline
          maxLength={2000}
        />
      ) : !editable && answer.note ? (
        <AppText>{answer.note}</AppText>
      ) : editable ? (
        <Button label="Add a note" variant="ghost" onPress={() => setShowNote(true)} />
      ) : null}

      {editable || answer.file_ids.length ? (
        <PhotoStrip
          fileIds={answer.file_ids}
          onChange={editable ? (ids) => onChange({ ...answer, note: note.trim() || null, file_ids: ids }) : undefined}
          max={5}
        />
      ) : null}

      {linkedDefects.map((d) => (
        <AppText key={d.number} variant="caption" color={colors.warning}>
          Defect {d.number}: {d.title}
        </AppText>
      ))}
      {answer.value === 'NON_COMPLIANT' && onReportDefect ? (
        <Button label="Report a defect for this item" variant="secondary" onPress={onReportDefect} />
      ) : null}
      {problem ? (
        <AppText variant="caption" color={colors.danger}>
          {problem}
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: space.lg,
    gap: space.md,
  },
  row: { flexDirection: 'row', gap: space.sm },
  choice: {
    flex: 1,
    minHeight: 52,
    borderRadius: radius.md,
    borderWidth: 1.5,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.xs,
  },
  center: { textAlign: 'center' },
});
