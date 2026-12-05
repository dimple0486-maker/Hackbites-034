import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import {
  ArrowUp,
  ArrowUpLeft,
  ArrowUpRight,
  CornerUpLeft,
  CornerUpRight,
  Flag,
  MapPinOff,
  Navigation,
  QrCode,
  Satellite,
  Undo2,
} from 'lucide-react-native';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Alert, StyleSheet, Switch, Vibration, View } from 'react-native';

import { messageFor } from '@/api/errors';
import { AppText, Banner, Button, Card, EmptyState, InfoRow, Screen, StatusPill } from '@/components';
import { AppHeader } from '@/components/AppHeader';
import { ChoiceChips } from '@/components/ChoiceChips';
import { SavedCopyNote } from '@/components/SavedCopyNote';
import { SiteMapView, type Selected } from '@/components/SiteMapView';
import {
  compassWord,
  confidenceOf,
  distanceM,
  findRoute,
  isStale,
  landmarksAlong,
  LANDMARK_NEAR_M,
  pointInGeometry,
  ROUTE_FAILURE,
  routeSteps,
  type Fix,
  type Landmark,
  type RouteResult,
  type RouteStep,
  type Turn,
} from '@/domain/geo';
import { useCurrentShift } from '@/hooks/useOperations';
import { mapLayers, useMyScans, useSiteMap, useUnsentScans } from '@/hooks/useSiteMap';
import { useStepEstimate } from '@/hooks/useStepEstimate';
import { useWorkerProfile } from '@/hooks/useWorkerProfile';
import { giveLocationConsent, hasLocationConsent, readGps, restoreLastFix, useCurrentFix } from '@/services/positioning';
import { colors, radius, space, type Tone } from '@/theme';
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

const TURN_TEXT: Record<Turn, string> = {
  SLIGHT_LEFT: 'Bear left',
  LEFT: 'Turn left',
  SHARP_LEFT: 'Turn sharp left',
  SLIGHT_RIGHT: 'Bear right',
  RIGHT: 'Turn right',
  SHARP_RIGHT: 'Turn sharp right',
  U_TURN: 'Turn around',
};
/** Used only to give a rough walking time; it is an assumption, not a measurement. */
const WALK_M_PER_S = 1;
/** Counted as arrived when the position is this close to the destination (or within its own accuracy). */
const ARRIVED_M = 10;

const roundM = (m: number) => (m < 10 ? Math.max(1, Math.round(m)) : Math.round(m / 5) * 5);

function stepIcon(s: RouteStep, size: number, color: string): ReactNode {
  if (s.kind === 'DEPART') return <ArrowUp color={color} size={size} />;
  if (s.kind === 'ARRIVE') return <Flag color={color} size={size} />;
  const icons: Record<Turn, ReactNode> = {
    SLIGHT_LEFT: <ArrowUpLeft color={color} size={size} />,
    LEFT: <CornerUpLeft color={color} size={size} />,
    SHARP_LEFT: <CornerUpLeft color={color} size={size} />,
    SLIGHT_RIGHT: <ArrowUpRight color={color} size={size} />,
    RIGHT: <CornerUpRight color={color} size={size} />,
    SHARP_RIGHT: <CornerUpRight color={color} size={size} />,
    U_TURN: <Undo2 color={color} size={size} />,
  };
  return icons[s.turn];
}

function stepText(s: RouteStep, destinationLabel: string): string {
  if (s.kind === 'DEPART') return `Head ${compassWord(s.headingDeg)} for ${roundM(s.distanceM)} m`;
  if (s.kind === 'ARRIVE') return `Arrive at ${destinationLabel}`;
  return `${TURN_TEXT[s.turn]}${s.landmark ? ` at ${s.landmark}` : ''}, then go ${roundM(s.distanceM)} m`;
}

/** The instruction itself, without the distance that follows it (for the big banner). */
function stepAction(s: RouteStep, destinationLabel: string): string {
  if (s.kind === 'DEPART') return `Head ${compassWord(s.headingDeg)}`;
  if (s.kind === 'ARRIVE') return `Arrive at ${destinationLabel}`;
  return `${TURN_TEXT[s.turn]}${s.landmark ? ` at ${s.landmark}` : ''}`;
}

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
  const [computed, setComputed] = useState<{ result: RouteResult; fromKey: string; dest: string } | null>(null);
  const [navigating, setNavigating] = useState(false);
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
  const previewRoute =
    computed && fresh && computed.fromKey === fixKey(fresh) && computed.dest === destination ? computed.result : null;
  const setRoute = (result: RouteResult | null) =>
    setComputed(result && fresh && destination ? { result, fromKey: fixKey(fresh), dest: destination } : null);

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
  const dest = destinations.find((d) => d.value === destination) ?? null;
  const showRoute = () => {
    if (!dest || !layers?.graph || !fresh || !routeReady) return;
    setRoute(
      findRoute(layers.graph, [fresh.longitude, fresh.latitude], dest.point, {
        blockedRefs: layers.blocked,
        forbiddenZones: layers.forbidden,
      }),
    );
  };

  // While navigating, the route is worked out again from every new position (e.g. each checkpoint
  // scan), like a satnav recalculating. Positions underground only change when a checkpoint is scanned.
  const freshKey = fresh ? fixKey(fresh) : null;
  const navRoute = useMemo(
    () =>
      navigating && fresh && fresh.source !== 'PDR' && dest && layers?.graph
        ? findRoute(layers.graph, [fresh.longitude, fresh.latitude], dest.point, {
            blockedRefs: layers.blocked,
            forbiddenZones: layers.forbidden,
          })
        : null,
    [navigating, fresh, dest, layers],
  );
  const route = navigating ? navRoute : previewRoute;

  const checkpointMarks: Landmark[] = useMemo(
    () => (bundle?.checkpoints ?? []).map((c) => ({ point: [c.longitude, c.latitude], label: c.code })),
    [bundle],
  );
  const okRoute = route?.ok ? route : null;
  const steps = useMemo(() => (okRoute ? routeSteps(okRoute.coordinates, checkpointMarks) : []), [okRoute, checkpointMarks]);
  const arrived =
    !!fresh && !!dest && distanceM([fresh.longitude, fresh.latitude], dest.point) <= Math.max(ARRIVED_M, fresh.accuracyM);
  const nextScan = okRoute
    ? (landmarksAlong(okRoute.coordinates, checkpointMarks).find((l) => l.fromStartM > LANDMARK_NEAR_M) ?? null)
    : null;

  // A short buzz when directions change after a new position, and a longer one on arrival.
  const lastBuzz = useRef<string | null>(null);
  useEffect(() => {
    if (!navigating) return;
    const key = arrived ? `arrived:${destination}` : okRoute && freshKey ? `route:${freshKey}` : null;
    if (key && lastBuzz.current !== null && key !== lastBuzz.current) Vibration.vibrate(arrived ? [0, 300, 150, 300] : 150);
    if (key) lastBuzz.current = key;
  }, [navigating, arrived, okRoute, freshKey, destination]);

  const startNavigation = () => {
    lastBuzz.current = null;
    setNavigating(true);
  };
  const follow =
    navigating && fresh && okRoute && steps[0]?.kind === 'DEPART' && !arrived
      ? { center: [fresh.longitude, fresh.latitude] as [number, number], bearingDeg: steps[0].headingDeg }
      : null;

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

      {navigating ? null : (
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
      )}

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
              {navigating && dest ? (
                <NavigationPanel
                  steps={steps}
                  route={route}
                  destinationLabel={dest.label}
                  fix={fix}
                  fresh={fresh}
                  arrived={arrived}
                  nextScan={nextScan?.label ?? null}
                  now={now}
                  onScan={() => router.push('/scan')}
                  onEnd={() => setNavigating(false)}
                />
              ) : null}
              <SiteMapView
                bundle={bundle}
                fix={fresh}
                route={route?.ok ? route.coordinates : null}
                onSelect={setSelected}
                follow={follow}
                tall={navigating}
              />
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
                  {navigating ? (
                    <Button label="End navigation" variant="secondary" onPress={() => setNavigating(false)} />
                  ) : (
                    <View style={styles.buttons}>
                      <Button
                        label="Start navigation"
                        icon={<Navigation color={colors.onPrimary} size={20} />}
                        onPress={startNavigation}
                        disabled={!destination || !routeReady}
                      />
                      <Button label="Show route" variant="secondary" onPress={showRoute} disabled={!destination || !routeReady} />
                    </View>
                  )}
                  {route ? (
                    route.ok ? (
                      <>
                        <AppText>
                          About {Math.round(route.lengthM)} m along {route.pathRefs.length} mapped path(s), roughly{' '}
                          {Math.max(1, Math.round(route.lengthM / WALK_M_PER_S / 60))} min at a steady walk. Avoids blocked paths
                          and restricted zones you are not authorised for, as known when this site data was downloaded (
                          {formatRelative(query.data.fetchedAt, now)}).
                        </AppText>
                        <View style={styles.stepList} accessibilityLabel="Directions">
                          {steps.map((s, i) => (
                            <View key={i} style={styles.stepRow}>
                              {stepIcon(s, 22, colors.textMuted)}
                              <AppText style={styles.flex}>{stepText(s, dest?.label ?? 'the destination')}</AppText>
                            </View>
                          ))}
                        </View>
                      </>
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

function NavigationPanel(p: {
  steps: RouteStep[];
  route: RouteResult | null;
  destinationLabel: string;
  fix: Fix | null;
  fresh: Fix | null;
  arrived: boolean;
  nextScan: string | null;
  now: number;
  onScan: () => void;
  onEnd: () => void;
}) {
  const next = p.steps.find((s) => s.kind !== 'DEPART') ?? null;
  const depart = p.steps[0]?.kind === 'DEPART' ? p.steps[0] : null;
  const after = next ? p.steps[p.steps.indexOf(next) + 1] : undefined;
  const total = p.route?.ok ? p.route.lengthM : null;
  return (
    <View style={styles.nav} accessibilityLiveRegion="polite">
      {p.arrived ? (
        <View style={styles.navMain}>
          <Flag color={colors.onPrimary} size={40} />
          <View style={styles.flex}>
            <AppText variant="heading" color={colors.onPrimary}>
              You have arrived
            </AppText>
            <AppText color={colors.onPrimary}>{p.destinationLabel}</AppText>
          </View>
        </View>
      ) : !p.fresh ? (
        <AppText variant="bodyStrong" color={colors.onPrimary}>
          {p.fix ? 'Your position is out of date.' : 'No position yet.'} Scan the nearest checkpoint to get directions.
        </AppText>
      ) : p.route && !p.route.ok ? (
        <AppText variant="bodyStrong" color={colors.onPrimary}>
          No route: {ROUTE_FAILURE[p.route.reason]}
        </AppText>
      ) : next ? (
        <>
          <View style={styles.navMain}>
            {stepIcon(next, 44, colors.onPrimary)}
            <View style={styles.flex}>
              <AppText variant="heading" color={colors.onPrimary}>
                In {roundM(next.fromStartM)} m
              </AppText>
              <AppText variant="bodyStrong" color={colors.onPrimary}>
                {stepAction(next, p.destinationLabel)}
              </AppText>
            </View>
          </View>
          {depart ? (
            <AppText color={colors.onPrimary}>
              Now: head {compassWord(depart.headingDeg)} (up on the map).
              {after ? ` Then: ${stepAction(after, p.destinationLabel).toLowerCase()}.` : ''}
            </AppText>
          ) : null}
          {total != null ? (
            <AppText variant="caption" color={colors.onPrimary}>
              {roundM(total)} m to go · roughly {Math.max(1, Math.round(total / WALK_M_PER_S / 60))} min at a steady walk
            </AppText>
          ) : null}
        </>
      ) : (
        <AppText color={colors.onPrimary}>Working out the route…</AppText>
      )}
      {!p.arrived ? (
        <AppText variant="caption" color={colors.onPrimary}>
          {p.nextScan
            ? `There is no GPS underground: scan ${p.nextScan} when you reach it and the directions update.`
            : 'There is no GPS underground: scan a checkpoint on the way and the directions update.'}
          {p.fix && p.fresh ? ` Position from ${p.fix.label ?? SOURCE_LABEL[p.fix.source]}, ${formatRelative(p.fix.recordedAt, p.now)}.` : ''}
        </AppText>
      ) : null}
      <View style={styles.navButtons}>
        {!p.arrived ? (
          <View style={styles.flex}>
            <Button label="Scan checkpoint" variant="secondary" icon={<QrCode color={colors.text} size={20} />} onPress={p.onScan} />
          </View>
        ) : null}
        <View style={styles.flex}>
          <Button label={p.arrived ? 'Finish' : 'End'} variant="secondary" onPress={p.onEnd} />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  nav: { backgroundColor: colors.primary, borderRadius: radius.lg, padding: space.md, gap: space.sm },
  navMain: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  navButtons: { flexDirection: 'row', gap: space.sm },
  stepList: { gap: space.sm, marginTop: space.xs },
  stepRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  buttons: { gap: space.sm, marginTop: space.sm },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  flex: { flex: 1 },
});
