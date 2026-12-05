import { useQueries, useQuery } from '@tanstack/react-query';
import type { FeatureCollection } from 'geojson';

import { api, cachedFetch, cacheKeys } from '@/api/operations';
import type { CheckpointScanIn, SiteMapBundle } from '@/api/types';
import type { OutboxRow } from '@/database/repositories';
import type { RouteGraph } from '@/domain/geo';
import { useSession } from '@/store/session';
import { useUnsynced } from './useOperations';

function useUserId() {
  return useSession((s) => s.userId);
}

const siteMapQuery = (userId: string | null, siteId: string) => ({
  queryKey: ['ops', 'map', siteId, userId],
  queryFn: () => cachedFetch(userId!, cacheKeys.siteMap(siteId), () => api.siteMap(siteId)),
  enabled: !!userId && !!siteId,
});

/** Everything downloaded for one site, live or the saved copy. */
export function useSiteMap(siteId: string | null) {
  const userId = useUserId();
  return useQuery(siteMapQuery(userId, siteId ?? ''));
}

/** The downloaded data for every site, used to recognise checkpoint codes offline. */
export function useSiteMaps(siteIds: string[]) {
  const userId = useUserId();
  const results = useQueries({ queries: siteIds.map((id) => siteMapQuery(userId, id)) });
  return {
    bundles: results.flatMap((r) => (r.data ? [r.data.data] : [])),
    loading: results.some((r) => r.isLoading),
    missing: results.filter((r) => !r.data && !r.isLoading).length,
  };
}

export function useMyScans() {
  const userId = useUserId();
  return useQuery({
    queryKey: ['ops', 'scans', userId],
    queryFn: () => cachedFetch(userId!, cacheKeys.myScans, api.myScans),
    enabled: !!userId,
  });
}

/** Scans saved on this phone that the server has not confirmed yet (including refused ones). */
export function useUnsentScans(): (OutboxRow & { scan: CheckpointScanIn })[] {
  const rows = useUnsynced().data ?? [];
  return rows
    .filter((r) => r.event_type === 'CHECKPOINT_SCANNED')
    .map((r) => ({ ...r, scan: JSON.parse(r.payload) as CheckpointScanIn }));
}

/** The map's features as GeoJSON, with the ids and flags the map layers style by. */
export function mapLayers(bundle: SiteMapBundle) {
  const m = bundle.map;
  const blocked = new Set(bundle.route_blocks.map((b) => b.path_ref));
  const forbidden = new Set(bundle.zones.filter((z) => z.is_restricted && !z.authorised).map((z) => z.id));
  const shapes: FeatureCollection = {
    type: 'FeatureCollection',
    features: (m?.features ?? []).map((f) => ({
      type: 'Feature',
      id: f.id,
      geometry: f.geometry as unknown as GeoJSON.Geometry,
      properties: {
        kind: f.kind,
        name: f.name,
        ref: f.ref,
        blocked: f.kind === 'PATH' && !!f.ref && blocked.has(f.ref),
        forbidden: f.kind === 'ZONE' && !!f.zone_id && forbidden.has(f.zone_id),
        restricted: f.kind === 'ZONE' && bundle.zones.some((z) => z.id === f.zone_id && z.is_restricted),
      },
    })),
  };
  const points: FeatureCollection = {
    type: 'FeatureCollection',
    features: [
      ...bundle.checkpoints.map((c) => ({
        type: 'Feature' as const,
        id: `cp:${c.id}`,
        geometry: { type: 'Point' as const, coordinates: [c.longitude, c.latitude] },
        properties: { kind: 'CHECKPOINT', name: `${c.code} · ${c.name}` },
      })),
      ...bundle.assets
        .filter((a) => a.latitude != null && a.longitude != null)
        .map((a) => ({
          type: 'Feature' as const,
          id: `asset:${a.id}`,
          geometry: { type: 'Point' as const, coordinates: [a.longitude!, a.latitude!] },
          properties: { kind: 'ASSET', name: `${a.code} · ${a.name}` },
        })),
    ],
  };
  return { shapes, points, blocked, forbidden, graph: (m?.route_graph ?? null) as RouteGraph | null };
}
