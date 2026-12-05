/**
 * EXPERIMENTAL, off by default: a position estimate from steps and compass heading, starting at the
 * last checkpoint scan. Heading is unreliable near steel pipework and structures, and errors grow with
 * every step, so it is never sent to the server, never attached to a record, and always labelled.
 * It has not been calibrated by field trials.
 */
import * as Location from 'expo-location';
import { Pedometer } from 'expo-sensors';
import { useEffect, useRef, useState } from 'react';

import { pdrStep, pdrUncertaintyM, PDR_STEP_LENGTH_M, type Fix } from '@/domain/geo';

export type StepEstimate =
  | { state: 'off' }
  | { state: 'unavailable'; message: string }
  | { state: 'running'; fix: Fix; steps: number; walkedM: number };

export function useStepEstimate(start: Fix | null, enabled: boolean): StepEstimate {
  const [estimate, setEstimate] = useState<StepEstimate>({ state: 'off' });
  const heading = useRef<number | null>(null);
  const active = enabled && !!start && start.source === 'CHECKPOINT';

  useEffect(() => {
    if (!active || !start) return;
    let cancelled = false;
    let stepSub: { remove: () => void } | null = null;
    let headingSub: { remove: () => void } | null = null;
    let pos: [number, number] = [start.longitude, start.latitude];
    let lastSteps = 0;

    (async () => {
      if (!(await Pedometer.isAvailableAsync())) {
        setEstimate({ state: 'unavailable', message: 'This phone has no step counter.' });
        return;
      }
      if ((await Pedometer.requestPermissionsAsync()).status !== 'granted') {
        setEstimate({ state: 'unavailable', message: 'Permission to count steps was not given.' });
        return;
      }
      if ((await Location.requestForegroundPermissionsAsync()).status !== 'granted') {
        setEstimate({ state: 'unavailable', message: 'The compass needs the location permission.' });
        return;
      }
      if (cancelled) return;
      headingSub = await Location.watchHeadingAsync((h) => {
        // accuracy 0 means the compass is unreliable (e.g. near steel); steps are then not applied.
        heading.current = h.accuracy > 0 ? h.magHeading : null;
      });
      if (cancelled) {
        headingSub.remove(); // the screen closed while the compass was starting
        return;
      }
      setEstimate({ state: 'running', fix: { ...start, source: 'PDR' }, steps: 0, walkedM: 0 });
      stepSub = Pedometer.watchStepCount(({ steps }) => {
        const delta = steps - lastSteps;
        lastSteps = steps;
        if (delta <= 0 || heading.current === null) return;
        pos = pdrStep(pos, delta, heading.current);
        const walkedM = steps * PDR_STEP_LENGTH_M;
        setEstimate({
          state: 'running',
          steps,
          walkedM,
          fix: {
            source: 'PDR',
            longitude: pos[0],
            latitude: pos[1],
            accuracyM: pdrUncertaintyM(start.accuracyM, walkedM),
            recordedAt: new Date().toISOString(),
            label: `Estimated from ${steps} steps since ${start.label ?? 'the last checkpoint'}`,
          },
        });
      });
    })().catch(() => setEstimate({ state: 'unavailable', message: 'The step counter or compass could not be started.' }));

    return () => {
      cancelled = true;
      stepSub?.remove();
      headingSub?.remove();
      setEstimate({ state: 'off' });
    };
  }, [active, start]);

  return active ? estimate : { state: 'off' };
}
