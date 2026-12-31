import { describe, expect, it, vi } from 'vitest';

import * as locationFixtures from './settings-location.fixtures';

// The onboarding fixtures entry also exports its screens' fixtures, which do not load outside a
// browser environment; this file reads only its two fixture constants.
vi.mock(
  '@/features/onboarding/fixtures',
  () => import('@/features/onboarding/view-models/__fixtures__/location'),
);

function namesOf(module: object): string[] {
  return Object.keys(module).sort();
}

describe('the location settings fixtures', () => {
  it('are the states of the screen', () => {
    expect(namesOf(locationFixtures)).toEqual(
      [
        'locationIdle',
        'locationNoDevice',
        'locationAsking',
        'locationLocating',
        'locationDenied',
        'locationBlocked',
        'locationBlockedWeb',
        'locationServicesOff',
        'locationFailed',
        'locationSuggestionsLoading',
        'locationSuggestions',
        'locationSuggestionsNone',
        'locationSending',
        'locationNeedStreet',
        'locationNotFound',
        'locationUsOnly',
        'locationLookupDown',
        'locationNotCovered',
        'locationAgeSignal',
        'locationRateLimited',
        'locationStateUnavailable',
        'settingsLocationSet',
        'settingsLocationApprox',
        'settingsLocationNeedsConfirmation',
        'settingsLocationSaved',
        'settingsLocationSavedZip',
        'settingsLocationLongText',
        'settingsLocationRemoveSending',
        'settingsLocationRemoved',
        'settingsLocationLoading',
        'settingsLocationError',
        'settingsLocationOffline',
        'settingsLocationStale',
      ].sort(),
    );
  });

  it('draw the place and its changes', () => {
    const dataOf = (fixture: (typeof locationFixtures)['settingsLocationSet']) => fixture.data;
    expect(dataOf(locationFixtures.locationIdle).location.isSet).toBe(false);
    expect(dataOf(locationFixtures.settingsLocationSet).location).toEqual({
      isSet: true,
      precision: 'exact',
      districtCount: 4,
      bbox: null,
      placeName: 'Fixture City',
      officeCount: 38,
      needsConfirmation: false,
    });
    expect(dataOf(locationFixtures.settingsLocationApprox).location.precision).toBe('approx');
    expect(
      dataOf(locationFixtures.settingsLocationNeedsConfirmation).location.needsConfirmation,
    ).toBe(true);
    const saved = dataOf(locationFixtures.settingsLocationSaved).result;
    expect(
      saved?.kind === 'saved' ? saved.districts.map((each) => each.district.name) : [],
    ).toEqual([
      'Fixture County',
      'Fixture City',
      'Fixture School District',
      'Fixture Water District',
    ]);
    expect(saved?.kind === 'saved' ? saved.officeCount : null).toBe(38);
    expect(dataOf(locationFixtures.settingsLocationRemoveSending).removeStatus).toBe('sending');
    expect(dataOf(locationFixtures.settingsLocationRemoved)).toMatchObject({
      removeStatus: 'removed',
      location: { isSet: false },
    });
    expect(dataOf(locationFixtures.locationRateLimited).submit.retryAfterSeconds).toBe(3600);
    expect(locationFixtures.settingsLocationStale).toMatchObject({ status: 'ready', stale: true });
    expect(locationFixtures.settingsLocationError).toMatchObject({
      status: 'error',
      code: 'unavailable',
    });
    expect(locationFixtures.settingsLocationLoading.status).toBe('loading');
    expect(locationFixtures.settingsLocationOffline.status).toBe('offline');
  });
});
