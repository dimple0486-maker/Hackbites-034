import { Card, InfoRow, Screen, StatusPill } from '@/components';
import { AppHeader } from '@/components/AppHeader';
import { NotInThisVersion } from '@/components/NotInThisVersion';

export default function NavigateScreen() {
  return (
    <Screen>
      <AppHeader title="Navigate" />
      <Card title="Your position">
        <InfoRow
          label="Position"
          value="Unavailable"
          detail="This version of the app does not use location. No position is shown or recorded."
          right={<StatusPill label="Unavailable" tone="neutral" />}
          last
        />
      </Card>
      <NotInThisVersion
        feature="Site maps and navigation"
        meanwhile="Follow your site's signage and approved routes. Authorised site maps will appear here once this feature is released."
      />
    </Screen>
  );
}
