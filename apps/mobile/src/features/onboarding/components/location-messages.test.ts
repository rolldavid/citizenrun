import { createI18n } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import {
  PROVIDER_CREDIT_LINKS,
  creditsOf,
  deviceNoticeOf,
  fieldMessageOf,
  suggestionLines,
  territoryNameKey,
  zipMessageOf,
} from './location-messages';
import type { StepT } from './step-translation';

const t = createI18n().getFixedT('en') as unknown as StepT;

describe('fieldMessageOf', () => {
  it('maps every field error', () => {
    expect(fieldMessageOf('need_street_address')).toEqual({
      kind: 'info',
      key: 'onboarding:location.needStreet',
    });
    expect(fieldMessageOf('address_not_found')).toEqual({
      kind: 'error',
      key: 'onboarding:location.notFound',
    });
    expect(fieldMessageOf('outside_us')).toEqual({
      kind: 'error',
      key: 'onboarding:location.usOnly',
    });
    expect(fieldMessageOf('geocoder_unavailable')).toEqual({
      kind: 'error',
      key: 'onboarding:location.lookupDown',
    });
    // These are said in a notice, not on the field.
    expect(fieldMessageOf('age_signal_required')).toBeNull();
    expect(fieldMessageOf('rate_limited')).toBeNull();
    expect(fieldMessageOf('generic')).toBeNull();
    expect(fieldMessageOf(null)).toBeNull();
  });

  it('words each field error', () => {
    expect(t('onboarding:location.needStreet')).toBe('Enter an address or a ZIP code.');
    expect(t('onboarding:location.notFound')).toBe(
      'We could not find that address. Check it, or use your location.',
    );
    expect(t('onboarding:location.usOnly')).toBe('United States only.');
    expect(t('onboarding:location.lookupDown')).toBe(
      "We can't look up addresses right now. Try again, or use your location.",
    );
  });
});

describe('zipMessageOf', () => {
  it('says on the field only that the ZIP code is not one we know', () => {
    for (const code of ['address_not_found', 'outside_us'] as const) {
      expect(zipMessageOf(code)).toBe('onboarding:location.unknownZip');
    }
    for (const code of ['age_signal_required', 'rate_limited', 'generic', null] as const) {
      expect(zipMessageOf(code)).toBeNull();
    }
    expect(t('onboarding:location.unknownZip')).toBe('We could not find that ZIP code. Check it.');
  });
});

describe('deviceNoticeOf', () => {
  it('maps every device failure', () => {
    expect(deviceNoticeOf('denied', true)).toEqual({
      key: 'common:device.location.denied',
      action: null,
    });
    expect(deviceNoticeOf('blocked', true)).toEqual({
      key: 'common:device.location.blocked',
      action: 'openSettings',
    });
    // Where the app cannot open the settings, the sentence stands alone.
    expect(deviceNoticeOf('blocked', false)).toEqual({
      key: 'common:device.location.blocked',
      action: null,
    });
    expect(deviceNoticeOf('services_off', true)).toEqual({
      key: 'common:device.location.servicesOff',
      action: null,
    });
    expect(deviceNoticeOf('failed', true)).toEqual({
      key: 'common:device.location.failed',
      action: 'tryAgain',
    });
    expect(deviceNoticeOf('failed', false)).toEqual({
      key: 'common:device.location.failed',
      action: 'tryAgain',
    });
    expect(deviceNoticeOf(null, true)).toBeNull();
    expect(deviceNoticeOf(null, false)).toBeNull();
  });

  it('words each device failure', () => {
    expect(t('common:device.location.denied')).toBe(
      'Location is off for this app. Type your address instead.',
    );
    expect(t('common:device.location.blocked')).toBe(
      'Location access is turned off in your settings. Turn it on there, or type your address.',
    );
    expect(t('common:device.location.servicesOff')).toBe(
      'Location services are off on this device. Turn them on, or type your address.',
    );
    expect(t('common:device.location.failed')).toBe(
      "We couldn't get your location. Try again, or type your address.",
    );
  });
});

describe('suggestionLines', () => {
  it('splits a suggestion into two lines', () => {
    expect(suggestionLines('100 Fixture Street, Fixture City, ZZ 00001')).toEqual({
      primary: '100 Fixture Street',
      secondary: 'Fixture City, ZZ 00001',
    });
    expect(suggestionLines('Fixture')).toEqual({ primary: 'Fixture', secondary: null });
    // A comma with no space after it parts nothing.
    expect(suggestionLines('Fixture,ZZ')).toEqual({ primary: 'Fixture,ZZ', secondary: null });
  });
});

describe('creditsOf', () => {
  it('credits the provider that answered', () => {
    expect(creditsOf('geoapify', t)).toEqual([
      { text: 'Powered by Geoapify', href: PROVIDER_CREDIT_LINKS.geoapify },
      { text: '© OpenStreetMap contributors', href: PROVIDER_CREDIT_LINKS.openStreetMap },
    ]);
    expect(creditsOf('mapbox', t)).toEqual([
      { text: 'Suggestions by Mapbox', href: PROVIDER_CREDIT_LINKS.mapbox },
    ]);
    expect(creditsOf(null, t)).toEqual([]);
  });

  it('links each credit over https', () => {
    for (const href of Object.values(PROVIDER_CREDIT_LINKS)) {
      expect(href.startsWith('https://'), href).toBe(true);
    }
  });
});

describe('territoryNameKey', () => {
  it('names each territory by its lower-case code', () => {
    expect(t(territoryNameKey('PR'))).toBe('Puerto Rico');
    expect(t(territoryNameKey('GU'))).toBe('Guam');
    expect(t(territoryNameKey('VI'))).toBe('U.S. Virgin Islands');
    expect(t(territoryNameKey('AS'))).toBe('American Samoa');
    expect(t(territoryNameKey('MP'))).toBe('Northern Mariana Islands');
  });
});
