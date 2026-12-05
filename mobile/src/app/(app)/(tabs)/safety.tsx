import { Banner, Screen } from '@/components';
import { AppHeader } from '@/components/AppHeader';
import { NotInThisVersion } from '@/components/NotInThisVersion';

export default function SafetyScreen() {
  return (
    <Screen>
      <AppHeader title="Safety" />
      {/* Stated first and plainly: nobody must believe this screen can call for help yet. */}
      <Banner
        tone="danger"
        icon="warning"
        title="SOS is not available in this version"
        message="This app cannot raise an emergency alert. In an emergency, use your site's established emergency procedures, alarms and communication equipment."
      />
      <NotInThisVersion
        feature="Safety instructions and alerts"
        meanwhile="Follow the safety instructions and briefings provided at your site."
      />
    </Screen>
  );
}
