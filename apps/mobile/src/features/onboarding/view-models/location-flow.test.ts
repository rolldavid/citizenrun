import type { GeoSuggestion, LocationResult } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import type { ApiFailure, Outcome } from '@/lib/view-models/query';

import { canSuggest, deviceFailureOf, locationAnswerOf, suggestionItemsOf } from './location-flow';

function resultWith(overrides: Partial<LocationResult>): LocationResult {
  return {
    outcome: 'matched',
    territory: null,
    districts: [],
    exactDistrictCount: 0,
    officeCount: 0,
    me: fixtureMe({ onboardingStep: 'done' }),
    ...overrides,
  };
}

function refused(
  status: number,
  code: Extract<ApiFailure, { kind: 'api' }>['code'],
  retryAfterSeconds: number | null = null,
): Outcome<LocationResult> {
  return { ok: false, failure: { kind: 'api', code, status, fields: {}, retryAfterSeconds } };
}

function suggestion(index: number): GeoSuggestion {
  return {
    label: `${String(index)} Fixture Street, Fixture City, ZZ 00001`,
    lat: 10 + index,
    lng: -20 - index,
    precision: index === 4 ? 'approx' : 'exact',
    kind: index === 4 ? 'zip' : 'address',
  };
}

describe('canSuggest', () => {
  it('asks for suggestions from three characters', () => {
    expect(canSuggest('ab')).toBe(false);
    expect(canSuggest('  ab  ')).toBe(false);
    expect(canSuggest(' abc ')).toBe(true);
    expect(canSuggest('a'.repeat(100))).toBe(true);
    expect(canSuggest('a'.repeat(101))).toBe(false);
  });
});

describe('deviceFailureOf', () => {
  it('maps every device outcome', () => {
    expect(deviceFailureOf({ kind: 'denied', state: 'denied' })).toBe('denied');
    expect(deviceFailureOf({ kind: 'denied', state: 'blocked' })).toBe('blocked');
    expect(deviceFailureOf({ kind: 'unavailable', code: 'location.services_off' })).toBe(
      'services_off',
    );
    expect(deviceFailureOf({ kind: 'unavailable', code: 'location.timeout' })).toBe('failed');
    expect(deviceFailureOf({ kind: 'unavailable', code: 'location.unavailable' })).toBe('failed');
    expect(deviceFailureOf({ kind: 'position', lat: 1, lng: 2, precision: 'exact' })).toBeNull();
  });

  it('maps a refused permission', () => {
    expect(deviceFailureOf({ kind: 'permission', state: 'blocked' })).toBe('blocked');
    expect(deviceFailureOf({ kind: 'permission', state: 'denied' })).toBe('denied');
    expect(deviceFailureOf({ kind: 'permission', state: 'undetermined' })).toBe('denied');
    expect(deviceFailureOf({ kind: 'permission', state: 'unsupported' })).toBe('failed');
    expect(deviceFailureOf({ kind: 'permission', state: 'granted' })).toBeNull();
    expect(deviceFailureOf({ kind: 'permission', state: 'limited' })).toBeNull();
  });
});

describe('suggestionItemsOf', () => {
  it('keeps points out of the items', () => {
    const items = [0, 1, 2, 3, 4, 5, 6].map(suggestion);
    const { items: rows, points } = suggestionItemsOf({
      items,
      nextCursor: null,
      attribution: 'geoapify',
    });

    expect(rows.map((row) => row.id)).toEqual(['s0', 's1', 's2', 's3', 's4']);
    for (const row of rows) {
      expect(Object.keys(row).sort()).toEqual(['id', 'kind', 'label']);
    }
    expect(rows[4]).toEqual({ id: 's4', label: suggestion(4).label, kind: 'zip' });
    expect(points.size).toBe(5);
    expect(points.get('s2')).toEqual({ lat: 12, lng: -22, precision: 'exact' });
    expect(points.get('s4')).toEqual({ lat: 14, lng: -24, precision: 'approx' });
  });
});

describe('locationAnswerOf', () => {
  it('maps every answer of E-ME-13', () => {
    const matched = resultWith({});
    expect(locationAnswerOf({ ok: true, value: matched })).toEqual({
      kind: 'matched',
      result: matched,
    });

    const uncovered = resultWith({ outcome: 'not_covered_yet', territory: 'GU' });
    expect(locationAnswerOf({ ok: true, value: uncovered })).toEqual({
      kind: 'notCoveredYet',
      result: uncovered,
      territory: 'GU',
    });

    expect(locationAnswerOf(refused(403, 'unavailable_in_state'))).toEqual({
      kind: 'stateUnavailable',
    });
    expect(locationAnswerOf(refused(422, 'age_signal_required'))).toEqual({
      kind: 'ageSignalRequired',
    });
    for (const [status, code] of [
      [422, 'need_street_address'],
      [422, 'address_not_found'],
      [422, 'outside_us'],
      [503, 'geocoder_unavailable'],
    ] as const) {
      expect(locationAnswerOf(refused(status, code))).toEqual({
        kind: 'refused',
        code,
        retryAfterSeconds: null,
      });
    }
    expect(locationAnswerOf(refused(429, 'rate_limited', 120))).toEqual({
      kind: 'refused',
      code: 'rate_limited',
      retryAfterSeconds: 120,
    });
    expect(locationAnswerOf({ ok: false, failure: { kind: 'network' } })).toEqual({
      kind: 'refused',
      code: 'generic',
      retryAfterSeconds: null,
    });
  });

  it('shows anything else as the generic refusal', () => {
    const generic = { kind: 'refused', code: 'generic', retryAfterSeconds: null };
    expect(locationAnswerOf({ ok: false, failure: { kind: 'aborted' } })).toEqual(generic);
    expect(locationAnswerOf(refused(400, 'invalid_request'))).toEqual(generic);
    expect(locationAnswerOf(refused(500, 'internal'))).toEqual(generic);
    // A not_covered_yet answer with no territory is a broken answer
    expect(
      locationAnswerOf({
        ok: true,
        value: resultWith({ outcome: 'not_covered_yet', territory: null }),
      }),
    ).toEqual(generic);
  });
});
