# NAVI-ADMIN

Subsurface worker telemetry and control-room dashboard for industrial tunnel and cavern operations at Kuthethoor, Mangaluru, Karnataka.

## Tech Stack

- **UI & Routing**: React 18, TypeScript, Tailwind CSS, Framer Motion, React Router, Zustand, Lucide Icons
- **3D Subsurface Blueprint**: Three.js with React Three Fiber (`@react-three/fiber` + `@react-three/drei`) featuring 3-stage LOD (Far / Mid / Close), instanced worker dots, level fade filtering (`L1` / `L2` / `L3`), and smooth fly-to camera focus
- **Surface Map**: MapLibre GL JS with Esri World Imagery satellite tiles centered on Kuthethoor (`13.0055° N, 74.8255° E`)
- **Charts**: Recharts

## Running Locally

```bash
npm install
npm run dev
```

Open `http://localhost:5173` in your browser.

## Production Build

```bash
npm run build
npm run preview
```

## Project Structure

- `src/data/tunnelGraph.ts`: 3-level fictional underground tunnel graph (Levels 380 / 420 / 460, junctions, chambers, spiral ramp, vertical shafts, exits, assembly points, medical bays) and Dijkstra shortest-path routing
- `src/simulation/engine.ts`: Real-time 1 Hz simulation engine emitting live worker positions, smart-tag telemetry, alerts, and broadcast delivery receipts
- `src/components/blueprint/`: 3D underground blueprint and rotating login wireframe
- `src/components/map/`: Kuthethoor surface satellite view
- `src/components/alerts/`: Priority SOS banner and incident response modal
- `src/pages/`: Login, Overview, Workers, Analytics, Zones, Alerts, Broadcast, Reports, Settings
