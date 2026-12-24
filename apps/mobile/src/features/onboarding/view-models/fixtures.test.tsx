import { describe, expect, it, vi } from 'vitest';

import * as handleFixtures from './handle.fixtures';
import * as issuesFixtures from './issues.fixtures';
import * as locationFixtures from './location.fixtures';
import * as photoFixtures from './photo.fixtures';
import * as revealFixtures from './reveal.fixtures';
import { FIXTURE_DISTRICTS, FIXTURE_SUGGESTIONS } from './__fixtures__/location';

// The explore feature's index, which the reveal reads, also exports its screens and its map, so
// this file runs where React Native's web build loads. react-native-safe-area-context 5.11.1 and
// react-native-svg 15.16.0 name their CommonJS builds as `main`, which load the phone files; the module
// builds are the ones that run on the web:
// https://github.com/AppAndFlow/react-native-safe-area-context/blob/v5.11.1/package.json
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module only the app's bundler provides on the web;
// nothing here draws.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('nothing here loads an asset');
  },
}));

function namesOf(module: object): string[] {
  return Object.keys(module).sort();
}

describe('the onboarding fixtures', () => {
  it('photo fixtures are the states of the step', () => {
    expect(namesOf(photoFixtures)).toEqual(
      [
        'photoNone',
        'photoReady',
        'photoUploading',
        'photoFailedPhotosBlocked',
        'photoFailedUnsupportedFormat',
        'photoFailedPhotoTooLarge',
        'photoFailedPrepareFailed',
        'photoFailedUploadFailed',
        'photoFailedRateLimited',
        'photoFailedGeneric',
        'photoSkipping',
        'photoOffline',
      ].sort(),
    );
    expect(photoFixtures.photoUploading.photo).toMatchObject({
      sentBytes: 120_000,
      totalBytes: 480_000,
    });
    for (const fixture of [
      photoFixtures.photoFailedPhotosBlocked,
      photoFixtures.photoFailedUnsupportedFormat,
      photoFixtures.photoFailedPhotoTooLarge,
      photoFixtures.photoFailedPrepareFailed,
    ]) {
      expect(fixture.photo.previewUri).toBeNull();
    }
    for (const fixture of [
      photoFixtures.photoFailedUploadFailed,
      photoFixtures.photoFailedRateLimited,
      photoFixtures.photoFailedGeneric,
    ]) {
      expect(fixture.photo.previewUri).not.toBeNull();
    }
    expect(photoFixtures.photoOffline.offline).toBe(true);
    expect(photoFixtures.photoSkipping.skipStatus).toBe('sending');
  });

  it('handle fixtures', () => {
    expect(namesOf(handleFixtures)).toEqual(
      [
        'handleEmpty',
        'handleChecking',
        'handleFree',
        'handleLongText',
        'handleTaken',
        'handleReserved',
        'handleTooShort',
        'handleTooLong',
        'handleCharacters',
        'handleDots',
        'handleNoLetter',
        'handleNotAllowed',
        'handleSending',
        'handleRace',
        'handleChangeTooSoon',
        'handleCheckFailed',
        'handleOffline',
      ].sort(),
    );
    expect(handleFixtures.handleNotAllowed).toMatchObject({
      check: 'invalid',
      invalidReason: 'not_allowed',
    });
    expect(handleFixtures.handleChangeTooSoon).toMatchObject({
      initialHandle: 'test_fixture',
      submit: {
        errorCode: 'handle_change_too_soon',
        changeAvailableAt: '2027-02-14T12:00:00.000Z',
      },
    });
    expect(handleFixtures.handleRace.check).toBe('taken');
    expect(handleFixtures.handleCheckFailed.check).toBe('failed');
  });

  it('issues fixtures', () => {
    expect(namesOf(issuesFixtures)).toEqual(
      [
        'issuesLoading',
        'issuesError',
        'issuesOffline',
        'issuesNone',
        'issuesTwo',
        'issuesFive',
        'issuesTen',
        'issuesStarLimit',
        'issuesSending',
        'issuesSubmitError',
        'issuesTight',
      ].sort(),
    );
    expect(issuesFixtures.issuesError).toMatchObject({ status: 'error', code: 'unavailable' });
    const picks = (fixture: typeof issuesFixtures.issuesFive) =>
      fixture.status === 'ready' ? fixture.data.initial : null;
    expect(picks(issuesFixtures.issuesFive)).toEqual([
      { issueId: 'rent-housing', starred: true },
      { issueId: 'utility-bills', starred: false },
      { issueId: 'property-taxes', starred: false },
      { issueId: 'wages-workers', starred: false },
      { issueId: 'schools', starred: true },
    ]);
    expect(picks(issuesFixtures.issuesTen)?.filter((pick) => pick.starred)).toHaveLength(2);
    expect(picks(issuesFixtures.issuesTen)).toHaveLength(10);
    expect(picks(issuesFixtures.issuesStarLimit)?.filter((pick) => pick.starred)).toHaveLength(3);
    expect(picks(issuesFixtures.issuesStarLimit)).toHaveLength(5);
    expect(issuesFixtures.issuesTight).toEqual(issuesFixtures.issuesFive);
  });

  it('location fixtures are the states of the step', () => {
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
        'locationLongText',
        'locationSuggestionsNone',
        'locationSending',
        'locationNeedStreet',
        'locationNotFound',
        'locationUsOnly',
        'locationLookupDown',
        'locationNotCovered',
        'locationSkipping',
        'locationAgeSignal',
        'locationRateLimited',
        'locationStateUnavailable',
        'locationOffline',
        'locationSkipError',
        'locationReveal',
      ].sort(),
    );
    expect(locationFixtures.locationNoDevice.device.supported).toBe(false);
    expect(locationFixtures.locationBlocked.device).toMatchObject({
      failure: 'blocked',
      settingsSupported: true,
    });
    expect(locationFixtures.locationBlockedWeb.device).toMatchObject({
      failure: 'blocked',
      settingsSupported: false,
    });
    expect(locationFixtures.locationSuggestions.suggestions).toEqual({
      status: 'ready',
      items: FIXTURE_SUGGESTIONS,
      attribution: 'geoapify',
    });
    expect(locationFixtures.locationRateLimited.submit).toEqual({
      status: 'idle',
      errorCode: 'rate_limited',
      retryAfterSeconds: 3600,
    });
    expect(locationFixtures.locationNotCovered.result).toEqual({
      kind: 'notCoveredYet',
      territory: 'GU',
    });
    expect(locationFixtures.locationStateUnavailable.result.view).toMatchObject({
      stateCode: null,
      signedIn: true,
    });
    expect(locationFixtures.locationOffline.offline).toBe(true);
    expect(locationFixtures.locationSkipError.skipErrorCode).toBe('rate_limited');
    expect(locationFixtures.locationReveal.result).toEqual({
      kind: 'reveal',
      reveal: revealFixtures.revealFourteen,
    });
  });

  it('location rows and districts are fixtures, with no point on a row', () => {
    expect(FIXTURE_SUGGESTIONS.map((item) => item.id)).toEqual(['s0', 's1', 's2', 's3', 's4']);
    expect(FIXTURE_SUGGESTIONS.map((item) => item.kind)).toEqual([
      'address',
      'address',
      'address',
      'address',
      'zip',
    ]);
    for (const item of FIXTURE_SUGGESTIONS) {
      expect(Object.keys(item).sort()).toEqual(['id', 'kind', 'label']);
      expect(item.label).toMatch(/Fixture|ZZ/);
    }
    expect(FIXTURE_DISTRICTS.map((entry) => entry.district.name)).toEqual([
      'Fixture County',
      'Fixture City',
      'Fixture School District',
      'Fixture Water District',
    ]);
    expect(FIXTURE_DISTRICTS.map((entry) => entry.approximate)).toEqual([
      false,
      false,
      false,
      true,
    ]);
    expect(FIXTURE_DISTRICTS[3]?.district.geometryQuality).toBe('county_approx');
    expect(FIXTURE_DISTRICTS.every((entry) => entry.outline === null)).toBe(true);
  });
});
