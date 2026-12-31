import { useMemo } from 'react';
import type { RefObject } from 'react';
import type { ScrollViewInstance } from 'react-native';

import { stops } from '@/platform/stops';
import type { StopPlaces, Stops } from '@/platform/stops';

import type { Route } from './layout';

/** The route's steps in points of a window this high. */
export function placesOf(route: Route, height: number): StopPlaces {
  const inPoints = (all: readonly number[]): number[] => all.map((at) => at * height);
  return { at: inPoints(route.stops), down: inPoints(route.down), up: inPoints(route.up) };
}

/** In the scene one flick leads to the next step and rests there; without a route the page scrolls freely. */
export function useStops(
  scroll: RefObject<ScrollViewInstance | null>,
  route: Route | null,
  height: number,
): ReturnType<Stops['useStops']> {
  const places = useMemo(() => (route === null ? null : placesOf(route, height)), [route, height]);
  return stops.useStops(scroll, places);
}
