import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { MapPinOff, QrCode, Satellite } from 'lucide-react-native';
import { useEffect, useMemo, useState } from 'react';
import { Alert, StyleSheet, Switch, View } from 'react-native';

import { messageFor } from '@/api/errors';
import { AppText, Banner, Button, Card, EmptyState, InfoRow, Screen, StatusPill } from '@/components';
import { AppHeader } from '@/components/AppHeader';
import { ChoiceChips } from '@/components/ChoiceChips';
import { SavedCopyNote } from '@/components/SavedCopyNote';
import { SiteMapView, type Selected } from '@/components/SiteMapView';
import {
  confidenceOf,
  findRoute,
  isStale,
  pointInGeometry,
  ROUTE_FAILURE,
  type Fix,
  type RouteResult,
} from '@/domain/geo';
import { useCurrentShift } from '@/hooks/useOperations';
import { mapLayers, useMyScans, useSiteMap, useUnsentScans } from '@/hooks/useSiteMap';
import { useStepEstimate } from '@/hooks/useStepEstimate';
import { useWorkerProfile } from '@/hooks/useWorkerProfile';
import { giveLocationConsent, hasLocationConsent, readGps, restoreLastFix, useCurrentFix } from '@/services/positioning';
import { colors, space, type Tone } from '@/theme';
import { formatDateTime, formatRelative } from '@/utils/format';

const SOURCE_LABEL: Record<Fix['source'], string> = { GPS: 'GPS', CHECKPOINT: 'Checkpoint', PDR: 'Step estimate (experimental)' };
const CONFIDENCE_TONE: Record<string, Tone> = { HIGH: 'success', MEDIUM: 'warning', LOW: 'danger' };
const KIND_LABEL: Record<string, string> = {
  AREA: 'Area', ZONE: 'Zone', PATH: 'Path', EMERGENCY_EXIT: 'Emergency exit', ASSEMBLY_POINT: 'Assembly point',
  CHECKPOINT: 'Checkpoint', ASSET: 'Asset',
};

type Destination = { value: string; label: string; detail?: string | null; point: [number, number] };

/** Identifies one position reading, so a route is shown only for the position it was worked out from. */
const fixKey = (f: Fix) => `${f.source}:${f.recordedAt}:${f.longitude}:${f.latitude}`;

export default function NavigateScreen() {
  const router = useRouter();
  const qc = useQueryClient();
  const { profile } = useWorkerProfile();
  const { shift } = useCurrentShift();
  const sites = profile?.sites ?? [];
  const [siteId, setSiteId] = useState<string | null>(null);
  const activeSite = siteId ?? shift?.siteId ?? sites[0]?.id ?? null;
  const query = useSiteMap(activeSite);
  const bundle = query.data?.data ?? null;
  const [selected, setSelected] = useState<Selected | null>(null);
  const [destination, setDestination] = useState<string | null>(null);
  // A route is only valid for the position it was worked out from (see `route` below).
  const [computed, setComputed] = useState<{ result: RouteResult; fromKey: string } | null>(null);
  const [gpsBusy, setGpsBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [experimental, setExperimental] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  const scanFix = useCurrentFix();
  useEffect(() => {
    void restoreLastFix();
  }, []);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000); // keeps ages and staleness current
    return () => clearInterval(t);
  }, []);
  const estimate = useStepEstimate(scanFix?.source === 'CHECKPOINT' ? scanFix : null, experimental);
  const fix = estimate.state === 'running' ? estimate.fix : scanFix;
  const fresh = fix && !isStale(fix, now) ? fix : null;
  // Hide a route (or "No route") worked out from an earlier position, e.g. before a new checkpoint scan.
  const route = computed && fresh && computed.fromKey === fixKey(fresh) ? computed.result : null;
  const setRoute = (result: RouteResult | null) =>
    setComputed(result && fresh ? { result, fromKey: fixKey(fresh) } : null);

  const layers = useMemo(() => (bundle ? mapLayers(bundle) : null), [bundle]);
  const forbiddenHere = useMemo(() => {
    if (!fresh || !bundle?.map || !layers) return null;
    const p: [number, number] = [fresh.longitude, fresh.latitude];
    const zoneFeature = bundle.map.features.find(
      (f) =>
        f.kind === 'ZONE' &&
        !!f.zone_id &&
        layers.forbidden.has(f.zone_id) &&
        pointInGeometry(p, f.geometry as unknown as GeoJSON.Geometry),
    );
    return zoneFeature ? (bundle.zones.find((z) => z.id === zoneFeature.zone_id) ?? null) : null;
  }, [fresh, bundle, layers]);

  const destinations: Destination[] = useMemo(() => {
    if (!bundle) return [];
    const pts: Destination[] = [];
    for (const f of bundle.map?.features ?? []) {
      if ((f.kind === 'EMERGENCY_EXIT' || f.kind === 'ASSEMBLY_POINT') && f.geometry.type === 'Point') {
        const c = f.geometry.coordinates as number[];
        pts.push({ value: `f:${f.id}`, label: f.name ?? KIND_LABEL[f.kind]!, detail: KIND_LABEL[f.kind], point: [c[0]!, c[1]!] });
      }
    }
    for (const c of bundle.checkpoints) {
      pts.push({ value: `cp:${c.id}`, label: `${c.code} · ${c.name}`, detail: 'Checkpoint', point: [c.longitude, c.latitude] });
    }
    for (const a of bundle.assets) {
      if (a.latitude != null && a.longitude != null) {
        pts.push({ value: `a:${a.id}`, label: `${a.code} · ${a.name}`, detail: a.asset_type ?? 'Asset', point: [a.longitude, a.latitude] });
      }
    }
    return pts;
  }, [bundle]);

  const onRefresh = async () => {
    setRefreshing(true);
    await qc.invalidateQueries({ queryKey: ['ops', 'map'] });
    await qc.invalidateQueries({ queryKey: ['ops', 'scans'] });
    setRefreshing(false);
  };

  const requestGps = async () => {
    const go = async () => {
      setGpsBusy(true);
      const r = await readGps();
      setGpsBusy(false);
      if (r.kind === 'denied') Alert.alert('Location not allowed', 'You can allow it in the phone settings for NAVI-SYNC.');
      else if (r.kind === 'off') Alert.alert('Location is switched off', 'Switch on location in the phone settings and try again.');
      else if (r.kind === 'failed') Alert.alert('No GPS position', r.message);
    };
    if (await hasLocationConsent()) return go();
    Alert.alert(
      'Using your location',
      'NAVI-SYNC reads your location only when you tap this button, and shows it on this phone. It does not track you in the background. ' +
        'It is sent to your organisation only if you choose to attach it to a report. Checkpoint scans are sent, because they confirm where you were.',
      [
        { text: 'Not now', style: 'cancel' },
        { text: 'Continue', onPress: () => void giveLocationConsent().then(go) },
      ],
    );
  };

  const routeReady = !!fresh && fresh.source !== 'PDR';
  const showRoute = () => {
    const dest = destinations.find((d) => d.value === destination);
    if (!dest || !layers?.graph || !fresh || !routeReady) return;
    setRoute(
      findRoute(layers.graph, [fresh.longitude, fresh.latitude], dest.point, {
        blockedRefs: layers.blocked,
        forbiddenZones: layers.forbidden,
      }),
    );
  };

  return (
    <Screen onRefresh={onRefresh} refreshing={refreshing}>
      <AppHeader title="Navigate" />
      {sites.length > 1 ? (
        <ChoiceChips
          label="Site"
          value={activeSite}
          onChange={(v) => {
            setSiteId(v);
            setRoute(null);
            setDestination(null);
            setSelected(null);
          }}
          options={sites.map((s) => ({ value: s.id, label: s.name, detail: s.code }))}
        />
      ) : null}

      {forbiddenHere ? (
        <Banner
          tone="danger"
          icon="warning"
          title={`Restricted zone: ${forbiddenHere.name}`}
          message="Your position is inside a restricted zone you are not authorised to enter. Leave by the way you came and contact your supervisor."
        />
      ) : null}

      <Card title="Your position">
        {fix ? (
          <>
            <InfoRow
              label={SOURCE_LABEL[fix.source]}
              value={fix.label ?? `${fix.latitude.toFixed(6)}, ${fix.longitude.toFixed(6)}`}
              detail={`${formatRelative(fix.recordedAt, now)} · within about ${Math.round(fix.accuracyM)} m`}
              right={
                isStale(fix, now) ? (
                  <StatusPill label="Out of date" tone="neutral" />
                ) : (
                  <StatusPill
                    label={`${confidenceOf(fix, now).toLowerCase()} confidence`}
                    tone={CONFIDENCE_TONE[confidenceOf(fix, now)]}
                  />
                )
              }
              last
            />
            {isStale(fix, now) ? (
              <AppText variant="caption" color={colors.warning}>
                This position is too old to rely on. Scan a checkpoint to confirm where you are.
              </AppText>
            ) : null}
          </>
        ) : (
          <AppText muted>
            No position. Scan the nearest checkpoint code, or use GPS outdoors. Nothing is shown until the phone actually knows.
          </AppText>
        )}
        <View style={styles.buttons}>
          <Button label="Scan checkpoint" icon={<QrCode color={colors.onPrimary} size={20} />} onPress={() => router.push('/scan')} />
          <Button
            label="Use GPS (outdoors)"
            variant="secondary"
            icon={<Satellite color={colors.text} size={20} />}
            loading={gpsBusy}
            onPress={() => void requestGps()}
          />
        </View>
      </Card>

      {!activeSite ? (
        <AppText muted>You are not assigned to any site, so there is no site map to show.</AppText>
      ) : query.isLoading ? (
        <AppText muted>Loading the site map…</AppText>
      ) : !query.data ? (
        <Banner
          tone="warning"
          icon="offline"
          title="Site data not downloaded"
          message={`${messageFor(query.error)} The map and checkpoint list for this site have not been saved on this phone yet.`}
        />
      ) : (
        <>
          <SavedCopyNote fromCache={query.data.fromCache} fetchedAt={query.data.fetchedAt} />
          {bundle?.map ? (
            <>
              <SiteMapView bundle={bundle} fix={fresh} route={route?.ok ? route.coordinates : null} onSelect={setSelected} />
              {selected ? (
                <Card>
                  <AppText variant="bodyStrong">{selected.name ?? KIND_LABEL[selected.kind] ?? selected.kind}</AppText>
                  <AppText variant="caption" muted>
                    {KIND_LABEL[selected.kind] ?? selected.kind}
                    {selected.ref ? ` · ${selected.ref}` : ''}
                  </AppText>
                </Card>
              ) : null}
              <AppText variant="caption" muted>
                Map version {bundle.map.version} ({bundle.map.name}), published {formatDateTime(bundle.map.published_at)}. Green:
                emergency exits and assembly points. Yellow: checkpoints. Red: blocked paths and zones you may not enter.
              </AppText>
            </>
          ) : (
            <EmptyState
              icon={<MapPinOff color={colors.textMuted} size={28} />}
              title="No authorised map"
              message="An authorised site map has not been made available for this location. Follow your site's signage and approved routes."
            />
          )}

          {bundle && bundle.route_blocks.length > 0 ? (
            <Card title="Blocked paths">
              {bundle.route_blocks.map((b, i) => (
                <InfoRow
                  key={b.id}
                  label={bundle.map?.features.find((f) => f.ref === b.path_ref)?.name ?? b.path_ref}
                  value={b.reason}
                  detail={`Reported by ${b.blocked_by}, ${formatRelative(b.blocked_at, now)}`}
                  last={i === bundle.route_blocks.length - 1}
                />
              ))}
            </Card>
          ) : null}

          {bundle?.map && layers?.graph && layers.graph.edges.length > 0 ? (
            <Card title="Route">
              {destinations.length === 0 ? (
                <AppText muted>No exits, checkpoints or located assets have been published for this site.</AppText>
              ) : (
                <>
                  <ChoiceChips
                    label="Destination"
                    value={destination}
                    onChange={(v) => {
                      setDestination(v);
                      setRoute(null);
                    }}
                    options={destinations.map(({ value, label, detail }) => ({ value, label, detail }))}
                  />
                  {!routeReady ? (
                    <AppText variant="caption" color={colors.warning}>
                      Routes start from a checkpoint scan or GPS position that is not out of date.
                    </AppText>
                  ) : null}
                  <Button label="Show route" onPress={showRoute} disabled={!destination || !routeReady} />
                  {route ? (
                    route.ok ? (
                      <AppText>
                        About {Math.round(route.lengthM)} m along {route.pathRefs.length} mapped path(s). Avoids blocked paths and
                        restricted zones you are not authorised for, as known when this site data was downloaded (
                        {formatRelative(query.data.fetchedAt, now)}).
                      </AppText>
                    ) : (
                      <Banner tone="warning" icon="warning" title="No route" message={ROUTE_FAILURE[route.reason]} />
                    )
                  ) : null}
                  <AppText variant="caption" muted>
                    A route follows the published map only and knows nothing that has not been reported. Follow site signage and
                    your supervisor&apos;s instructions.
                  </AppText>
                </>
              )}
            </Card>
          ) : null}
        </>
      )}

      <RecentScans now={now} />

      <Card title="Experimental: step-based estimate">
        <View style={styles.switchRow}>
          <AppText style={styles.flex}>Estimate my position from steps after a checkpoint scan</AppText>
          <Switch
            value={experimental}
            onValueChange={setExperimental}
            accessibilityLabel="Experimental step-based estimate"
            trackColor={{ true: colors.warning, false: colors.border }}
          />
        </View>
        <AppText variant="caption" muted>
          Not tested on site. Compass headings are unreliable near steel, and the error grows with every step (shown as the
          circle). Never sent or recorded, and not used for routes. Do not rely on it.
        </AppText>
        {experimental && scanFix?.source !== 'CHECKPOINT' ? (
          <AppText variant="caption" color={colors.warning}>
            Scan a checkpoint first: the estimate starts from there.
          </AppText>
        ) : null}
        {estimate.state === 'unavailable' ? (
          <AppText variant="caption" color={colors.warning}>
            {estimate.message}
          </AppText>
        ) : null}
      </Card>
    </Screen>
  );
}

function RecentScans({ now }: { now: number }) {
  const scans = useMyScans();
  const unsent = useUnsentScans();
  const server = (scans.data?.data ?? []).slice(0, 5);
  if (!unsent.length && !server.length) return null;
  return (
    <Card title="Your recent checkpoint scans">
      {unsent.map((r) => {
        const refused = r.sync_status === 'FAILED' || r.sync_status === 'CONFLICT_REQUIRES_REVIEW';
        return (
          <InfoRow
            key={r.id}
            label={formatRelative(r.device_recorded_at, now)}
            value={refused ? 'Not accepted by the server' : 'On this phone, not yet confirmed'}
            detail={r.error_details}
            right={<StatusPill label={refused ? 'Failed' : 'Waiting'} tone={refused ? 'danger' : 'warning'} />}
          />
        );
      })}
      {server.map((s, i) => (
        <InfoRow
          key={s.id}
          label={formatRelative(s.device_recorded_at, now)}
          value={`${s.checkpoint_code} · ${s.checkpoint_name}`}
          detail={s.zone_name}
          right={
            s.restricted_unauthorised ? <StatusPill label="Restricted" tone="danger" /> : <StatusPill label="Confirmed" tone="success" />
          }
          last={i === server.length - 1}
        />
      ))}
    </Card>
  );
}

const styles = StyleSheet.create({
  buttons: { gap: space.sm, marginTop: space.sm },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  flex: { flex: 1 },
});
