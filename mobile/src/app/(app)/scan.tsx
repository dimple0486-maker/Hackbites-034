import { CameraView, useCameraPermissions } from 'expo-camera';
import { useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText, Banner, Button, Card, InfoRow, Screen } from '@/components';
import { useSiteMaps } from '@/hooks/useSiteMap';
import { useWorkerProfile } from '@/hooks/useWorkerProfile';
import { checkScannedCode, recordCheckpointScan, type ScanCheck } from '@/services/positioning';
import { colors, radius, space } from '@/theme';

type Outcome =
  | { kind: 'recorded'; check: Extract<ScanCheck, { ok: true }>; zoneName: string | null; forbidden: boolean }
  | { kind: 'refused'; title: string; message: string };

export default function ScanCheckpointScreen() {
  const router = useRouter();
  const [permission, requestPermission] = useCameraPermissions();
  const { profile } = useWorkerProfile();
  const { bundles, loading, missing } = useSiteMaps((profile?.sites ?? []).map((s) => s.id));
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const busy = useRef(false);

  const onCode = async (data: string) => {
    if (busy.current || outcome) return;
    busy.current = true;
    try {
      const check = await checkScannedCode(data, bundles);
      if (!check.ok) {
        setOutcome({ kind: 'refused', title: check.title, message: check.message });
        return;
      }
      await recordCheckpointScan(check);
      const zone = bundles
        .find((b) => b.site.id === check.siteId)
        ?.zones.find((z) => z.id === check.checkpoint.zone_id);
      setOutcome({
        kind: 'recorded',
        check,
        zoneName: zone?.name ?? null,
        forbidden: !!zone && zone.is_restricted && !zone.authorised,
      });
    } catch (e) {
      setOutcome({ kind: 'refused', title: 'Scan not saved', message: e instanceof Error ? e.message : 'Unexpected problem.' });
    } finally {
      busy.current = false;
    }
  };

  if (!permission) {
    return (
      <Screen edges={['bottom']}>
        <AppText muted>Checking camera permission…</AppText>
      </Screen>
    );
  }

  if (outcome?.kind === 'recorded') {
    const { check } = outcome;
    return (
      <Screen edges={['bottom']}>
        {outcome.forbidden ? (
          <Banner
            tone="danger"
            icon="warning"
            title={`Restricted zone: ${outcome.zoneName}`}
            message="You are not authorised to enter this zone. Leave by the way you came and contact your supervisor. Your supervisor and the safety officers are informed when this scan reaches the server."
          />
        ) : null}
        <Card title="Checkpoint scanned">
          <InfoRow label="Checkpoint" value={`${check.checkpoint.code} · ${check.checkpoint.name}`} />
          <InfoRow label="Site" value={check.siteName} />
          <InfoRow label="Zone" value={outcome.zoneName ?? 'Not in a zone'} last />
          <AppText variant="caption" muted>
            Saved on this phone and used as your position. It is sent to the server when it can be reached.
          </AppText>
        </Card>
        <Button label="Done" onPress={() => router.back()} />
        <Button label="Scan another" variant="secondary" onPress={() => setOutcome(null)} />
      </Screen>
    );
  }

  return (
    <Screen edges={['bottom']}>
      {missing > 0 ? (
        <Banner
          tone="warning"
          icon="offline"
          message={`The checkpoint list for ${missing} of your sites has not been downloaded yet, so their codes cannot be recognised. Connect once to download it.`}
        />
      ) : null}

      {outcome?.kind === 'refused' ? (
        <>
          <Banner tone="danger" icon="error" title={outcome.title} message={outcome.message} />
          <Button label="Scan again" onPress={() => setOutcome(null)} />
        </>
      ) : !permission.granted ? (
        <Card title="Camera needed">
          <AppText>The camera reads the checkpoint&apos;s QR code. No photo is taken or kept.</AppText>
          {permission.canAskAgain ? (
            <Button label="Allow camera" onPress={() => void requestPermission()} />
          ) : (
            <AppText color={colors.warning}>Camera access was refused. Allow it for NAVI-SYNC in the phone settings.</AppText>
          )}
        </Card>
      ) : loading ? (
        <AppText muted>Loading checkpoint lists…</AppText>
      ) : (
        <>
          <View style={styles.cameraBox}>
            <CameraView
              style={StyleSheet.absoluteFill}
              facing="back"
              barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
              onBarcodeScanned={outcome ? undefined : (r) => void onCode(r.data)}
            />
          </View>
          <AppText muted>Point the camera at the checkpoint&apos;s QR code. It is checked against the list on this phone.</AppText>
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  cameraBox: {
    height: 360,
    borderRadius: radius.lg,
    overflow: 'hidden',
    borderWidth: 2,
    borderColor: colors.primary,
    marginBottom: space.sm,
  },
});
