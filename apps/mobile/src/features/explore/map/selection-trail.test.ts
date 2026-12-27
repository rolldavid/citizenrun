import { describe, expect, it } from 'vitest';

import type { MapSelection, MapViewport } from './office-map.types';
import { NO_TRAIL, backTo, trailAfter } from './selection-trail';
import type { Trail } from './selection-trail';

function place(kind: string | null, name: string): MapSelection {
  return {
    kind: 'district',
    districtId: `fixture-${name}`,
    tileId: null,
    level: 'local',
    districtKind: kind,
    name,
    officeCount: null,
    outline: null,
  };
}

const PIN: MapSelection = {
  kind: 'place',
  districtId: 'fixture-pin',
  tileId: 4,
  point: [-80, 35.5],
  officeCount: 1,
  matchCount: null,
  officeSlug: null,
  glyphType: null,
  level: 'local',
  sizeBucket: 'medium',
};
const view = (zoom: number): MapViewport => ({ bounds: [-90, 30, -80, 40], zoom, area: 'lower48' });

const STATE = place('state', 'State');
const OTHER_STATE = place('state', 'Other state');
const COUNTY = place('county', 'County');
const CITY = place('city', 'City');

/** Chooses the places in turn, each from a view one zoom closer. */
function choose(...selections: readonly MapSelection[]): Trail {
  let trail = NO_TRAIL;
  let now: MapSelection | null = null;
  selections.forEach((next, index) => {
    trail = trailAfter(trail, { selection: now, view: view(3 + index), toldUnder: null }, next);
    now = next;
  });
  return trail;
}

describe('the way back', () => {
  it('leads from the first place to the map as it was', () => {
    expect(choose(STATE)).toEqual([{ selection: null, view: view(3), toldUnder: null }]);
    expect(backTo(choose(STATE))).toBeNull();
    expect(backTo(NO_TRAIL)).toBeNull();
  });

  it('leads one place up at a time', () => {
    const trail = choose(STATE, COUNTY, CITY);
    expect(trail.map((step) => step.selection)).toEqual([null, STATE, COUNTY]);
    expect(trail.map((step) => step.view?.zoom)).toEqual([3, 4, 5]);
    expect(backTo(trail)).toBe('County');
    expect(backTo(trail.slice(0, -1))).toBe('State');
  });

  it('a pin and a district with no kind lie in any place', () => {
    expect(backTo(choose(STATE, PIN))).toBe('State');
    expect(backTo(choose(CITY, place(null, 'Ward')))).toBe('City');
    // Nothing is known to lie in them, so nothing leads back to them.
    expect(choose(STATE, PIN, place(null, 'Ward')).map((step) => step.selection)).toEqual([
      null,
      STATE,
    ]);
  });

  it('a place of the same size takes the last one’s place, and a larger one shortens the way', () => {
    expect(backTo(choose(STATE, COUNTY, place('county', 'Next county')))).toBe('State');
    expect(choose(STATE, COUNTY, OTHER_STATE)).toEqual([
      { selection: null, view: view(3), toldUnder: null },
    ]);
    expect(choose(STATE, OTHER_STATE)).toEqual([
      { selection: null, view: view(3), toldUnder: null },
    ]);
  });

  it('the same place again changes nothing', () => {
    const trail = choose(STATE, COUNTY);
    expect(trailAfter(trail, { selection: COUNTY, view: view(9), toldUnder: null }, COUNTY)).toBe(
      trail,
    );
  });
});
