import { Clock } from 'lucide-react-native';

import { colors } from '@/theme';
import { EmptyState } from './EmptyState';

/**
 * Shown where a module has not been built yet. It says so plainly instead of showing a mock-up
 * or sample data, and tells the worker what to rely on meanwhile.
 */
export function NotInThisVersion({ feature, meanwhile }: { feature: string; meanwhile: string }) {
  return (
    <EmptyState
      icon={<Clock color={colors.textMuted} size={28} />}
      title={`${feature} is not available in this version of the app`}
      message={meanwhile}
    />
  );
}
