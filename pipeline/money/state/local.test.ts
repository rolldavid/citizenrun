import { describe, expect, it } from 'vitest';
import {
  BadStateAdapterIdError,
  DuplicateStateAdapterError,
  adapterScope,
  assertAdapterRegistry,
  stateAdapterFor,
} from './adapters.ts';
import {
  fakeAdapterData,
  fakeLocalEntry,
  fakeLocalRepo,
  makeFakeEntry,
} from './__fixtures__/fake/zz-fake-adapter.ts';
import {
  isLocalScope,
  jurisdictionKeyOf,
  jurisdictionNameKey,
  loadLocalOfficeTypes,
  scopeOrder,
  seatLabelKey,
  stateOfScope,
} from './local.ts';
import type { JurisdictionName } from './local.ts';

const FIXTUREVILLE = 'tiger:place:9912345';
const COUNTY = 'tiger:county:99001';

const COUNTY_ROW: JurisdictionName = { source_key: COUNTY, name: 'Fixture County' };

const JURISDICTIONS: readonly JurisdictionName[] = [
  { source_key: FIXTUREVILLE, name: 'City of Fixtureville' },
  COUNTY_ROW,
  { source_key: 'tiger:place:9900001', name: 'Fixture Orchard' },
  { source_key: 'tiger:unsd:9900002', name: 'Fixtureville School District No. 5' },
];

describe('jurisdictionKeyOf', () => {
  it('City of Fixtureville and FIXTUREVILLE CITY resolve to one jurisdiction', () => {
    expect(jurisdictionKeyOf('City of Fixtureville', JURISDICTIONS)).toBe(FIXTUREVILLE);
    expect(jurisdictionKeyOf('FIXTUREVILLE CITY', JURISDICTIONS)).toBe(FIXTUREVILLE);
    expect(jurisdictionKeyOf('fixtureville, city of', JURISDICTIONS)).toBe(FIXTUREVILLE);
    expect(jurisdictionKeyOf('Fíxtureville', JURISDICTIONS)).toBe(FIXTUREVILLE);
  });

  it('a name two jurisdictions share resolves to none', () => {
    // The city of Fixture and Fixture County both read FIXTURE once their words are dropped.
    const shared = [
      ...JURISDICTIONS,
      { source_key: 'tiger:place:9900003', name: 'City of Fixture' },
    ];
    expect(jurisdictionKeyOf('Fixture', shared)).toBeNull();
    expect(jurisdictionKeyOf('FIXTURE COUNTY', shared)).toBeNull();
    // One jurisdiction listed twice (two stages wrote it) is still one.
    expect(jurisdictionKeyOf('Fixture County', [...JURISDICTIONS, COUNTY_ROW])).toBe(COUNTY);
  });

  it('never matches by substring or by a word left over', () => {
    expect(jurisdictionKeyOf('Port of Fixture Orchard', JURISDICTIONS)).toBeNull();
    expect(jurisdictionKeyOf('Fixture Orchard Heights', JURISDICTIONS)).toBeNull();
    expect(jurisdictionKeyOf('Orchard', JURISDICTIONS)).toBeNull();
    expect(jurisdictionKeyOf('Fixture Orchard', JURISDICTIONS)).toBe('tiger:place:9900001');
  });

  it('drops the school district words and punctuation', () => {
    expect(jurisdictionNameKey('Fixtureville School District No. 5')).toBe('FIXTUREVILLE 5');
    expect(jurisdictionKeyOf('FIXTUREVILLE SD 5', JURISDICTIONS)).toBe('tiger:unsd:9900002');
    expect(jurisdictionNameKey('Town of Fixture-on-Sea')).toBe('FIXTURE ON SEA');
    expect(jurisdictionNameKey('Village')).toBe('');
  });

  it('a missing or empty name resolves to none', () => {
    expect(jurisdictionKeyOf(null, JURISDICTIONS)).toBeNull();
    expect(jurisdictionKeyOf('County of', JURISDICTIONS)).toBeNull();
    expect(jurisdictionKeyOf('City', JURISDICTIONS)).toBeNull();
  });
});

describe('local scopes', () => {
  it('a local scope is <ST>-<LOCAL>, belongs to its state and sorts after every state scope', () => {
    expect(isLocalScope('ZZ-TOWN')).toBe(true);
    expect(isLocalScope('ZZ')).toBe(false);
    expect(isLocalScope('zz-town')).toBe(false);
    expect(isLocalScope('ZZ-')).toBe(false);
    expect(stateOfScope('ZZ-TOWN')).toBe('ZZ');
    expect(stateOfScope('ZZ')).toBe('ZZ');
    expect(() => stateOfScope('federal')).toThrow(RangeError);
    expect(['ZZ-TOWN', 'ZX', 'AA-NF1', 'ZZ'].sort(scopeOrder)).toEqual([
      'ZX',
      'ZZ',
      'AA-NF1',
      'ZZ-TOWN',
    ]);
  });

  it('district and position labels compare by their number or words', () => {
    expect(seatLabelKey('district-2')).toBe('2');
    expect(seatLabelKey('District 02')).toBe('2');
    expect(seatLabelKey('2')).toBe('2');
    expect(seatLabelKey('Position 3')).toBe('3');
    expect(seatLabelKey('At Large')).toBe('at-large');
    expect(seatLabelKey(null)).toBeNull();
    expect(seatLabelKey(' - ')).toBeNull();
  });

  it('the office types of level county, local and special are the local ones', () => {
    const types = loadLocalOfficeTypes(fakeLocalRepo());
    expect([...types].sort()).toEqual(['city-council', 'county-commission', 'mayor']);
  });
});

describe('the registry by scope', () => {
  it("a state's entry and a local scope's entry of one state are two scopes; two entries of one scope fail", () => {
    const zz = makeFakeEntry('ZZ', fakeAdapterData('ZZ'));
    const town = fakeLocalEntry();
    expect(adapterScope(zz)).toBe('ZZ');
    expect(adapterScope(town)).toBe('ZZ-TOWN');
    expect(() => {
      assertAdapterRegistry([
        { ...zz, id: 'zz-fake' },
        { ...town, id: 'zz-town' },
      ]);
    }).not.toThrow();
    expect(stateAdapterFor('ZZ-TOWN', [zz, town])).toBe(town);
    expect(stateAdapterFor('ZZ', [zz, town])).toBe(zz);
    expect(stateAdapterFor('ZZ-CITY', [zz, town])).toBeNull();
    expect(() => {
      assertAdapterRegistry([
        { ...town, id: 'zz-town' },
        { ...town, id: 'zz-town-two' },
      ]);
    }).toThrow(DuplicateStateAdapterError);
    // A local scope of another state, or one not of the local form, fails at load.
    for (const scope of ['ZX-TOWN', 'ZZTOWN', 'zz-town']) {
      expect(() => {
        assertAdapterRegistry([{ ...town, id: 'zz-town', scope }]);
      }).toThrow(BadStateAdapterIdError);
    }
  });
});
