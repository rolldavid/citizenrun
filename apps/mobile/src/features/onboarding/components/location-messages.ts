import { assertNever } from '@citizenrun/shared';

import type {
  LocationSubmitError,
  LocationFlowViewModel,
} from '@/features/onboarding/view-models/location.types';

import type { StepT } from './step-translation';

// What the location screens say for each outcome (SCR-onboarding-location, PM-location).

export type FieldMessageKey =
  | 'onboarding:location.needStreet'
  | 'onboarding:location.notFound'
  | 'onboarding:location.usOnly'
  | 'onboarding:location.lookupDown';

/** The C-AddressField message for a submit error, or null when the error is shown as a notice. */
export function fieldMessageOf(
  code: LocationSubmitError | null,
): { kind: 'info' | 'error'; key: FieldMessageKey } | null {
  switch (code) {
    case 'need_street_address':
      return { kind: 'info', key: 'onboarding:location.needStreet' };
    case 'address_not_found':
      return { kind: 'error', key: 'onboarding:location.notFound' };
    case 'outside_us':
      return { kind: 'error', key: 'onboarding:location.usOnly' };
    case 'geocoder_unavailable':
      return { kind: 'error', key: 'onboarding:location.lookupDown' };
    case 'age_signal_required':
    case 'rate_limited':
    case 'generic':
    case null:
      return null;
    default:
      return assertNever(code);
  }
}

/** What the ZIP code field of sign-up says for a submit error, or null when a notice says it. */
export function zipMessageOf(
  code: LocationSubmitError | null,
): 'onboarding:location.unknownZip' | null {
  switch (code) {
    case 'address_not_found':
    case 'outside_us':
      return 'onboarding:location.unknownZip';
    // No answer to a ZIP code.
    case 'need_street_address':
    case 'geocoder_unavailable':
    case 'age_signal_required':
    case 'rate_limited':
    case 'generic':
    case null:
      return null;
    default:
      return assertNever(code);
  }
}

export type DeviceNoticeKey =
  | 'common:device.location.denied'
  | 'common:device.location.blocked'
  | 'common:device.location.servicesOff'
  | 'common:device.location.failed';

/** The notice under "Use my location" for a device failure. */
export function deviceNoticeOf(
  failure: LocationFlowViewModel['device']['failure'],
  settingsSupported: boolean,
): { key: DeviceNoticeKey; action: 'openSettings' | 'tryAgain' | null } | null {
  switch (failure) {
    case 'denied':
      return { key: 'common:device.location.denied', action: null };
    case 'blocked':
      // Where the app cannot open the device's settings, the sentence stands alone.
      return {
        key: 'common:device.location.blocked',
        action: settingsSupported ? 'openSettings' : null,
      };
    case 'services_off':
      return { key: 'common:device.location.servicesOff', action: null };
    case 'failed':
      return { key: 'common:device.location.failed', action: 'tryAgain' };
    case null:
      return null;
    default:
      return assertNever(failure);
  }
}

/** What parts a suggestion's two lines. */
const LINE_BREAK = ', ';

/** The suggestion row's two lines: the label up to its first ', ' and the rest (null when there is none). */
export function suggestionLines(label: string): { primary: string; secondary: string | null } {
  const at = label.indexOf(LINE_BREAK);
  if (at === -1) {
    return { primary: label, secondary: null };
  }
  return { primary: label.slice(0, at), secondary: label.slice(at + LINE_BREAK.length) };
}

export const PROVIDER_CREDIT_LINKS = {
  geoapify: 'https://www.geoapify.com/',
  openStreetMap: 'https://www.openstreetmap.org/copyright',
  mapbox: 'https://www.mapbox.com/about/maps/',
} as const;

/** The credits C-AddressField draws under its rows for the provider that answered (D-212); [] for null. */
export function creditsOf(
  attribution: 'geoapify' | 'mapbox' | null,
  t: StepT,
): readonly { text: string; href: string }[] {
  switch (attribution) {
    case 'geoapify':
      return [
        { text: t('common:geo.creditGeoapify'), href: PROVIDER_CREDIT_LINKS.geoapify },
        { text: t('common:geo.creditOsm'), href: PROVIDER_CREDIT_LINKS.openStreetMap },
      ];
    case 'mapbox':
      return [{ text: t('common:geo.creditMapbox'), href: PROVIDER_CREDIT_LINKS.mapbox }];
    case null:
      return [];
    default:
      return assertNever(attribution);
  }
}

export type TerritoryNameKey =
  'common:state.pr' | 'common:state.gu' | 'common:state.vi' | 'common:state.as' | 'common:state.mp';

/** The catalog key of the name of a territory the districts do not cover yet (D-530). */
export function territoryNameKey(territory: 'PR' | 'GU' | 'VI' | 'AS' | 'MP'): TerritoryNameKey {
  switch (territory) {
    case 'PR':
      return 'common:state.pr';
    case 'GU':
      return 'common:state.gu';
    case 'VI':
      return 'common:state.vi';
    case 'AS':
      return 'common:state.as';
    case 'MP':
      return 'common:state.mp';
    default:
      return assertNever(territory);
  }
}
