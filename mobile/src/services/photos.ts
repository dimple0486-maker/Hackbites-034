/**
 * Evidence photos. Taken with the camera only (not picked from the gallery), so a photo attached
 * to a record was taken for it. Each photo is re-encoded on the device: this resizes it for upload
 * over weak connections and drops embedded metadata such as the phone's GPS position, which this
 * version does not collect. The photo is kept in the app's private storage and identified by a
 * SHA-256 checksum that the server verifies on arrival.
 */
import { randomUUID } from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';

import { ApiError } from '@/api/errors';
import { localFiles, outbox, type LocalFile } from '@/database/repositories';

const MAX_EDGE = 1600;
const JPEG_QUALITY = 0.7;

export type PhotoResult = { kind: 'taken'; file: LocalFile } | { kind: 'cancelled' } | { kind: 'denied' };

function evidenceDir(): Directory {
  const dir = new Directory(Paths.document, 'evidence');
  if (!dir.exists) dir.create({ intermediates: true });
  return dir;
}

export async function takePhoto(workerId: string): Promise<PhotoResult> {
  const perm = await ImagePicker.requestCameraPermissionsAsync();
  if (!perm.granted) return { kind: 'denied' };
  const res = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 1, exif: false, allowsEditing: false });
  if (res.canceled || !res.assets[0]) return { kind: 'cancelled' };
  const asset = res.assets[0];

  const ctx = ImageManipulator.manipulate(asset.uri);
  if (Math.max(asset.width, asset.height) > MAX_EDGE) {
    ctx.resize(asset.width >= asset.height ? { width: MAX_EDGE } : { height: MAX_EDGE });
  }
  const rendered = await ctx.renderAsync();
  const saved = await rendered.saveAsync({ compress: JPEG_QUALITY, format: SaveFormat.JPEG });

  const id = randomUUID();
  const dest = new File(evidenceDir(), `${id}.jpg`);
  new File(saved.uri).move(dest);
  // The camera's own copy is not needed any more.
  try {
    const original = new File(asset.uri);
    if (original.exists) original.delete();
  } catch {
    // Not ours to delete on some devices; harmless.
  }

  const file: LocalFile = {
    id,
    worker_id: workerId,
    path: dest.uri,
    mime_type: 'image/jpeg',
    size_bytes: dest.size ?? 0,
    sha256: (await dest.digest('SHA-256')).toLowerCase(),
    created_at: new Date().toISOString(),
  };
  await localFiles.add(file);
  return { kind: 'taken', file };
}

/** Remove a photo the worker discarded before it was attached to anything that was saved. */
export async function discardPhoto(id: string): Promise<void> {
  if (await outbox.get(id)) return; // already queued for upload: it is evidence now, keep it
  const f = await localFiles.get(id);
  if (f) {
    try {
      const file = new File(f.path);
      if (file.exists) file.delete();
    } catch {
      // Already gone.
    }
  }
  await localFiles.remove(id);
}

/** The multipart body for POST /files, or an error the sync engine records as FAILED. */
export async function uploadForm(fileId: string, deviceRecordedAt: string): Promise<FormData> {
  const f = await localFiles.get(fileId);
  if (!f || !new File(f.path).exists) {
    throw new ApiError({
      kind: 'http',
      status: 400,
      code: 'FILE_MISSING',
      message: 'This photo is no longer stored on this device, so it cannot be uploaded.',
    });
  }
  const form = new FormData();
  form.append('id', f.id);
  form.append('sha256', f.sha256);
  form.append('device_recorded_at', deviceRecordedAt);
  // React Native's FormData accepts a file reference object for uploads.
  form.append('file', { uri: f.path, name: `${f.id}.jpg`, type: f.mime_type } as unknown as Blob);
  return form;
}
