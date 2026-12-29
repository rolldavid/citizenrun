import { describe, expect, it } from 'vitest';

import { createFlightGoal } from './flight-goal';
import type { FlightGoal } from './flight-goal';
import { MAX_ZOOM, MIN_ZOOM } from './map-constants';

const PLACE: FlightGoal = {
  center: [-78.9, 36],
  zoom: 10,
  padding: { top: 60, right: 8, bottom: 40, left: 8 },
};
const FLIGHT_MS = 1200;

describe('createFlightGoal', () => {
  it('knows of no goal before the camera is sent anywhere', () => {
    const goal = createFlightGoal();
    expect(goal.current()).toBeNull();
    expect(goal.stepped(1)).toBeNull();
  });

  it('steps from where the flight is going, and keeps the place and the room of the controls', () => {
    const goal = createFlightGoal();
    goal.sentTo(PLACE, FLIGHT_MS);
    expect(goal.current()).toEqual(PLACE);
    expect(goal.stepped(1)).toEqual({ ...PLACE, zoom: 11 });
    expect(goal.stepped(-1)).toEqual({ ...PLACE, zoom: 9 });
    // Asking moves nothing.
    expect(goal.current()).toEqual(PLACE);
  });

  it('adds several steps up as the camera is sent on with each', () => {
    const goal = createFlightGoal();
    goal.sentTo(PLACE, FLIGHT_MS);
    for (const step of [1, 1, 1, -1] as const) {
      const next = goal.stepped(step);
      if (next !== null) goal.sentTo(next, FLIGHT_MS);
    }
    expect(goal.current()).toEqual({ ...PLACE, zoom: 12 });
  });

  it("stays within the map's limits", () => {
    const goal = createFlightGoal();
    goal.sentTo({ ...PLACE, zoom: MAX_ZOOM - 0.4 }, FLIGHT_MS);
    expect(goal.stepped(1)?.zoom).toBe(MAX_ZOOM);
    goal.sentTo({ ...PLACE, zoom: MIN_ZOOM + 0.4 }, FLIGHT_MS);
    expect(goal.stepped(-1)?.zoom).toBe(MIN_ZOOM);
  });

  it('goes out to the whole country where the map does, and from it to the numbers', () => {
    const goal = createFlightGoal();
    goal.sentTo({ ...PLACE, zoom: 3.6 }, FLIGHT_MS);
    expect(goal.stepped(-1, 2.2)?.zoom).toBe(2.2);
    goal.sentTo({ ...PLACE, zoom: 2.2 }, FLIGHT_MS);
    expect(goal.stepped(1, 2.2)?.zoom).toBe(3.2);
  });

  it('holds the newest goal alone', () => {
    const goal = createFlightGoal();
    goal.sentTo(PLACE, FLIGHT_MS);
    goal.sentTo({ ...PLACE, center: [-120, 47], zoom: 6 }, FLIGHT_MS);
    expect(goal.stepped(1)).toEqual({ ...PLACE, center: [-120, 47], zoom: 7 });
  });

  it('remembers nothing once the flight is over, or of a move that takes no time', () => {
    const goal = createFlightGoal();
    goal.sentTo(PLACE, FLIGHT_MS);
    goal.over();
    expect(goal.current()).toBeNull();
    goal.sentTo(PLACE, FLIGHT_MS);
    goal.sentTo(PLACE, 0);
    expect(goal.stepped(1)).toBeNull();
  });
});
