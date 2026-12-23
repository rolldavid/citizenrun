// MAP-district-reveal: which of a person's districts the reveal draws, in what order, and how many
// of them are drawn so far. Pure but for the hook and the pin; the districts stay in memory and
// nothing here is stored or logged.
import { mercatorBoundsToLngLat, outlineBoxArea } from '@citizenrun/shared';
import type { Level } from '@citizenrun/shared';
import { createContext, createElement, useContext, useEffect, useMemo, useState } from 'react';
import type { JSX, ReactNode } from 'react';

import type { LngLatBounds, MapPadding } from '@/platform/map';
import { motion } from '@/ui/motion';
import { space } from '@/ui/tokens';

import { unionBounds } from './camera';
import { AUTO_MAX_ZOOM } from './map-constants';
import type { MapViewerDistrict } from './office-map.types';

export type DistrictReveal = {
  /** The districts to draw, smallest first. */
  order: readonly MapViewerDistrict[];
  /** How many of them are drawn: 0 to order.length. */
  shown: number;
  /** True when shown === order.length. */
  done: boolean;
  /** The camera's duration per step; 0 jumps. */
  stepMs: number;
};

/** Where two districts of the same size fall: the level closest to home first. */
const LEVEL_ORDER: readonly Level[] = ['local', 'county', 'special', 'state', 'federal'];

/** Code-unit order, so the result is the same in every locale. */
function compareNames(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/** Exact districts with an outline, smallest first (outlineBoxArea); ties by level local, county, special, state, federal, then name. */
export function revealOrder(districts: readonly MapViewerDistrict[]): MapViewerDistrict[] {
  return districts
    .flatMap((district) =>
      // An approximate district is never drawn as a person's own.
      district.exact && district.outline !== null
        ? [{ district, area: outlineBoxArea(district.outline.bbox) }]
        : [],
    )
    .sort(
      (a, b) =>
        a.area - b.area ||
        LEVEL_ORDER.indexOf(a.district.level) - LEVEL_ORDER.indexOf(b.district.level) ||
        compareNames(a.district.name, b.district.name),
    )
    .map(({ district }) => district);
}

/** MAP-district-reveal: every district at once, no camera step. */
export function revealState(districts: readonly MapViewerDistrict[]): DistrictReveal {
  const order = revealOrder(districts);
  return { order, shown: order.length, done: true, stepMs: 0 };
}

/** The room kept around the outlines on every side. */
export const REVEAL_PADDING: MapPadding = {
  top: space.x6,
  right: space.x6,
  bottom: space.x6,
  left: space.x6,
};

/** The union, in degrees, of the outline bounds of the first `count` districts of `order`; null when count < 1 or order is empty. */
export function revealBounds(
  order: readonly MapViewerDistrict[],
  count: number,
): LngLatBounds | null {
  if (count < 1) return null;
  return unionBounds(
    order
      .slice(0, count)
      .flatMap((district) =>
        district.outline === null ? [] : [mercatorBoundsToLngLat(district.outline.bbox)],
      ),
  );
}

/** The camera move of one step: fit the districts drawn so far, never above AUTO_MAX_ZOOM (INV-48); null when nothing is drawn. */
export function revealFit(
  order: readonly MapViewerDistrict[],
  shown: number,
  stepMs: number,
): {
  bounds: LngLatBounds;
  opts: { durationMs: number; padding: MapPadding; maxZoom: number };
} | null {
  const bounds = revealBounds(order, shown);
  if (bounds === null) return null;
  // INV-48
  return { bounds, opts: { durationMs: stepMs, padding: REVEAL_PADDING, maxZoom: AUTO_MAX_ZOOM } };
}

/** The step a fixture holds the reveal at; null in the app. */
const DistrictRevealPinContext = createContext<number | null>(null);

/** Development fixtures only: freezes every useDistrictReveal below it at `shown` districts. The app never mounts it. */
export function DistrictRevealPin(props: { shown: number; children: ReactNode }): JSX.Element {
  return createElement(DistrictRevealPinContext.Provider, { value: props.shown }, props.children);
}

/**
 * MAP-district-reveal-sequence. Without `sequence`, every district at once. With it, nothing until
 * `ready`, then one district every motion.duration.revealStep, smallest first. A map that is not
 * ready within motion.duration.cameraFly, and a `sequence` that is or turns false, give every
 * district at once for the rest of the hook's life: what has been drawn is never taken back, and a
 * sequence never starts after it. The interval alone paces the steps; no step waits for the camera.
 */
export function useDistrictReveal(
  districts: readonly MapViewerDistrict[],
  sequence: boolean,
  ready: boolean,
): DistrictReveal {
  const pin = useContext(DistrictRevealPinContext);
  const order = useMemo(() => revealOrder(districts), [districts]);
  const total = order.length;
  // The reveal is the hook's to pace: there is something to draw and no fixture holds the step.
  const live = pin === null && total > 0;
  /** True once every district has been drawn at once: for good. */
  const [fallen, setFallen] = useState(false);
  const [started, setStarted] = useState(false);
  /** How many steps the interval has counted since the first district was drawn. */
  const [steps, setSteps] = useState(0);

  // State that follows the arguments is set while rendering, so no frame shows the step before.
  if (live && !sequence && !fallen) setFallen(true);
  const waiting = live && sequence && !fallen && !started;
  if (waiting && ready) setStarted(true);
  const running = live && sequence && !fallen && started;

  // The ready deadline: counted from the first run that waits, and cleared when the wait ends.
  useEffect(() => {
    if (!waiting) return undefined;
    const deadline = setTimeout(() => {
      setFallen(true);
    }, motion.duration.cameraFly);
    return () => {
      clearTimeout(deadline);
    };
  }, [waiting]);

  // The first district is drawn when the map is ready; the interval draws each one after it.
  useEffect(() => {
    if (!running || total < 2) return undefined;
    let drawn = 1;
    const interval = setInterval(() => {
      drawn += 1;
      setSteps(drawn - 1);
      if (drawn >= total) clearInterval(interval);
    }, motion.duration.revealStep);
    return () => {
      clearInterval(interval);
    };
  }, [running, total]);

  return useMemo(() => {
    if (pin !== null) {
      return { order, shown: Math.min(Math.max(pin, 0), total), done: pin >= total, stepMs: 0 };
    }
    if (!sequence || fallen || total === 0) {
      return { order, shown: total, done: true, stepMs: 0 };
    }
    const shown = started ? Math.min(steps + 1, total) : 0;
    return { order, shown, done: shown === total, stepMs: motion.duration.sheet };
  }, [pin, order, total, sequence, fallen, started, steps]);
}
