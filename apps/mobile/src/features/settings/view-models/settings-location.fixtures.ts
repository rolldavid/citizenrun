import { FIXTURE_DISTRICTS, FIXTURE_SUGGESTIONS } from '@/features/onboarding/fixtures';
import type { StateUnavailableViewModel } from '@/features/system';
import { fixtureMe, noop } from '@/lib/view-models/__fixtures__/common';
import { LONG_NUMBERS, LONG_TEXT } from '@/lib/view-models/__fixtures__/long-text';

import type { SettingsLocationViewModel } from './settings-location.types';

type Ready = Extract<SettingsLocationViewModel, { status: 'ready' }>;
type LocationData = Ready['data'];

const NOT_SET: LocationData['location'] = fixtureMe().location;

const IDLE: LocationData = {
  device: { supported: true, settingsSupported: true, status: 'idle', failure: null },
  suggestions: { status: 'idle', items: [], attribution: null },
  submit: { status: 'idle', errorCode: null, retryAfterSeconds: null },
  location: NOT_SET,
  result: null,
  removeStatus: 'idle',
  onUseDevice: noop,
  onQueryChange: noop,
  onSelectSuggestion: noop,
  onSubmitAddress: noop,
  onOpenSettings: noop,
  onRemove: noop,
};

const SET: LocationData['location'] = {
  isSet: true,
  precision: 'exact',
  districtCount: 4,
  bbox: null,
  placeName: 'Fixture City',
  officeCount: 38,
  needsConfirmation: false,
};

function ready(data: Partial<LocationData>, stale = false): Ready {
  return { status: 'ready', data: { ...IDLE, ...data }, refreshing: false, stale };
}

function withDevice(device: Partial<LocationData['device']>): Ready {
  return ready({ device: { ...IDLE.device, ...device } });
}

function withSubmit(submit: Partial<LocationData['submit']>): Ready {
  return ready({ submit: { ...IDLE.submit, ...submit } });
}

export const locationIdle = ready({}) satisfies SettingsLocationViewModel;

export const locationNoDevice = withDevice({
  supported: false,
}) satisfies SettingsLocationViewModel;

export const locationAsking = withDevice({ status: 'asking' }) satisfies SettingsLocationViewModel;

export const locationLocating = withDevice({
  status: 'locating',
}) satisfies SettingsLocationViewModel;

export const locationDenied = withDevice({ failure: 'denied' }) satisfies SettingsLocationViewModel;

export const locationBlocked = withDevice({
  failure: 'blocked',
  settingsSupported: true,
}) satisfies SettingsLocationViewModel;

export const locationBlockedWeb = withDevice({
  failure: 'blocked',
  settingsSupported: false,
}) satisfies SettingsLocationViewModel;

export const locationServicesOff = withDevice({
  failure: 'services_off',
}) satisfies SettingsLocationViewModel;

export const locationFailed = withDevice({ failure: 'failed' }) satisfies SettingsLocationViewModel;

export const locationSuggestionsLoading = ready({
  suggestions: { status: 'loading', items: [], attribution: null },
}) satisfies SettingsLocationViewModel;

export const locationSuggestions = ready({
  suggestions: { status: 'ready', items: FIXTURE_SUGGESTIONS, attribution: 'geoapify' },
}) satisfies SettingsLocationViewModel;

export const locationSuggestionsNone = ready({
  suggestions: { status: 'unavailable', items: [], attribution: null },
}) satisfies SettingsLocationViewModel;

export const locationSending = withSubmit({
  status: 'sending',
}) satisfies SettingsLocationViewModel;

export const locationNeedStreet = withSubmit({
  errorCode: 'need_street_address',
}) satisfies SettingsLocationViewModel;

export const locationNotFound = withSubmit({
  errorCode: 'address_not_found',
}) satisfies SettingsLocationViewModel;

export const locationUsOnly = withSubmit({
  errorCode: 'outside_us',
}) satisfies SettingsLocationViewModel;

export const locationLookupDown = withSubmit({
  errorCode: 'geocoder_unavailable',
}) satisfies SettingsLocationViewModel;

export const locationNotCovered = ready({
  result: { kind: 'notCoveredYet', territory: 'GU' },
}) satisfies SettingsLocationViewModel;

export const locationAgeSignal = withSubmit({
  errorCode: 'age_signal_required',
}) satisfies SettingsLocationViewModel;

export const locationRateLimited = withSubmit({
  errorCode: 'rate_limited',
  retryAfterSeconds: 3600,
}) satisfies SettingsLocationViewModel;

export const locationStateUnavailable = ready({
  result: {
    kind: 'stateUnavailable',
    view: {
      stateCode: null,
      signedIn: true,
      browseHref: '/',
      deleteHref: '/settings/delete-account',
      onBack: noop,
    } satisfies StateUnavailableViewModel,
  },
}) satisfies SettingsLocationViewModel;

export const settingsLocationSet = ready({ location: SET }) satisfies SettingsLocationViewModel;

export const settingsLocationApprox = ready({
  location: { ...SET, precision: 'approx' },
}) satisfies SettingsLocationViewModel;

export const settingsLocationNeedsConfirmation = ready({
  location: { ...SET, needsConfirmation: true },
}) satisfies SettingsLocationViewModel;

export const settingsLocationSaved = ready({
  location: SET,
  result: { kind: 'saved', districts: FIXTURE_DISTRICTS, officeCount: 38 },
}) satisfies SettingsLocationViewModel;

/** A saved ZIP code: the county for certain, and more districts of one level than stand at first. */
export const settingsLocationSavedZip = ready({
  location: { ...SET, precision: 'approx' },
  result: {
    kind: 'saved',
    districts: FIXTURE_DISTRICTS.flatMap((item) =>
      item.district.level === 'county'
        ? [item]
        : ['A', 'B'].map((part) => ({
            ...item,
            approximate: true,
            district: {
              ...item.district,
              id: `${item.district.id.slice(0, -1)}${part.toLowerCase()}`,
              name: `${item.district.name} ${part}`,
            },
          })),
    ),
    officeCount: 9,
  },
}) satisfies SettingsLocationViewModel;

/** A saved location whose districts have long names, with every count at its longest. */
export const settingsLocationLongText = ready({
  location: {
    ...SET,
    districtCount: LONG_NUMBERS.count,
    placeName: LONG_TEXT.placeName,
    officeCount: LONG_NUMBERS.count,
  },
  result: {
    kind: 'saved',
    districts: FIXTURE_DISTRICTS.map((item) => ({
      ...item,
      district: { ...item.district, name: LONG_TEXT.placeName },
    })),
    officeCount: LONG_NUMBERS.count,
  },
}) satisfies SettingsLocationViewModel;

export const settingsLocationRemoveSending = ready({
  location: SET,
  removeStatus: 'sending',
}) satisfies SettingsLocationViewModel;

export const settingsLocationRemoved = ready({
  location: NOT_SET,
  removeStatus: 'removed',
}) satisfies SettingsLocationViewModel;

export const settingsLocationLoading = {
  status: 'loading',
} satisfies SettingsLocationViewModel;

export const settingsLocationError = {
  status: 'error',
  code: 'unavailable',
  onRetry: noop,
} satisfies SettingsLocationViewModel;

export const settingsLocationOffline = {
  status: 'offline',
  onRetry: noop,
} satisfies SettingsLocationViewModel;

export const settingsLocationStale = ready(
  { location: SET },
  true,
) satisfies SettingsLocationViewModel;
