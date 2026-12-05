import { Screen } from '@/components';
import { AppHeader } from '@/components/AppHeader';
import { NotInThisVersion } from '@/components/NotInThisVersion';

export default function TasksScreen() {
  return (
    <Screen>
      <AppHeader title="My Tasks" />
      <NotInThisVersion
        feature="Work orders"
        meanwhile="Work orders your supervisor assigns to you will be listed here, with their checklists and safety instructions, once this feature is released."
      />
    </Screen>
  );
}
