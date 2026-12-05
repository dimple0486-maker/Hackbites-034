import { Camera, GeoJSONSource, Layer, Map } from '@maplibre/maplibre-react-native';
import type { FeatureCollection } from 'geojson';
import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';

import type { SiteMapBundle } from '@/api/types';
import { circlePolygon, type Fix } from '@/domain/geo';
import { mapLayers } from '@/hooks/useSiteMap';
import { colors, radius } from '@/theme';

export type Selected = { kind: string; name: string | null; ref?: string | null };

type Props = {
  bundle: SiteMapBundle;
  fix: Fix | null;
  route: [number, number][] | null;
  onSelect: (s: Selected | null) => void;
  /** While navigating: centre on the position, zoomed in, with the way ahead pointing up. */
  follow?: { center: [number, number]; bearingDeg: number } | null;
  /** Taller map while navigating. */
  tall?: boolean;
};

// No background map: only the organisation's authorised drawing is shown (decision D7). The style has
// no tile or font sources, so the map works fully offline.
const STYLE = {
  version: 8 as const,
  sources: {},
  layers: [{ id: 'bg', type: 'background' as const, paint: { 'background-color': colors.bg } }],
};

const FOLLOW_ZOOM = 17.6;

const EMPTY: FeatureCollection = { type: 'FeatureCollection', features: [] };

export function SiteMapView({ bundle, fix, route, onSelect, follow, tall }: Props) {
  const { shapes, points } = useMemo(() => mapLayers(bundle), [bundle]);
  const bbox = bundle.map?.bbox as [number, number, number, number] | undefined;

  const position: FeatureCollection = useMemo(() => {
    if (!fix) return EMPTY;
    const c: [number, number] = [fix.longitude, fix.latitude];
    return {
      type: 'FeatureCollection',
      features: [
        { type: 'Feature', geometry: { type: 'Polygon', coordinates: circlePolygon(c, fix.accuracyM) }, properties: { part: 'radius', source: fix.source } },
        { type: 'Feature', geometry: { type: 'Point', coordinates: c }, properties: { part: 'dot', source: fix.source } },
      ],
    };
  }, [fix]);

  const routeData: FeatureCollection = useMemo(
    () =>
      route && route.length > 1
        ? {
            type: 'FeatureCollection',
            features: [
              { type: 'Feature', geometry: { type: 'LineString', coordinates: route }, properties: { part: 'line' } },
              { type: 'Feature', geometry: { type: 'Point', coordinates: route[route.length - 1]! }, properties: { part: 'end' } },
            ],
          }
        : EMPTY,
    [route],
  );

  if (!bbox) return null;

  return (
    <View style={[styles.box, tall && styles.tall]} accessible accessibilityLabel="Site map. Tap a marker to see what it is. The lists below give the same information.">
      <Map
        style={styles.map}
        mapStyle={STYLE}
        attribution={false}
        logo={false}
        compass
        scaleBar
        touchPitch={false}
        onPress={() => onSelect(null)}
      >
        {follow ? (
          <Camera
            key="follow"
            center={follow.center}
            zoom={FOLLOW_ZOOM}
            bearing={follow.bearingDeg}
            padding={{ top: 120, right: 0, bottom: 0, left: 0 }}
            duration={900}
            easing="ease"
            maxZoom={22}
          />
        ) : (
          <Camera key="overview" initialViewState={{ bounds: bbox, padding: { top: 24, right: 24, bottom: 24, left: 24 } }} maxZoom={22} />
        )}

        <GeoJSONSource
          id="shapes"
          data={shapes}
          onPress={(e) => {
            const f = e.nativeEvent.features[0];
            if (f?.properties) {
              e.stopPropagation();
              onSelect({ kind: String(f.properties.kind), name: (f.properties.name as string) ?? null, ref: f.properties.ref as string });
            }
          }}
        >
          <Layer id="areas" type="fill" filter={['==', ['get', 'kind'], 'AREA']}
            paint={{ 'fill-color': colors.surfaceRaised, 'fill-outline-color': colors.borderStrong }} />
          <Layer id="zones" type="fill" filter={['==', ['get', 'kind'], 'ZONE']}
            paint={{
              'fill-color': ['case', ['get', 'forbidden'], colors.dangerSolid, ['get', 'restricted'], colors.warning, colors.info],
              'fill-opacity': ['case', ['get', 'forbidden'], 0.35, 0.15],
            }} />
          <Layer id="zone-lines" type="line" filter={['==', ['get', 'kind'], 'ZONE']}
            paint={{ 'line-color': ['case', ['get', 'forbidden'], colors.danger, colors.info], 'line-width': 1.5 }} />
          <Layer id="paths" type="line" filter={['all', ['==', ['get', 'kind'], 'PATH'], ['!', ['get', 'blocked']]]}
            layout={{ 'line-cap': 'round', 'line-join': 'round' }}
            paint={{ 'line-color': colors.textMuted, 'line-width': 4 }} />
          <Layer id="paths-blocked" type="line" filter={['all', ['==', ['get', 'kind'], 'PATH'], ['get', 'blocked']]}
            paint={{ 'line-color': colors.danger, 'line-width': 4, 'line-dasharray': [1, 1] }} />
          <Layer id="exits" type="circle" filter={['==', ['get', 'kind'], 'EMERGENCY_EXIT']}
            paint={{ 'circle-radius': 9, 'circle-color': colors.success, 'circle-stroke-color': colors.bg, 'circle-stroke-width': 2 }} />
          <Layer id="assembly" type="circle" filter={['==', ['get', 'kind'], 'ASSEMBLY_POINT']}
            paint={{ 'circle-radius': 9, 'circle-color': colors.bg, 'circle-stroke-color': colors.success, 'circle-stroke-width': 3 }} />
        </GeoJSONSource>

        <GeoJSONSource id="route" data={routeData}>
          <Layer id="route-casing" type="line" filter={['==', ['get', 'part'], 'line']} layout={{ 'line-cap': 'round', 'line-join': 'round' }}
            paint={{ 'line-color': colors.bg, 'line-width': 11, 'line-opacity': 0.9 }} />
          <Layer id="route-line" type="line" filter={['==', ['get', 'part'], 'line']} layout={{ 'line-cap': 'round', 'line-join': 'round' }}
            paint={{ 'line-color': colors.primary, 'line-width': 7, 'line-opacity': 0.9 }} />
          <Layer id="route-end" type="circle" filter={['==', ['get', 'part'], 'end']}
            paint={{ 'circle-radius': 13, 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': colors.primary, 'circle-stroke-width': 4 }} />
        </GeoJSONSource>

        <GeoJSONSource
          id="points"
          data={points}
          onPress={(e) => {
            const f = e.nativeEvent.features[0];
            if (f?.properties) {
              e.stopPropagation();
              onSelect({ kind: String(f.properties.kind), name: (f.properties.name as string) ?? null });
            }
          }}
        >
          <Layer id="checkpoints" type="circle" filter={['==', ['get', 'kind'], 'CHECKPOINT']}
            paint={{ 'circle-radius': 7, 'circle-color': colors.warning, 'circle-stroke-color': colors.bg, 'circle-stroke-width': 2 }} />
          <Layer id="assets" type="circle" filter={['==', ['get', 'kind'], 'ASSET']}
            paint={{ 'circle-radius': 6, 'circle-color': colors.text, 'circle-stroke-color': colors.bg, 'circle-stroke-width': 2 }} />
        </GeoJSONSource>

        <GeoJSONSource id="me" data={position}>
          <Layer id="me-radius" type="fill" filter={['==', ['get', 'part'], 'radius']}
            paint={{ 'fill-color': colors.primary, 'fill-opacity': 0.18 }} />
          <Layer id="me-dot" type="circle" filter={['==', ['get', 'part'], 'dot']}
            paint={{
              'circle-radius': 8,
              'circle-color': ['case', ['==', ['get', 'source'], 'PDR'], colors.warning, colors.primary],
              'circle-stroke-color': colors.text,
              'circle-stroke-width': 3,
            }} />
        </GeoJSONSource>
      </Map>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { height: 380, borderRadius: radius.lg, overflow: 'hidden', borderWidth: 1, borderColor: colors.border },
  tall: { height: 520 },
  map: { flex: 1 },
});
