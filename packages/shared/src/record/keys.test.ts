import { describe, expect, it } from 'vitest';
import {
  bodyKey,
  congressMeasureKey,
  congressMeasureTypeOf,
  familyKey,
  measureVersionKey,
  openStatesMeasureKey,
  parseBodyKey,
  parseFamilyKey,
  parseMeasureKey,
  parseMeasureVersionKey,
  parseRollCallKey,
  rollCallKey,
  textVersionCode,
} from './keys.ts';

const BILL = 'ocd-bill/0f1e2d3c-4b5a-6978-8a9b-0c1d2e3f4a5b';
const VOTE = 'ocd-vote/a1b2c3d4-e5f6-4a1b-9c2d-3e4f5a6b7c8d';
const SHA = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

describe('body keys', () => {
  it('builds the federal and state forms', () => {
    expect(bodyKey({ scope: 'US', chamber: 'house' })).toBe('us-house');
    expect(bodyKey({ scope: 'US', chamber: 'senate' })).toBe('us-senate');
    expect(bodyKey({ scope: 'WA', chamber: 'house' })).toBe('wa-house');
    expect(bodyKey({ scope: 'NE', chamber: 'legislature' })).toBe('ne-legislature');
    expect(bodyKey({ scope: 'DC', chamber: 'legislature' })).toBe('dc-legislature');
  });

  it('round-trips a parsed key', () => {
    const parsed = parseBodyKey('tx-senate');
    expect(parsed).toEqual({ scope: 'TX', chamber: 'senate' });
    expect(parsed === null ? null : bodyKey(parsed)).toBe('tx-senate');
    expect(parseBodyKey('us-house')).toEqual({ scope: 'US', chamber: 'house' });
  });

  it('refuses what is not a body key', () => {
    expect(parseBodyKey('zz-house')).toBeNull();
    expect(parseBodyKey('wa-council')).toBeNull();
    expect(parseBodyKey('legistar:seattle')).toBeNull();
    expect(parseBodyKey('us-assembly')).toBeNull();
    expect(parseBodyKey('WA-house')).toBeNull();
    expect(() => bodyKey({ scope: 'ZZ', chamber: 'house' })).toThrow(RangeError);
    expect(() => bodyKey({ scope: 'wa', chamber: 'house' })).toThrow(RangeError);
    expect(() => bodyKey({ scope: 'US', chamber: 'assembly' })).toThrow(RangeError);
  });
});

describe('measure keys', () => {
  it('builds and parses the Congress form', () => {
    expect(congressMeasureKey(119, 'hr', 2102)).toBe('congress:119:hr:2102');
    expect(parseMeasureKey('congress:118:hconres:64')).toEqual({
      source: 'congress',
      congress: 118,
      type: 'hconres',
      number: 64,
    });
  });

  it('builds and parses the Open States form', () => {
    expect(openStatesMeasureKey(BILL)).toBe(`openstates:${BILL}`);
    expect(parseMeasureKey(`openstates:${BILL}`)).toEqual({ source: 'openstates', billId: BILL });
  });

  it('refuses what is not exactly the form', () => {
    expect(parseMeasureKey('congress:119:hr:02102')).toBeNull();
    expect(parseMeasureKey('congress:119:HR:2102')).toBeNull();
    expect(parseMeasureKey('congress:119:hrx:1')).toBeNull();
    expect(parseMeasureKey('congress:201:hr:1')).toBeNull();
    expect(parseMeasureKey('congress:119:hr:0')).toBeNull();
    expect(
      parseMeasureKey(`openstates:${BILL.toUpperCase().replace('OCD-BILL', 'ocd-bill')}`),
    ).toBeNull();
    expect(parseMeasureKey('legistar:seattle:123')).toBeNull();
    expect(() => congressMeasureKey(0, 'hr', 1)).toThrow(RangeError);
    expect(() => congressMeasureKey(119, 'hr', 1.5)).toThrow(RangeError);
    expect(() => openStatesMeasureKey('ocd-bill/not-a-uuid')).toThrow(RangeError);
  });
});

describe('measure version keys', () => {
  it('builds the three version forms', () => {
    expect(measureVersionKey('congress:119:hr:2102', 'eh')).toBe('congress:119:hr:2102@eh');
    expect(textVersionCode(SHA)).toBe('t0123456789ab');
    expect(measureVersionKey(`openstates:${BILL}`, 't0123456789ab')).toBe(
      `openstates:${BILL}@t0123456789ab`,
    );
  });

  it('parses title, text and GovInfo codes', () => {
    expect(parseMeasureVersionKey('congress:119:hr:2102@title')).toEqual({
      measureKey: 'congress:119:hr:2102',
      version: { kind: 'title' },
    });
    expect(parseMeasureVersionKey(`openstates:${BILL}@t0123456789ab`)).toEqual({
      measureKey: `openstates:${BILL}`,
      version: { kind: 'text', hash12: '0123456789ab' },
    });
    expect(parseMeasureVersionKey('congress:119:hr:2102@eas')).toEqual({
      measureKey: 'congress:119:hr:2102',
      version: { kind: 'congress', code: 'eas' },
    });
  });

  it('refuses what is not a version', () => {
    expect(parseMeasureVersionKey('congress:119:hr:2102@EH')).toBeNull();
    expect(parseMeasureVersionKey('congress:119:hr:2102@e')).toBeNull();
    expect(parseMeasureVersionKey('congress:119:hr:2102@t0123')).toBeNull();
    expect(parseMeasureVersionKey(`openstates:${BILL}@eh`)).toBeNull();
    expect(parseMeasureVersionKey('congress:119:hr:2102')).toBeNull();
    expect(parseMeasureVersionKey('congress:119:hr:2102@eh@eh')).toBeNull();
    expect(() => measureVersionKey(`openstates:${BILL}`, 'eh')).toThrow(RangeError);
    expect(() => textVersionCode(SHA.slice(1))).toThrow(RangeError);
    expect(() => textVersionCode(SHA.toUpperCase())).toThrow(RangeError);
  });
});

describe('roll-call keys', () => {
  it('builds and parses the Congress form', () => {
    expect(rollCallKey({ chamber: 'house', congress: 119, session: 2, number: 323 })).toBe(
      'house:119:2:323',
    );
    expect(parseRollCallKey('senate:118:1:7')).toEqual({
      source: 'congress',
      chamber: 'senate',
      congress: 118,
      session: 1,
      number: 7,
    });
  });

  it('round-trips an Open States vote key', () => {
    const key = rollCallKey({ source: 'openstates', voteId: VOTE });
    expect(key).toBe(`openstates:${VOTE}`);
    expect(parseRollCallKey(key)).toEqual({ source: 'openstates', voteId: VOTE });
  });

  it('refuses what is not exactly the form', () => {
    expect(parseRollCallKey('house:119:0:323')).toBeNull();
    expect(parseRollCallKey('house:119:2:0323')).toBeNull();
    expect(parseRollCallKey('house:119:4:323')).toBeNull();
    expect(parseRollCallKey('assembly:119:2:323')).toBeNull();
    expect(parseRollCallKey('openstates:ocd-vote/x')).toBeNull();
    expect(() => rollCallKey({ chamber: 'house', congress: 119, session: 0, number: 1 })).toThrow(
      RangeError,
    );
  });
});

describe('family keys', () => {
  it('builds and parses', () => {
    expect(familyKey('rent-housing', 'limit-rent-increases')).toBe(
      'rent-housing.limit-rent-increases',
    );
    expect(parseFamilyKey('foreign-wars.remove-forces-iran')).toEqual({
      issueId: 'foreign-wars',
      name: 'remove-forces-iran',
    });
  });

  it('refuses an unknown issue, an upper-case name and a doubled hyphen', () => {
    expect(() => familyKey('fixture-issue', 'a')).toThrow(RangeError);
    expect(() => familyKey('climate', 'Emission-limits')).toThrow(RangeError);
    expect(() => familyKey('climate', 'emission--limits')).toThrow(RangeError);
    expect(() => familyKey('climate', 'a'.repeat(61))).toThrow(RangeError);
    expect(familyKey('climate', 'a'.repeat(60))).toBe(`climate.${'a'.repeat(60)}`);
    expect(parseFamilyKey('fixture-issue.a')).toBeNull();
    expect(parseFamilyKey('climate.Emission-limits')).toBeNull();
    expect(parseFamilyKey('climate.emission--limits')).toBeNull();
    expect(parseFamilyKey('climate.')).toBeNull();
    expect(parseFamilyKey('climate.a.b')).toBeNull();
  });
});

describe('congressMeasureTypeOf', () => {
  it.each([
    ['hr', 'bill'],
    ['s', 'bill'],
    ['hjres', 'joint_resolution'],
    ['sjres', 'joint_resolution'],
    ['hconres', 'concurrent_resolution'],
    ['sconres', 'concurrent_resolution'],
    ['hres', 'resolution'],
    ['sres', 'resolution'],
  ] as const)('maps %s to %s', (type, expected) => {
    expect(congressMeasureTypeOf(type)).toBe(expected);
  });
});
