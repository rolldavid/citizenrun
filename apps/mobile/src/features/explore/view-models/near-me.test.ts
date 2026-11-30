import type { LngLatBounds } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import { nearMeDecision } from './near-me';

const HOME: LngLatBounds = [-80.1, 35.4, -79.9, 35.6];
const LOWER48 = ['lower48'] as const;

describe('nearMeDecision', () => {
  it('fails blocked with the home box when the permission is blocked', () => {
    expect(nearMeDecision({ kind: 'permission', state: 'blocked' }, LOWER48, HOME)).toEqual({
      kind: 'fail',
      failure: 'blocked',
      fallback: HOME,
    });
  });

  it('fails denied when the permission is still not given after asking', () => {
    expect(nearMeDecision({ kind: 'permission', state: 'undetermined' }, LOWER48, HOME)).toEqual({
      kind: 'fail',
      failure: 'denied',
      fallback: HOME,
    });
    expect(nearMeDecision({ kind: 'permission', state: 'denied' }, LOWER48, HOME)).toMatchObject({
      failure: 'denied',
    });
    expect(
      nearMeDecision({ kind: 'permission', state: 'unsupported' }, LOWER48, HOME),
    ).toMatchObject({ failure: 'failed', fallback: HOME });
    expect(nearMeDecision({ kind: 'denied', state: 'blocked' }, LOWER48, HOME)).toEqual({
      kind: 'fail',
      failure: 'blocked',
      fallback: HOME,
    });
  });

  it('tells services off from other failures', () => {
    expect(
      nearMeDecision({ kind: 'unavailable', code: 'location.services_off' }, LOWER48, HOME),
    ).toEqual({ kind: 'fail', failure: 'services_off', fallback: HOME });
    expect(
      nearMeDecision({ kind: 'unavailable', code: 'location.timeout' }, LOWER48, HOME),
    ).toEqual({ kind: 'fail', failure: 'failed', fallback: HOME });
  });

  it('flies to a point in a covered area, written [lng, lat]', () => {
    // Raleigh
    expect(
      nearMeDecision(
        { kind: 'position', lat: 35.78, lng: -78.64, precision: 'exact' },
        LOWER48,
        HOME,
      ),
    ).toEqual({ kind: 'fly', point: [-78.64, 35.78] });
  });

  it('fails outside the country with no fallback', () => {
    // The mid Atlantic
    expect(
      nearMeDecision({ kind: 'position', lat: 30, lng: -40, precision: 'approx' }, LOWER48, HOME),
    ).toEqual({ kind: 'fail', failure: 'outside_us', fallback: null });
  });

  it('fails in an area not covered yet with no fallback', () => {
    // Honolulu
    expect(
      nearMeDecision(
        { kind: 'position', lat: 21.31, lng: -157.86, precision: 'exact' },
        LOWER48,
        HOME,
      ),
    ).toEqual({ kind: 'fail', failure: 'not_covered', fallback: null });
  });

  it('has no fallback for any failure without a home area', () => {
    const inputs = [
      { kind: 'permission', state: 'blocked' },
      { kind: 'permission', state: 'denied' },
      { kind: 'denied', state: 'denied' },
      { kind: 'unavailable', code: 'location.services_off' },
      { kind: 'unavailable', code: 'location.unavailable' },
    ] as const;
    for (const input of inputs) {
      expect(nearMeDecision(input, LOWER48, null)).toMatchObject({ kind: 'fail', fallback: null });
    }
  });
});
