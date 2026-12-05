import React, { useEffect, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import { Compass, Globe, Layers, MapPin } from "lucide-react";
import { useAppStore } from "@/store/useAppStore";
import { useElementWidth } from "@/utils/useElementWidth";

// Kuthethoor, Mangaluru, Karnataka (~13.0055° N, 74.8255° E)
const KUTHETHOOR_CENTER: [number, number] = [74.8255, 13.0055];

const SITE_BOUNDARY_COORDS: [number, number][] = [
  [74.8212, 13.0086],
  [74.8294, 13.0088],
  [74.8306, 13.0042],
  [74.8286, 13.0018],
  [74.8218, 13.0021],
  [74.8204, 13.0055],
  [74.8212, 13.0086],
];

const SURFACE_PORTALS: Array<{ code: string; name: string; coords: [number, number] }> = [
  { code: "EX-01", name: "North Decline Portal", coords: [74.8245, 13.0074] },
  { code: "EX-02", name: "East Service Portal", coords: [74.8282, 13.0052] },
  { code: "LS-01", name: "Main Lift Headframe", coords: [74.8242, 13.0054] },
  { code: "VS-01", name: "Ventilation Stack", coords: [74.8268, 13.0054] },
];

export const SurfaceSatelliteMap: React.FC<{
  surfaceMode: boolean;
  onSetSurfaceMode: (surface: boolean) => void;
}> = ({ surfaceMode, onSetSurfaceMode }) => {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const theme = useAppStore((s) => s.theme);
  const [mapLoaded, setMapLoaded] = useState(false);
  const [tileError, setTileError] = useState(false);
  const containerWidth = useElementWidth();
  const compact = containerWidth.width > 0 && containerWidth.width < 760;

  // Keep the WebGL map sized correctly while the side panel animates open/closed
  useEffect(() => {
    mapRef.current?.resize();
  }, [containerWidth.width]);

  useEffect(() => {
    if (!mapContainerRef.current) return;

    const map = new maplibregl.Map({
      container: mapContainerRef.current,
      center: KUTHETHOOR_CENTER,
      zoom: 15.4,
      pitch: 28,
      bearing: -12,
      style: {
        version: 8,
        sources: {
          "esri-world-imagery": {
            type: "raster",
            tiles: [
              "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
            ],
            tileSize: 256,
            attribution: "Esri, Maxar, Earthstar Geographics",
          },
        },
        layers: [
          {
            id: "esri-imagery-layer",
            type: "raster",
            source: "esri-world-imagery",
            minzoom: 0,
            maxzoom: 19,
          },
        ],
      },
    });

    map.addControl(new maplibregl.NavigationControl({ showCompass: true }), "bottom-right");

    map.on("load", () => {
      setMapLoaded(true);

      map.addSource("site-boundary", {
        type: "geojson",
        data: {
          type: "Feature",
          properties: { name: "Kuthethoor Subsurface Perimeter" },
          geometry: {
            type: "Polygon",
            coordinates: [SITE_BOUNDARY_COORDS],
          },
        },
      });

      map.addLayer({
        id: "site-boundary-fill",
        type: "fill",
        source: "site-boundary",
        paint: {
          "fill-color": "#38E1F5",
          "fill-opacity": 0.11,
        },
      });

      map.addLayer({
        id: "site-boundary-glow",
        type: "line",
        source: "site-boundary",
        paint: {
          "line-color": "#38E1F5",
          "line-width": 8,
          "line-opacity": 0.25,
          "line-blur": 4,
        },
      });

      map.addLayer({
        id: "site-boundary-line",
        type: "line",
        source: "site-boundary",
        paint: {
          "line-color": "#38E1F5",
          "line-width": 2.4,
          "line-opacity": 0.95,
        },
      });

      map.addSource("surface-portals", {
        type: "geojson",
        data: {
          type: "FeatureCollection",
          features: SURFACE_PORTALS.map((p) => ({
            type: "Feature",
            properties: { code: p.code, name: p.name },
            geometry: { type: "Point", coordinates: p.coords },
          })),
        },
      });

      map.addLayer({
        id: "surface-portals-ring",
        type: "circle",
        source: "surface-portals",
        paint: {
          "circle-radius": 8,
          "circle-color": "#08111A",
          "circle-stroke-width": 2.5,
          "circle-stroke-color": "#F2B04A",
        },
      });
    });

    map.on("error", () => {
      setTileError(true);
    });

    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  const recenter = () => {
    mapRef.current?.flyTo({
      center: KUTHETHOOR_CENTER,
      zoom: 15.4,
      pitch: 28,
      bearing: -12,
      duration: 600,
    });
  };

  return (
    <div
      ref={containerWidth.ref}
      className="relative w-full h-full overflow-hidden rounded-2xl border border-border bg-[var(--bg-blueprint)]"
    >
      <div ref={mapContainerRef} className="w-full h-full" />

      {/* Top toolbar: single row, title truncates and buttons go icon-only when narrow */}
      <div className="absolute top-3 left-3 right-3 flex items-center justify-between gap-2 z-10 pointer-events-none">
        <div className="flex items-center gap-2 min-w-0 pointer-events-auto">
          <div className="glass-panel rounded-xl h-[34px] px-3 flex items-center gap-2 text-xs min-w-0">
            <Globe className="w-3.5 h-3.5 text-accent shrink-0" aria-hidden="true" />
            <span className="font-semibold text-ink truncate">Kuthethoor Surface Perimeter</span>
            {!compact && (
              <span className="font-mono text-[11px] text-muted whitespace-nowrap">
                13.0055°N 74.8255°E
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={recenter}
            aria-label="Re-center map"
            title="Re-center map"
            className="glass-panel rounded-xl h-[34px] px-2.5 text-xs font-medium text-ink hover:border-border-strong inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Compass className="w-3.5 h-3.5 text-accent" aria-hidden="true" />
            {!compact && <span>Re-center</span>}
          </button>
        </div>

        <div
          role="group"
          aria-label="View mode toggle"
          className="glass-panel rounded-xl p-1 flex items-center gap-0.5 pointer-events-auto shrink-0"
        >
          <button
            type="button"
            onClick={() => onSetSurfaceMode(false)}
            aria-pressed={!surfaceMode}
            aria-label="Underground view"
            title="Underground view"
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium whitespace-nowrap transition-colors duration-150 ${
              !surfaceMode
                ? "bg-accent text-[#06111A] shadow-sm"
                : "text-muted hover:text-ink"
            }`}
          >
            <Layers className="w-3.5 h-3.5" aria-hidden="true" />
            {!compact && <span>Underground</span>}
          </button>
          <button
            type="button"
            onClick={() => onSetSurfaceMode(true)}
            aria-pressed={surfaceMode}
            aria-label="Surface view"
            title="Surface view"
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium whitespace-nowrap transition-colors duration-150 ${
              surfaceMode
                ? "bg-accent text-[#06111A] shadow-sm"
                : "text-muted hover:text-ink"
            }`}
          >
            <Globe className="w-3.5 h-3.5" aria-hidden="true" />
            {!compact && <span>Surface</span>}
          </button>
        </div>
      </div>

      {/* Portal Legend */}
      <div className="absolute bottom-3 left-3 glass-panel rounded-xl p-2.5 z-10 space-y-1">
        <div className="text-[10px] font-mono uppercase tracking-wider text-muted">
          Surface Access Points
        </div>
        <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
          {SURFACE_PORTALS.map((p) => (
            <div key={p.code} className="flex items-center gap-1.5">
              <MapPin className="w-3 h-3 text-[var(--accent-amber)] shrink-0" aria-hidden="true" />
              <span className="font-mono text-[11px] text-ink">{p.code}</span>
              <span className="text-[11px] text-muted truncate">{p.name}</span>
            </div>
          ))}
        </div>
      </div>

      {!mapLoaded && (
        <div className="absolute inset-0 flex items-center justify-center bg-[var(--bg-blueprint)]/80 pointer-events-none">
          <span className="text-xs font-mono text-muted">Loading Esri World Imagery...</span>
        </div>
      )}

      {tileError && (
        <div
          className={`absolute top-14 left-3 glass-panel rounded-lg px-3 py-1.5 text-xs ${
            theme === "dark" ? "text-[var(--accent-amber)]" : "text-[#9A5B00]"
          }`}
        >
          Satellite imagery offline — displaying coordinate boundary overlay
        </div>
      )}
    </div>
  );
};
