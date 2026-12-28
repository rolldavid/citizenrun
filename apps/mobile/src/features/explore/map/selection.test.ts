import { lngLatToMercator, mapThemeTokens, mercatorBoundsToLngLat } from '@citizenrun/shared';
import type { OfficeSummary } from '@citizenrun/shared';
import { describe, expect, it, vi } from 'vitest';

import { fixtureOfficeSummary } from '@/lib/view-models/__fixtures__/civic';
import type { LngLat, LngLatBounds, MapFeature, MapHit } from '@/platform/map';

import { pointsBetween } from './camera';
import { pinSizeFor } from './expressions';
import type { PinOfficeTypes } from './expressions';
import {
  buildNeighbourRing,
  featureCentre,
  fillSelectionFrom,
  fillUnder,
  labelSelectionFrom,
  numberSelectionFrom,
  piecesOf,
  placeSelectionFrom,
  reachedBy,
  resolvePress,
  selectionForOffice,
  stepRing,
} from './selection';
import type { PinContext, PressState } from './selection';

// The motion entry loads Reanimated, which a test without a DOM cannot import; these modules read
// only its tokens, so the entry is replaced by them.
vi.mock('@/ui/motion', async () => {
  const { motion: tokens } = await import('@citizenrun/shared');
  return { motion: tokens };
});

const TYPES: PinOfficeTypes = [
  { id: 'mayor', illustration: 'mayor', level: 'local' },
  { id: 'sheriff', illustration: 'sheriff', level: 'county' },
];
/** No filter set: a pin has no count of matching offices. */
const ALL: PinContext = {
  officeTypes: TYPES,
  pins: { chosen: 'local', narrowed: false },
  matchOf: () => null,
};
function pinsOf(chosen: PinContext['pins']['chosen'], narrowed = false): Pick<PinContext, 'pins'> {
  return { pins: { chosen, narrowed } };
}
/** A filter set: the fixture count of matching offices is the feature's `match` property. */
const FILTERED: PinContext = {
  ...ALL,
  matchOf: (properties) => (typeof properties.match === 'number' ? properties.match : 0),
};
const PRESS: LngLat = [-78.64, 35.78];

type Props = MapFeature['properties'];

function pin(id: number, point: LngLat, properties: Props = {}): MapFeature {
  return {
    layerId: 'cr-pins-hit',
    sourceId: 'cr-offices',
    id,
    properties: {
      cluster: false,
      district_id: `fixture-district-${String(id)}`,
      count: 1,
      top_type: 'mayor',
      slug: `fixture-office-${String(id)}`,
      o: 2,
      ...properties,
    },
    point,
    bounds: null,
  };
}

function bubble(id: number, point: LngLat, expandZoom: number | null): MapFeature {
  return {
    layerId: 'cr-numbers',
    sourceId: 'cr-offices',
    id,
    properties: { cluster: true, count: 12, places: 4, expand_zoom: expandZoom },
    point,
    bounds: null,
  };
}

function district(
  id: number,
  bounds: LngLatBounds | null,
  layerId = 'cr-local-fill',
  properties: Props = {},
): MapFeature {
  return {
    layerId,
    sourceId: 'cr-districts-local',
    id,
    properties: {
      district_id: `fixture-district-${String(id)}`,
      name: `Fixture district ${String(id)}`,
      n: 6,
      ...properties,
    },
    point: null,
    bounds,
  };
}

function hit(features: readonly MapFeature[], lngLat: LngLat = PRESS): MapHit {
  return { point: { x: 100, y: 100 }, lngLat, features };
}

function state(change: Partial<PressState> = {}): PressState {
  return { ...ALL, selection: null, ...change };
}

const NEAR: LngLat = [-78.6401, 35.7801];
const FARTHER: LngLat = [-78.645, 35.785];

describe('resolvePress', () => {
  it('resolvePress order', () => {
    const selected = placeSelectionFrom(pin(7, NEAR), ALL);
    expect(
      resolvePress(hit([pin(8, FARTHER), pin(7, NEAR)]), state({ selection: selected })),
    ).toEqual({ kind: 'none' });

    const underPin = district(30, [-78.7, 35.7, -78.6, 35.8]);
    const pinFirst = resolvePress(hit([pin(9, NEAR), underPin]), state());
    expect(pinFirst.kind).toBe('select');
    if (pinFirst.kind === 'select') expect(pinFirst.selection.kind).toBe('place');

    expect(resolvePress(hit([bubble(2 ** 50 + 5, NEAR, 11), underPin]), state())).toEqual({
      kind: 'expand',
      point: NEAR,
      zoom: 11,
    });

    const onDistrict = resolvePress(hit([underPin]), state());
    expect(onDistrict).toEqual({
      kind: 'select',
      leastZoom: null,
      feature: underPin,
      selection: {
        kind: 'district',
        districtId: 'fixture-district-30',
        tileId: 30,
        level: 'local',
        districtKind: null,
        name: 'Fixture district 30',
        officeCount: 6,
        outline: null,
      },
    });

    const other = district(31, null, 'cr-county-fill');
    expect(resolvePress(hit([other]), state())).toEqual({ kind: 'clear' });
    expect(resolvePress(hit([]), state())).toEqual({ kind: 'clear' });
  });

  it('reads the fill layer of the chosen level', () => {
    const county = district(32, null, 'cr-county-fill');
    expect(resolvePress(hit([county]), state(pinsOf('county'))).kind).toBe('select');
    expect(resolvePress(hit([county]), state(pinsOf('local'))).kind).toBe('clear');
    const special = district(34, null, 'cr-special-fill', { kind: 'fire' });
    const outcome = resolvePress(hit([special]), state(pinsOf('special')));
    if (outcome.kind !== 'select') throw new Error('Expected a selection.');
    expect(outcome.selection).toMatchObject({ level: 'special', districtKind: 'fire' });
  });

  it('with All a press takes the smallest place drawn under it', () => {
    const all = state(pinsOf(null));
    const st = district(1, null, 'cr-state-fill', { kind: 'state' });
    const county = district(2, null, 'cr-county-fill', { kind: 'county' });
    const city = district(3, null, 'cr-local-fill', { kind: 'city' });
    const idOf = (features: readonly MapFeature[]): unknown => {
      const outcome = resolvePress(hit(features), all);
      return outcome.kind === 'select' ? [outcome.selection.tileId, outcome.selection.level] : null;
    };
    expect(idOf([st])).toEqual([1, 'state']);
    expect(idOf([st, county])).toEqual([2, 'county']);
    expect(idOf([st, county, city])).toEqual([3, 'local']);
    // A district that cannot be selected is no place, and the one round it is.
    const broken = district(4, null, 'cr-local-fill', { district_id: null });
    expect(idOf([broken, county])).toEqual([2, 'county']);
    // A congressional or a special district is not drawn, so it is not pressed.
    expect(idOf([district(5, null, 'cr-federal-fill'), district(6, null, 'cr-special-fill')])).toBe(
      null,
    );
    expect(fillUnder([st, county], 'state')).toBe(st);
  });

  it('a name on the map selects its district, of any level, before the district under it', () => {
    const under = district(30, null);
    const name: MapFeature = {
      layerId: 'cr-label-county',
      sourceId: 'cr-labels',
      id: 70,
      properties: {
        name: 'Fixture County',
        level: 'county',
        kind: 'county',
        st: 'ZZ',
        rank: 3,
        district_id: 'fixture-district-70',
      },
      point: NEAR,
      bounds: null,
    };
    expect(resolvePress(hit([name, under]), state())).toEqual({
      kind: 'select',
      leastZoom: null,
      feature: name,
      selection: {
        kind: 'district',
        districtId: 'fixture-district-70',
        tileId: 70,
        level: 'county',
        districtKind: 'county',
        name: 'Fixture County',
        officeCount: null,
        outline: null,
      },
    });
    // With its own district filled under it, the press keeps that shape for the camera and the ring.
    const itself = district(70, [-79, 35, -78, 36], 'cr-county-fill');
    const onShape = resolvePress(hit([name, itself]), state(pinsOf('county')));
    if (onShape.kind !== 'select') throw new Error('Expected a selection.');
    expect(onShape.feature).toBe(itself);
    expect(onShape.selection).toMatchObject({ tileId: 70, name: 'Fixture County' });
    // A pin still comes first.
    const withPin = resolvePress(hit([pin(9, FARTHER), name, under]), state());
    if (withPin.kind !== 'select') throw new Error('Expected a selection.');
    expect(withPin.selection.kind).toBe('place');
    // A name with no level or no district is passed over for the district under it.
    const unknown = { ...name, properties: { ...name.properties, level: 'parish' } };
    const below = resolvePress(hit([unknown, under]), state());
    if (below.kind !== 'select') throw new Error('Expected a selection.');
    expect(below.selection.tileId).toBe(30);
    expect(labelSelectionFrom(unknown)).toBeNull();
    expect(labelSelectionFrom({ ...name, id: null })).toBeNull();
    const precinct = labelSelectionFrom({
      ...name,
      layerId: 'cr-label-precinct',
      properties: { ...name.properties, level: 'special', kind: 'precinct' },
    });
    expect(precinct).toMatchObject({ level: 'special', districtKind: 'precinct' });
  });

  it('the nearest point wins', () => {
    const outcome = resolvePress(hit([pin(1, FARTHER), pin(2, NEAR)]), state());
    expect(outcome.kind).toBe('select');
    if (outcome.kind === 'select') expect(outcome.selection.tileId).toBe(2);
  });

  it('keeps the earlier, topmost feature on a tie', () => {
    const outcome = resolvePress(hit([pin(3, NEAR), pin(4, NEAR)]), state());
    if (outcome.kind !== 'select') throw new Error('Expected a selection.');
    expect(outcome.selection.tileId).toBe(3);
  });

  it('skips a feature whose selection cannot be built', () => {
    const broken = pin(5, NEAR, { top_type: null });
    const outcome = resolvePress(hit([broken, pin(6, FARTHER)]), state());
    if (outcome.kind !== 'select') throw new Error('Expected a selection.');
    expect(outcome.selection.tileId).toBe(6);
    const nameless = district(33, null, 'cr-local-fill', { district_id: null });
    expect(resolvePress(hit([nameless]), state())).toEqual({ kind: 'clear' });
  });

  it('a number that names its place selects it, with the number as its list shows it', () => {
    const number: MapFeature = {
      ...bubble(2 ** 50 + 7, NEAR, 8),
      properties: {
        cluster: true,
        count: 35,
        places: 4,
        expand_zoom: 8,
        district_id: 'fixture-district-12',
        name: 'Fixture County',
        level: 'county',
        kind: 'county',
        match: 9,
      },
    };
    const pressed = resolvePress(hit([number, district(30, null)]), state());
    expect(pressed).toEqual({
      kind: 'select',
      feature: number,
      leastZoom: 8,
      selection: {
        kind: 'district',
        districtId: 'fixture-district-12',
        tileId: null,
        level: 'county',
        districtKind: 'county',
        name: 'Fixture County',
        officeCount: 35,
        listCount: 35,
        outline: null,
      },
    });
    // Under a filter it is the number of the offices that pass it.
    expect(numberSelectionFrom(number, FILTERED.matchOf)).toMatchObject({
      officeCount: 9,
      listCount: 9,
    });
    // A level this version does not know, or no place: the press flies as it did.
    for (const change of [{ level: 'parish' }, { district_id: null }]) {
      const older = { ...number, properties: { ...number.properties, ...change } };
      expect(resolvePress(hit([older]), state())).toEqual({ kind: 'expand', point: NEAR, zoom: 8 });
    }
  });

  describe('the corner of a number, which its round disc does not reach', () => {
    const { dims } = mapThemeTokens('light');
    const under = district(31, null);
    /** Where a press `x` and `y` points beside NEAR is on the map. */
    const beside = (x: number, y: number, zoom: number): LngLat => {
      const one = pointsBetween(NEAR, [NEAR[0] + 0.001, NEAR[1] - 0.001], zoom);
      return [NEAR[0] + (x / one.x) * 0.001, NEAR[1] - (y / one.y) * 0.001];
    };
    const pressed = (
      number: MapFeature,
      [x, y]: readonly [number, number],
      zoom: number,
    ): string | undefined => {
      const all = hit([number, under], beside(x, y, zoom));
      const outcome = resolvePress(
        reachedBy(all, zoom, dims, () => null),
        state(),
      );
      return outcome.kind === 'select' ? outcome.selection.districtId : undefined;
    };
    const numberOf = (properties: Props): MapFeature => ({
      ...bubble(2 ** 50 + 8, NEAR, 8),
      properties: {
        cluster: true,
        count: 35,
        district_id: 'the number',
        level: 'county',
        kind: 'county',
        ...properties,
      },
    });
    const GROUND = 'fixture-district-31';

    it('takes no press there, and takes one on the whole disc', () => {
      for (const zoom of [4.5, 6]) {
        // The disc of two digits with its keyline and the space round it; further in, the image's.
        const reach = zoom < 5 ? dims.bubbleRadius + dims.bubbleKeyline + dims.numberGap : 18;
        const number = numberOf({});
        expect(pressed(number, [reach - 1, 0], zoom), String(zoom)).toBe('the number');
        expect(pressed(number, [0, 1 - reach], zoom), String(zoom)).toBe('the number');
        const curve = (reach - 1) * Math.SQRT1_2;
        expect(pressed(number, [curve, curve], zoom), String(zoom)).toBe('the number');
        for (const [x, y] of [
          [1, 1],
          [-1, 1],
          [1, -1],
          [-1, -1],
        ] as const) {
          const corner = [x * (reach - 2), y * (reach - 2)] as const;
          expect(pressed(number, corner, zoom), String(zoom)).toBe(GROUND);
        }
      }
    });

    it('goes by where the disc stands, and leaves the name under it to the number', () => {
      // At this zoom Oregon has its name under its number, which stands higher for it.
      const oregon = numberOf({ kind: 'state', level: 'state', st: 'OR', count: 5 });
      const reach = dims.bubbleRadius + dims.bubbleKeyline + dims.numberGap;
      const side = reach - 2;
      expect(pressed(oregon, [0, 1 - reach - dims.numberRise], 4.5)).toBe('the number');
      expect(pressed(oregon, [side, -side - dims.numberRise], 4.5)).toBe(GROUND);
      // The corners under it hold the first letters of the name.
      expect(pressed(oregon, [side, side - dims.numberRise], 4.5)).toBe('the number');
      expect(pressed(oregon, [20, 8], 4.5)).toBe('the number');
      // One that moves aside for its neighbour alone, in the far view.
      const tennessee = numberOf({ kind: 'state', level: 'state', st: 'TN', count: 5 });
      expect(pressed(tennessee, [-10 - side, side], 3.5)).toBe(GROUND);
      expect(pressed(tennessee, [-10 - side, 0], 3.5)).toBe('the number');
    });
  });

  it('gives nothing for a bubble with no expand_zoom', () => {
    expect(resolvePress(hit([bubble(2 ** 50 + 6, NEAR, null)]), state())).toEqual({
      kind: 'none',
    });
  });
});

describe('place and district selections', () => {
  it('the pieces of a district are found by its own id', () => {
    const one = district(30, [-79, 35, -78, 36]);
    const other = { ...district(31, null), id: null };
    expect(piecesOf([one, other, one], 'fixture-district-30')).toEqual([one, one]);
    expect(piecesOf([one, other], 'fixture-district-31')).toEqual([other]);
    expect(piecesOf([one], 'fixture-district-32')).toEqual([]);
  });

  it('place selection', () => {
    const one = placeSelectionFrom(pin(40, NEAR, { count: 1, slug: 'fixture-office-40' }), ALL);
    expect(one).toMatchObject({
      kind: 'place',
      officeSlug: 'fixture-office-40',
      matchCount: null,
      level: 'local',
    });
    const three = placeSelectionFrom(pin(41, NEAR, { count: 3 }), ALL);
    expect(three).toMatchObject({ officeSlug: null, officeCount: 3, matchCount: null });
    const matching = placeSelectionFrom(pin(42, NEAR, { count: 3, match: 2 }), FILTERED);
    expect(matching).toMatchObject({ officeCount: 3, matchCount: 2 });
    const absent = placeSelectionFrom(pin(43, NEAR, { count: 3 }), FILTERED);
    expect(absent).toMatchObject({ matchCount: 0 });

    // The selected pin is as large as the pin it replaces: large on the chosen level.
    const local = pin(44, NEAR);
    expect(placeSelectionFrom(local, ALL)).toMatchObject({
      level: 'local',
      sizeBucket: pinSizeFor(local.properties, TYPES, ALL.pins),
    });
    expect(placeSelectionFrom(local, ALL)).toMatchObject({ sizeBucket: 'large' });
    expect(placeSelectionFrom(local, { ...ALL, ...pinsOf('county') })).toMatchObject({
      sizeBucket: 'medium',
    });
    const county = pin(48, NEAR, { top_type: 'sheriff' });
    expect(placeSelectionFrom(county, ALL)).toMatchObject({
      level: 'county',
      sizeBucket: 'medium',
    });
    expect(placeSelectionFrom(county, { ...ALL, ...pinsOf('county') })).toMatchObject({
      level: 'county',
      sizeBucket: 'large',
    });

    // With All a pin is of its largest office's level, and no level's pins are larger.
    expect(placeSelectionFrom(county, { ...ALL, ...pinsOf(null) })).toMatchObject({
      level: 'county',
      glyphType: 'sheriff',
      sizeBucket: 'medium',
    });
    // Narrowed to a level, a place's pin is of that level even when its largest office is of another.
    expect(placeSelectionFrom(county, { ...FILTERED, ...pinsOf('local', true) })).toMatchObject({
      level: 'local',
      glyphType: null,
      sizeBucket: 'large',
    });
    expect(placeSelectionFrom(county, { ...FILTERED, ...pinsOf('county', true) })).toMatchObject({
      level: 'county',
      glyphType: 'sheriff',
      sizeBucket: 'large',
    });

    expect(placeSelectionFrom(pin(45, NEAR, { top_type: null }), ALL)).toBeNull();
    expect(placeSelectionFrom({ ...pin(46, NEAR), point: null }, ALL)).toBeNull();
    expect(placeSelectionFrom({ ...pin(47, NEAR), id: null }, ALL)).toBeNull();
  });

  it('district selection', () => {
    expect(
      fillSelectionFrom(district(50, null, 'cr-county-fill', { name: null, n: null })),
    ).toEqual({
      kind: 'district',
      districtId: 'fixture-district-50',
      tileId: 50,
      level: 'county',
      districtKind: null,
      name: null,
      officeCount: null,
      outline: null,
    });
    expect(
      fillSelectionFrom(district(52, null, 'cr-local-fill', { kind: 'township' })),
    ).toMatchObject({ districtKind: 'township' });
    expect(fillSelectionFrom({ ...district(51, null), id: null })).toBeNull();
    expect(fillSelectionFrom(pin(53, NEAR))).toBeNull();
  });

  it('featureCentre', () => {
    expect(featureCentre(pin(60, NEAR))).toEqual(NEAR);
    expect(featureCentre(district(61, [-80, 34, -78, 36]))).toEqual([-79, 35]);
    expect(featureCentre(district(62, null))).toBeNull();
  });
});

describe('neighbour ring', () => {
  it('neighbour ring', () => {
    const pressed = district(1, [-79.0, 35.0, -78.9, 35.1]);
    const pieces = [
      district(2, [-78.8, 35.0, -78.7, 35.1]),
      district(2, [-78.7, 35.0, -78.6, 35.1]),
      district(2, [-78.6, 35.05, -78.5, 35.2]),
    ];
    const far = district(3, [-77.0, 35.0, -76.9, 35.1]);
    const ring = buildNeighbourRing(pressed, [far, ...pieces, pressed], 'district');
    expect(ring.index).toBe(0);
    expect(ring.items.map((item) => item.id)).toEqual([1, 2, 3]);
    expect(ring.items[1]?.bounds).toEqual([-78.8, 35.0, -78.5, 35.2]);

    const many = Array.from({ length: 25 }, (_, i) =>
      pin(100 + i, [-78.64 + i * 0.01, 35.78] as const),
    );
    const big = buildNeighbourRing(pin(99, PRESS), many, 'place');
    expect(big.items).toHaveLength(21);
    expect(big.items[0]?.id).toBe(99);
    expect(big.items.slice(1).map((item) => item.id)).toEqual(
      Array.from({ length: 20 }, (_, i) => 100 + i),
    );

    const first = stepRing(ring, 'next');
    const second = first === null ? null : stepRing(first.ring, 'next');
    const back = second === null ? null : stepRing(second.ring, 'previous');
    expect(second?.ring.index).toBe(2);
    expect(back?.ring.index).toBe(1);
    expect(back?.feature.id).toBe(2);
    expect(stepRing(ring, 'previous')).toBeNull();
    expect(second === null ? 'missing' : stepRing(second.ring, 'next')).toBeNull();
  });

  it('drops features without a centre or an id, and breaks distance ties by id', () => {
    const pressed = pin(1, PRESS);
    const left = pin(9, [-78.65, 35.78]);
    const right = pin(8, [-78.65, 35.78]);
    const ring = buildNeighbourRing(
      pressed,
      [left, right, { ...pin(10, PRESS), id: null }, district(11, null)],
      'place',
    );
    expect(ring.items.map((item) => item.id)).toEqual([1, 8, 9]);
  });
});

describe('selectionForOffice', () => {
  const [minX, minY] = lngLatToMercator([-78.7, 35.7]);
  const [maxX, maxY] = lngLatToMercator([-78.5, 35.9]);
  const outline: NonNullable<OfficeSummary['outline']> = {
    svg: 'M0 0 L1000 0 L1000 1000 L0 1000 Z',
    bbox: [minX, minY, maxX, maxY],
  };
  const ref = {
    id: '01890000-0000-7000-8000-000000000401',
    tileId: 401,
    name: 'Fixture Ward 4',
    level: 'local' as const,
    geometryQuality: 'exact' as const,
  };

  it('selectionForOffice', () => {
    const exact = selectionForOffice(fixtureOfficeSummary({ district: ref, outline }), 7);
    expect(exact).toEqual({
      selection: {
        kind: 'district',
        districtId: ref.id,
        tileId: 401,
        level: 'local',
        districtKind: null,
        name: 'Fixture Ward 4',
        officeCount: null,
        outline: null,
      },
      cameraRequest: {
        seq: 7,
        kind: 'bounds',
        bounds: mercatorBoundsToLngLat(outline.bbox),
        maxZoom: 14,
      },
    });

    const approx = selectionForOffice(
      fixtureOfficeSummary({
        district: { ...ref, level: 'county', geometryQuality: 'county_approx' },
        outline,
      }),
      8,
    );
    expect(approx.selection).toMatchObject({ outline, level: 'county' });

    const special = selectionForOffice(
      fixtureOfficeSummary({ district: { ...ref, level: 'special' }, outline }),
      9,
    );
    expect(special.selection).toMatchObject({ outline, level: 'special' });

    const none = selectionForOffice(fixtureOfficeSummary({ district: ref, outline: null }), 10);
    expect(none.cameraRequest).toBeNull();
    expect(none.selection).toMatchObject({ outline: null });
  });
});
