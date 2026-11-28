import { GEO_QUERY_MAX, GEO_QUERY_MIN, GEO_SUGGESTIONS_MAX } from '@citizenrun/shared';
import type { GeoSuggestionsPage, LocationResult } from '@citizenrun/shared';

import type { Outcome } from '@/lib/view-models/query';
import type { PermissionState, PositionOutcome } from '@/platform/location';

import type { LocationSubmitError, OnboardingLocationViewModel } from './location.types';

// The rules both location screens share (SCR-onboarding-location, SCR-settings-location).

export const ADDRESS_MIN = 3; // E-ME-13 address: 3 to 200 characters
export const ADDRESS_MAX = 200;

export type Territory = 'PR' | 'GU' | 'VI' | 'AS' | 'MP';
export type LocationPoint = { lat: number; lng: number; precision: 'exact' | 'approx' };

/** True when the trimmed text may ask for suggestions: GEO_QUERY_MIN to GEO_QUERY_MAX characters. */
export function canSuggest(text: string): boolean {
  const length = text.trim().length;
  return length >= GEO_QUERY_MIN && length <= GEO_QUERY_MAX;
}

type DeviceFailure = OnboardingLocationViewModel['device']['failure'];

function permissionFailureOf(state: PermissionState): DeviceFailure {
  switch (state) {
    case 'blocked':
      return 'blocked';
    // The person refused the prompt
    case 'denied':
    case 'undetermined':
      return 'denied';
    case 'unsupported':
      return 'failed';
    case 'granted':
    case 'limited':
      return null;
  }
}

/** The device outcome's failure, or null for a position (PM-location's failure table). */
export function deviceFailureOf(
  outcome: PositionOutcome | { kind: 'permission'; state: PermissionState },
): DeviceFailure {
  switch (outcome.kind) {
    case 'permission':
      return permissionFailureOf(outcome.state);
    case 'denied':
      return outcome.state;
    // A timeout and an unknown position read the same: "We couldn't get your location"
    case 'unavailable':
      return outcome.code === 'location.services_off' ? 'services_off' : 'failed';
    case 'position':
      return null;
  }
}

/** At most GEO_SUGGESTIONS_MAX items with ids 's0'.., and their points kept apart from them. */
export function suggestionItemsOf(page: GeoSuggestionsPage): {
  items: OnboardingLocationViewModel['suggestions']['items'];
  points: ReadonlyMap<string, LocationPoint>;
} {
  const points = new Map<string, LocationPoint>();
  const items = page.items.slice(0, GEO_SUGGESTIONS_MAX).map((suggestion, index) => {
    const id = `s${String(index)}`;
    points.set(id, { lat: suggestion.lat, lng: suggestion.lng, precision: suggestion.precision });
    return { id, label: suggestion.label, kind: suggestion.kind };
  });
  return { items, points };
}

export type LocationAnswer =
  | { kind: 'matched'; result: LocationResult }
  | { kind: 'notCoveredYet'; result: LocationResult; territory: Territory }
  | { kind: 'stateUnavailable' }
  | { kind: 'ageSignalRequired' }
  | { kind: 'refused'; code: LocationSubmitError; retryAfterSeconds: number | null };

const GENERIC: LocationAnswer = { kind: 'refused', code: 'generic', retryAfterSeconds: null };

/** The outcomes of E-ME-13 (SCR-onboarding-location), as data. */
export function locationAnswerOf(outcome: Outcome<LocationResult>): LocationAnswer {
  if (outcome.ok) {
    const result = outcome.value;
    if (result.outcome === 'matched') {
      return { kind: 'matched', result };
    }
    // A not_covered_yet answer names its territory; one that does not is broken.
    return result.territory === null
      ? GENERIC
      : { kind: 'notCoveredYet', result, territory: result.territory };
  }
  const failure = outcome.failure;
  if (failure.kind !== 'api') {
    return GENERIC;
  }
  const code = failure.code;
  if (code === 'unavailable_in_state') {
    return { kind: 'stateUnavailable' };
  }
  if (code === 'age_signal_required') {
    return { kind: 'ageSignalRequired' };
  }
  if (code === 'rate_limited') {
    return { kind: 'refused', code, retryAfterSeconds: failure.retryAfterSeconds };
  }
  if (
    code === 'need_street_address' ||
    code === 'address_not_found' ||
    code === 'outside_us' ||
    code === 'geocoder_unavailable'
  ) {
    return { kind: 'refused', code, retryAfterSeconds: null };
  }
  // Anything else, a validation refusal of an over-long address among them
  return GENERIC;
}
