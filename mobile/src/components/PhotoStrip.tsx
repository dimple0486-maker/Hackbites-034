import { useQuery } from '@tanstack/react-query';
import { Camera, ImageOff, X } from 'lucide-react-native';
import { useState } from 'react';
import { Alert, Image, Linking, Pressable, StyleSheet, View } from 'react-native';

import { localFiles, outbox } from '@/database/repositories';
import { discardPhoto, takePhoto } from '@/services/photos';
import { useSession } from '@/store/session';
import { colors, radius, space, touchTarget } from '@/theme';
import { AppText } from './AppText';

type Props = {
  fileIds: string[];
  onChange?: (ids: string[]) => void; // omit for read-only
  max?: number;
  label?: string;
};

const SIZE = 84;

/** Photos attached to a record. New photos come from the camera; they stay on the device until uploaded. */
export function PhotoStrip({ fileIds, onChange, max = 5, label = 'Photos' }: Props) {
  const userId = useSession((s) => s.userId);
  const [busy, setBusy] = useState(false);
  const files = useQuery({
    queryKey: ['local', 'files', fileIds.join(',')],
    queryFn: async () => {
      const local = await localFiles.many(fileIds);
      const queued = await Promise.all(fileIds.map((id) => outbox.get(id)));
      return { local: new Map(local.map((f) => [f.id, f])), queued: new Set(queued.filter(Boolean).map((r) => r!.id)) };
    },
  });

  const add = async () => {
    if (!userId || !onChange) return;
    setBusy(true);
    try {
      const r = await takePhoto(userId);
      if (r.kind === 'taken') onChange([...fileIds, r.file.id]);
      else if (r.kind === 'denied') {
        Alert.alert(
          'Camera permission needed',
          'NAVI-SYNC needs the camera to photograph evidence. You can allow it in the phone settings.',
          [{ text: 'Not now', style: 'cancel' }, { text: 'Open settings', onPress: () => void Linking.openSettings() }],
        );
      }
    } catch {
      Alert.alert('Photo not saved', 'The photo could not be saved on this device. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: string) => {
    if (!onChange) return;
    onChange(fileIds.filter((f) => f !== id));
    await discardPhoto(id);
  };

  return (
    <View style={styles.wrap}>
      <AppText variant="label" muted>
        {label} ({fileIds.length}
        {onChange ? ` of ${max}` : ''})
      </AppText>
      <View style={styles.row}>
        {fileIds.map((id) => {
          const f = files.data?.local.get(id);
          const locked = files.data?.queued.has(id) ?? true;
          return (
            <View key={id} style={styles.tile}>
              {f ? (
                <Image source={{ uri: f.path }} style={styles.img} accessibilityLabel="Attached photo" />
              ) : (
                <View style={[styles.img, styles.missing]} accessible accessibilityLabel="Photo stored on the server">
                  <ImageOff color={colors.textMuted} size={22} />
                  <AppText variant="caption" muted style={styles.center}>
                    On server
                  </AppText>
                </View>
              )}
              {onChange && !locked ? (
                <Pressable
                  onPress={() => void remove(id)}
                  accessibilityRole="button"
                  accessibilityLabel="Remove this photo"
                  hitSlop={10}
                  style={styles.remove}
                >
                  <X color="#FFFFFF" size={16} />
                </Pressable>
              ) : null}
            </View>
          );
        })}
        {onChange && fileIds.length < max ? (
          <Pressable
            onPress={() => void add()}
            disabled={busy}
            accessibilityRole="button"
            accessibilityLabel="Take a photo"
            style={({ pressed }) => [styles.tile, styles.add, pressed && { backgroundColor: colors.surfaceRaised }]}
          >
            <Camera color={colors.primary} size={26} />
            <AppText variant="caption" color={colors.primary}>
              {busy ? 'Saving…' : 'Take photo'}
            </AppText>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: space.sm },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  tile: { width: SIZE, height: SIZE, borderRadius: radius.md, overflow: 'hidden' },
  img: { width: SIZE, height: SIZE, backgroundColor: colors.surfaceRaised },
  missing: { alignItems: 'center', justifyContent: 'center', gap: 2 },
  center: { textAlign: 'center' },
  add: {
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    minHeight: touchTarget,
  },
  remove: {
    position: 'absolute',
    top: 4,
    right: 4,
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: 'rgba(0,0,0,0.7)',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
