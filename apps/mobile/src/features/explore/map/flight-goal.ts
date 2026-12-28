// MAP-camera: where a flight the map was asked for is going, for as long as it is on its way. Pure: no
// clock and no surface. The map says when it has sent the camera and when the camera is at rest.
import type { LngLat, MapPadding } from '@/platform/map';

import { clampZoom } from './camera';

export type FlightGoal = {
  center: LngLat;
  zoom: number;
  /** What the controls take of the view the flight ends in. */
  padding: MapPadding;
};

export type FlightGoalKeeper = {
  /** The camera has been sent to `goal`. A move that takes no time is over at once: nothing is on its way. */
  sentTo(goal: FlightGoal, durationMs: number): void;
  /** The flight has ended, was stopped by the person, or lost its map. */
  over(): void;
  current(): FlightGoal | null;
  /** The goal one level closer (1) or further (-1), within the map's limits; null with nothing on its way. */
  stepped(step: 1 | -1): FlightGoal | null;
};

export function createFlightGoal(): FlightGoalKeeper {
  let goal: FlightGoal | null = null;
  return {
    sentTo(next, durationMs) {
      goal = durationMs > 0 ? next : null;
    },
    over() {
      goal = null;
    },
    current: () => goal,
    stepped: (step) => (goal === null ? null : { ...goal, zoom: clampZoom(goal.zoom + step) }),
  };
}
