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
  /** True once the camera belongs on the person's own districts: the last frame (D-1100). */
  settled: boolean;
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
  return { order, shown: order.length, done: true, settled: true, stepMs: 0 };
}

/** How far the edges of two outlines of one shape may lie apart, as a share of its size: outlines are drawn on a coarse grid. */
const SAME_EDGE = 0.01;

type Box = NonNullable<MapViewerDistrict['outline']>['bbox'];

/** How far each edge of `inner` lies inside `outer`, as a share of `outer`; negative outside it. */
function insets(outer: Box, inner: Box): number[] {
  const width = outer[2] - outer[0];
  const height = outer[3] - outer[1];
  return [
    (inner[0] - outer[0]) / width,
    (inner[1] - outer[1]) / height,
    (outer[2] - inner[2]) / width,
    (outer[3] - inner[3]) / height,
  ];
}

/**
 * The districts of `order` that cover the whole state, by id: the state itself, and any district of
 * its shape, such as a state's only congressional district. A district does not say so itself: the
 * state is the largest of the state level, and holds every district but a federal one.
 */
export function statewideIds(order: readonly MapViewerDistrict[]): ReadonlySet<string> {
  const boxes = order.flatMap((district) =>
    district.outline === null ? [] : [{ district, box: district.outline.bbox }],
  );
  const state = boxes.findLast(({ district }) => district.level === 'state');
  if (
    state === undefined ||
    !boxes.every(
      ({ district, box }) =>
        district.level === 'federal' ||
        insets(state.box, box).every((inset) => inset >= -SAME_EDGE),
    )
  ) {
    return new Set();
  }
  return new Set(
    boxes
      .filter(({ box }) => insets(state.box, box).every((inset) => Math.abs(inset) <= SAME_EDGE))
      .map(({ district }) => district.districtId),
  );
}

/** The districts the last frame holds: all but the statewide ones, or every one where all are. */
export function homeDistricts(order: readonly MapViewerDistrict[]): readonly MapViewerDistrict[] {
  const statewide = statewideIds(order);
  if (statewide.size === 0) return order;
  const own = order.filter((district) => !statewide.has(district.districtId));
  return own.length === 0 ? order : own;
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

/** Where the camera stands: on the districts drawn so far, and once settled on the person's own. */
export function revealTarget(
  order: readonly MapViewerDistrict[],
  shown: number,
  settled: boolean,
): LngLatBounds | null {
  if (!settled) return revealBounds(order, shown);
  const own = homeDistricts(order);
  return revealBounds(own, own.length);
}

/** The camera move of one step: fit its target, never above AUTO_MAX_ZOOM (INV-48); null when nothing is drawn. */
export function revealFit(
  order: readonly MapViewerDistrict[],
  shown: number,
  settled: boolean,
  stepMs: number,
): {
  bounds: LngLatBounds;
  opts: { durationMs: number; padding: MapPadding; maxZoom: number };
} | null {
  const bounds = revealTarget(order, shown, settled);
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
 * `ready`, then one district every motion.duration.revealStep, smallest first. Where a district covers
 * the whole state and others do not, one move more settles on those others (D-1100); the steps before
 * it are shorter by as much, so the reveal lasts no longer than one step a district. A map that is not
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
  const settles = useMemo(() => homeDistricts(order).length < total, [order, total]);
  const pace = settles
    ? Math.floor((motion.duration.revealStep * (total - 1)) / total)
    : motion.duration.revealStep;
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
      if (drawn >= total + (settles ? 1 : 0)) clearInterval(interval);
    }, pace);
    return () => {
      clearInterval(interval);
    };
  }, [running, total, settles, pace]);

  return useMemo(() => {
    if (pin !== null) {
      const done = pin >= total;
      return { order, shown: Math.min(Math.max(pin, 0), total), done, settled: done, stepMs: 0 };
    }
    if (!sequence || fallen || total === 0) {
      return { order, shown: total, done: true, settled: true, stepMs: 0 };
    }
    const shown = started ? Math.min(steps + 1, total) : 0;
    const done = shown === total;
    const settled = done && (!settles || steps >= total);
    // Each step out ends before the next begins; the move that settles takes the whole of a sheet's.
    const stepMs = settles && !settled ? pace : motion.duration.sheet;
    return { order, shown, done, settled, stepMs };
  }, [pin, order, total, sequence, fallen, started, steps, settles, pace]);
}
