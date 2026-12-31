import type { ErrorCode, GeoSuggestion } from '@citizenrun/shared';

import type { StateUnavailableViewModel } from '@/features/system';

import type { DistrictRevealViewModel } from './reveal.types';

/** The codes the step shows for a refused or failed E-ME-13. */
export type LocationSubmitError =
  | 'need_street_address'
  | 'address_not_found'
  | 'outside_us'
  | 'geocoder_unavailable'
  | 'age_signal_required'
  | 'rate_limited'
  | 'generic';

/** The controls of a typed address or the device's position, as SCR-settings-location draws them. */
export type LocationFlowViewModel = {
  device: {
    supported: boolean; // location.supported
    settingsSupported: boolean; // links.appSettingsSupported (PM-links): true on phones, false on the web
    status: 'idle' | 'asking' | 'locating';
    failure: 'denied' | 'blocked' | 'services_off' | 'failed' | null; // PositionOutcome mapped (PM-location)
  };
  suggestions: {
    status: 'idle' | 'loading' | 'ready' | 'unavailable';
    items: readonly { id: string; label: string; kind: GeoSuggestion['kind'] }[];
    attribution: 'geoapify' | 'mapbox' | null;
  };
  submit: {
    status: 'idle' | 'sending';
    errorCode: LocationSubmitError | null;
    retryAfterSeconds: number | null; // SCR-onboarding-location: the wait of a 429 (Retry-After)
  };
  onUseDevice: () => void; // permission sequence, getCurrentPosition, E-ME-13
  onQueryChange: (text: string) => void; // from C-AddressField's onQuery, its null passed as '': E-GEO-01 at once
  onSelectSuggestion: (id: string) => void; // E-ME-13 with that suggestion's point
  onSubmitAddress: (text: string) => void; // E-ME-13 { address }
  onOpenSettings: () => void; // links.openAppSettings(); drawn only when device.settingsSupported
};

// SCR-onboarding-location: the step asks for a ZIP code and nothing else (D-1220)
export type OnboardingLocationViewModel = {
  submit: LocationFlowViewModel['submit'];
  result:
    | null
    | { kind: 'notCoveredYet'; territory: 'PR' | 'GU' | 'VI' | 'AS' | 'MP' }
    | { kind: 'stateUnavailable'; view: StateUnavailableViewModel } // SCR-onboarding-location: view
    | { kind: 'reveal'; reveal: DistrictRevealViewModel };
  skipStatus: 'idle' | 'sending';
  skipErrorCode: ErrorCode | null; // a refused skip, drawn as errors:<code> above the footer
  offline: boolean; // SCR-onboarding-location: no submitting callback runs while true
  onZipChange: () => void; // another text: what was said about the one before goes
  onSubmitZip: (text: string) => boolean; // E-ME-13 { address: the five digits }; false: not a ZIP code, and nothing is sent
  onSkip: () => void; // E-ME-10 { step: 'location' }
  onContinueWithoutDistricts: () => void; // after 'notCoveredYet': go to '/'
  onBack: () => void;
};
