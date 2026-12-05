import { Screen } from '@/components';
import { AppHeader } from '@/components/AppHeader';
import { NotInThisVersion } from '@/components/NotInThisVersion';

export default function ReportScreen() {
  return (
    <Screen>
      <AppHeader title="Report" />
      <NotInThisVersion
        feature="Defect and hazard reporting"
        meanwhile="Report defects and hazards through your site's existing reporting procedure."
      />
    </Screen>
  );
}
