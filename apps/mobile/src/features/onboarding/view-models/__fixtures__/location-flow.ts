import { noop } from '@/lib/view-models/__fixtures__/common';

import type { LocationFlowViewModel } from '../location.types';

import { FIXTURE_SUGGESTIONS } from './location';

// The states of the controls SCR-settings-location draws: a typed address and the device's position.

export const locationIdle = {
  device: { supported: true, settingsSupported: true, status: 'idle', failure: null },
  suggestions: { status: 'idle', items: [], attribution: null },
  submit: { status: 'idle', errorCode: null, retryAfterSeconds: null },
  onUseDevice: noop,
  onQueryChange: noop,
  onSelectSuggestion: noop,
  onSubmitAddress: noop,
  onOpenSettings: noop,
} satisfies LocationFlowViewModel;

type Device = LocationFlowViewModel['device'];
type Submit = LocationFlowViewModel['submit'];

function withDevice(device: Partial<Device>): LocationFlowViewModel {
  return { ...locationIdle, device: { ...locationIdle.device, ...device } };
}

function withSubmit(submit: Partial<Submit>): LocationFlowViewModel {
  return { ...locationIdle, submit: { ...locationIdle.submit, ...submit } };
}

export const locationNoDevice = withDevice({
  supported: false,
}) satisfies LocationFlowViewModel;

export const locationAsking = withDevice({
  status: 'asking',
}) satisfies LocationFlowViewModel;

export const locationLocating = withDevice({
  status: 'locating',
}) satisfies LocationFlowViewModel;

export const locationDenied = withDevice({
  failure: 'denied',
}) satisfies LocationFlowViewModel;

export const locationBlocked = withDevice({
  failure: 'blocked',
  settingsSupported: true,
}) satisfies LocationFlowViewModel;

export const locationBlockedWeb = withDevice({
  failure: 'blocked',
  settingsSupported: false,
}) satisfies LocationFlowViewModel;

export const locationServicesOff = withDevice({
  failure: 'services_off',
}) satisfies LocationFlowViewModel;

export const locationFailed = withDevice({
  failure: 'failed',
}) satisfies LocationFlowViewModel;

export const locationSuggestionsLoading = {
  ...locationIdle,
  suggestions: { status: 'loading', items: [], attribution: null },
} satisfies LocationFlowViewModel;

export const locationSuggestions = {
  ...locationIdle,
  suggestions: { status: 'ready', items: FIXTURE_SUGGESTIONS, attribution: 'geoapify' },
} satisfies LocationFlowViewModel;

export const locationSuggestionsNone = {
  ...locationIdle,
  suggestions: { status: 'unavailable', items: [], attribution: null },
} satisfies LocationFlowViewModel;

export const locationSending = withSubmit({
  status: 'sending',
}) satisfies LocationFlowViewModel;

export const locationNeedStreet = withSubmit({
  errorCode: 'need_street_address',
}) satisfies LocationFlowViewModel;

export const locationNotFound = withSubmit({
  errorCode: 'address_not_found',
}) satisfies LocationFlowViewModel;

export const locationUsOnly = withSubmit({
  errorCode: 'outside_us',
}) satisfies LocationFlowViewModel;

export const locationLookupDown = withSubmit({
  errorCode: 'geocoder_unavailable',
}) satisfies LocationFlowViewModel;

export const locationRateLimited = withSubmit({
  errorCode: 'rate_limited',
  retryAfterSeconds: 3600,
}) satisfies LocationFlowViewModel;
