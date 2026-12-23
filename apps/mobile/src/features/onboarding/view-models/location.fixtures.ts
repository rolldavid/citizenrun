import type { StateUnavailableViewModel } from '@/features/system';
import { noop } from '@/lib/view-models/__fixtures__/common';
import { LONG_TEXT } from '@/lib/view-models/__fixtures__/long-text';

import { FIXTURE_SUGGESTIONS } from './__fixtures__/location';
import type { OnboardingLocationViewModel } from './location.types';
import { revealFourteen } from './reveal.fixtures';

export const locationIdle = {
  device: { supported: true, settingsSupported: true, status: 'idle', failure: null },
  suggestions: { status: 'idle', items: [], attribution: null },
  submit: { status: 'idle', errorCode: null, retryAfterSeconds: null },
  result: null,
  skipStatus: 'idle',
  skipErrorCode: null,
  offline: false,
  onUseDevice: noop,
  onQueryChange: noop,
  onSelectSuggestion: noop,
  onSubmitAddress: noop,
  onOpenSettings: noop,
  onSkip: noop,
  onContinueWithoutDistricts: noop,
  onBack: noop,
} satisfies OnboardingLocationViewModel;

type Device = OnboardingLocationViewModel['device'];
type Submit = OnboardingLocationViewModel['submit'];

function withDevice(device: Partial<Device>): OnboardingLocationViewModel {
  return { ...locationIdle, device: { ...locationIdle.device, ...device } };
}

function withSubmit(submit: Partial<Submit>): OnboardingLocationViewModel {
  return { ...locationIdle, submit: { ...locationIdle.submit, ...submit } };
}

export const locationNoDevice = withDevice({
  supported: false,
}) satisfies OnboardingLocationViewModel;

export const locationAsking = withDevice({
  status: 'asking',
}) satisfies OnboardingLocationViewModel;

export const locationLocating = withDevice({
  status: 'locating',
}) satisfies OnboardingLocationViewModel;

export const locationDenied = withDevice({
  failure: 'denied',
}) satisfies OnboardingLocationViewModel;

export const locationBlocked = withDevice({
  failure: 'blocked',
  settingsSupported: true,
}) satisfies OnboardingLocationViewModel;

export const locationBlockedWeb = withDevice({
  failure: 'blocked',
  settingsSupported: false,
}) satisfies OnboardingLocationViewModel;

export const locationServicesOff = withDevice({
  failure: 'services_off',
}) satisfies OnboardingLocationViewModel;

export const locationFailed = withDevice({
  failure: 'failed',
}) satisfies OnboardingLocationViewModel;

export const locationSuggestionsLoading = {
  ...locationIdle,
  suggestions: { status: 'loading', items: [], attribution: null },
} satisfies OnboardingLocationViewModel;

export const locationSuggestions = {
  ...locationIdle,
  suggestions: { status: 'ready', items: FIXTURE_SUGGESTIONS, attribution: 'geoapify' },
} satisfies OnboardingLocationViewModel;

/** Suggestions whose addresses are in a place with a long name. */
export const locationLongText = {
  ...locationIdle,
  suggestions: {
    status: 'ready',
    items: FIXTURE_SUGGESTIONS.map((item) =>
      item.kind === 'address'
        ? { ...item, label: `100 Fixture Street, ${LONG_TEXT.placeName}, ZZ 00001` }
        : item,
    ),
    attribution: 'geoapify',
  },
} satisfies OnboardingLocationViewModel;

export const locationSuggestionsNone = {
  ...locationIdle,
  suggestions: { status: 'unavailable', items: [], attribution: null },
} satisfies OnboardingLocationViewModel;

export const locationSending = withSubmit({
  status: 'sending',
}) satisfies OnboardingLocationViewModel;

export const locationNeedStreet = withSubmit({
  errorCode: 'need_street_address',
}) satisfies OnboardingLocationViewModel;

export const locationNotFound = withSubmit({
  errorCode: 'address_not_found',
}) satisfies OnboardingLocationViewModel;

export const locationUsOnly = withSubmit({
  errorCode: 'outside_us',
}) satisfies OnboardingLocationViewModel;

export const locationLookupDown = withSubmit({
  errorCode: 'geocoder_unavailable',
}) satisfies OnboardingLocationViewModel;

export const locationNotCovered = {
  ...locationIdle,
  result: { kind: 'notCoveredYet', territory: 'GU' },
} satisfies OnboardingLocationViewModel;

export const locationSkipping = {
  ...locationIdle,
  skipStatus: 'sending',
} satisfies OnboardingLocationViewModel;

export const locationAgeSignal = withSubmit({
  errorCode: 'age_signal_required',
}) satisfies OnboardingLocationViewModel;

export const locationRateLimited = withSubmit({
  errorCode: 'rate_limited',
  retryAfterSeconds: 3600,
}) satisfies OnboardingLocationViewModel;

export const locationStateUnavailable = {
  ...locationIdle,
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
} satisfies OnboardingLocationViewModel;

export const locationOffline = {
  ...locationIdle,
  offline: true,
} satisfies OnboardingLocationViewModel;

export const locationSkipError = {
  ...locationIdle,
  skipErrorCode: 'rate_limited',
} satisfies OnboardingLocationViewModel;

/** SCR-onboarding-reveal in place of the step's content: a match with exact districts. */
export const locationReveal = {
  ...locationIdle,
  result: { kind: 'reveal', reveal: revealFourteen },
} satisfies OnboardingLocationViewModel;
