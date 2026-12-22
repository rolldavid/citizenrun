import { describe, expect, it } from 'vitest';
import { PIPELINE_STATES } from '../lib/states.ts';
import {
  chamberBodyKey,
  jurisdictionState,
  stateJurisdictionId,
} from './openstates-jurisdictions.ts';

const DISTRICT = 'ocd-jurisdiction/country:us/district:dc/government';

describe('jurisdictionState and stateJurisdictionId', () => {
  it('a state jurisdiction gives its upper-case code', () => {
    expect(jurisdictionState('ocd-jurisdiction/country:us/state:ne/government')).toBe('NE');
    expect(jurisdictionState('ocd-jurisdiction/country:us/state:zz/government')).toBe('ZZ');
    expect(stateJurisdictionId('NE')).toBe('ocd-jurisdiction/country:us/state:ne/government');
    expect(stateJurisdictionId('ZY')).toBe('ocd-jurisdiction/country:us/state:zy/government');
    // Every state of the pipeline's list but the District takes the state form, and reads back.
    for (const { code } of PIPELINE_STATES) {
      expect(jurisdictionState(stateJurisdictionId(code))).toBe(code);
    }
    expect(
      PIPELINE_STATES.filter(({ code }) => stateJurisdictionId(code).includes('/state:')),
    ).toHaveLength(50);
  });

  it("the District's jurisdiction gives DC and DC gives it back", () => {
    expect(jurisdictionState(DISTRICT)).toBe('DC');
    expect(stateJurisdictionId('DC')).toBe(DISTRICT);
    // The District is read in its own form only; the state form of its code is no jurisdiction.
    expect(jurisdictionState('ocd-jurisdiction/country:us/state:dc/government')).toBeNull();
    expect(jurisdictionState('ocd-jurisdiction/country:us/district:ne/government')).toBeNull();
  });

  it('a territory or a municipal jurisdiction gives null', () => {
    for (const id of [
      'ocd-jurisdiction/country:us/territory:pr/government',
      'ocd-jurisdiction/country:us/territory:gu/government',
      'ocd-jurisdiction/country:us/territory:vi/government',
      'ocd-jurisdiction/country:us/state:ny/place:new_york/government',
      'ocd-jurisdiction/country:us/district:dc/place:washington/government',
      'ocd-jurisdiction/country:us/government',
      'ocd-jurisdiction/country:us/state:NE/government',
      'ocd-jurisdiction/country:us/state:nebraska/government',
      'ocd-jurisdiction/country:us/state:ne/legislature',
      ' ocd-jurisdiction/country:us/state:ne/government',
      '',
    ]) {
      expect(jurisdictionState(id)).toBeNull();
    }
  });
});

describe('chamberBodyKey', () => {
  const none: ReadonlySet<string> = new Set();

  it('lower and upper give house and senate keys', () => {
    expect(chamberBodyKey('NE', 'lower', { registered: none })).toBe('ne-house');
    expect(chamberBodyKey('NE', 'upper', { registered: none })).toBe('ne-senate');
    expect(chamberBodyKey('ZY', 'lower', { registered: 'any' })).toBe('zy-house');
    expect(chamberBodyKey('ZY', 'upper', { registered: 'any' })).toBe('zy-senate');
  });

  it('legislature gives a key only when registered, or for the census', () => {
    expect(chamberBodyKey('NE', 'legislature', { registered: none })).toBeNull();
    expect(chamberBodyKey('NE', 'legislature', { registered: new Set(['ne-house']) })).toBeNull();
    expect(
      chamberBodyKey('NE', 'legislature', { registered: new Set(['dc-legislature']) }),
    ).toBeNull();
    expect(chamberBodyKey('NE', 'legislature', { registered: new Set(['ne-legislature']) })).toBe(
      'ne-legislature',
    );
    expect(chamberBodyKey('DC', 'legislature', { registered: new Set(['dc-legislature']) })).toBe(
      'dc-legislature',
    );
    expect(chamberBodyKey('NC', 'legislature', { registered: 'any' })).toBe('nc-legislature');
  });

  it('an unknown classification gives null', () => {
    for (const classification of ['committee', 'party', 'executive', 'joint', 'Lower', '']) {
      expect(chamberBodyKey('NE', classification, { registered: 'any' })).toBeNull();
      expect(
        chamberBodyKey('NE', classification, { registered: new Set(['ne-legislature']) }),
      ).toBeNull();
    }
  });
});
