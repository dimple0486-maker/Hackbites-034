import { formatRelative } from '@/utils/format';
import { AppText } from './AppText';
import { Banner } from './Banner';

/** Says plainly when the data on screen is the copy saved on the device, and how old it is. */
export function SavedCopyNote({ fromCache, fetchedAt }: { fromCache?: boolean; fetchedAt?: string | null }) {
  if (fromCache) {
    return (
      <Banner
        tone="warning"
        icon="offline"
        message={`The server cannot be reached. Showing the copy saved on this device, received ${formatRelative(fetchedAt)}. It may be out of date.`}
      />
    );
  }
  if (!fetchedAt) return null;
  return (
    <AppText variant="caption" muted>
      Updated from the server {formatRelative(fetchedAt)}.
    </AppText>
  );
}
