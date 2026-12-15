import { describe, expect, it } from 'vitest';
import {
  discoverNames,
  discoveryUniverse,
  parseNamesFile,
  probeNames,
  registrableLabel,
} from './local-discover.ts';
import type { GusUnit } from './local-discover.ts';

function unit(over: Partial<GusUnit>): GusUnit {
  return {
    pid6: '900001',
    name: 'FIXTUREVILLE CITY',
    kind: 'municipality',
    state: 'ZZ',
    population: 100_000,
    webAddress: null,
    ...over,
  };
}

describe('probe names', () => {
  it('Seattle gives its four municipal forms; its web label repeats the first', () => {
    expect(
      probeNames(
        unit({ name: 'SEATTLE CITY', state: 'WA', webAddress: 'https://www.seattle.gov/' }),
      ),
    ).toEqual(['seattle', 'cityofseattle', 'seattlewa', 'seattlegov']);
  });

  it('King County gives its three county forms', () => {
    expect(
      probeNames(
        unit({ name: 'KING COUNTY', kind: 'county', state: 'WA', webAddress: 'kingcounty.gov' }),
      ),
    ).toEqual(['kingcounty', 'king-county', 'kingco']);
  });

  it('Ann Arbor adds its web label a2gov', () => {
    expect(
      probeNames(unit({ name: 'ANN ARBOR CITY', state: 'MI', webAddress: 'a2gov.org' })),
    ).toEqual(['annarbor', 'cityofannarbor', 'annarbormi', 'annarborgov', 'a2gov']);
  });

  it('a name with an accent and & is folded', () => {
    expect(probeNames(unit({ name: 'Fíxture & Sons Village', kind: 'township' }))).toEqual([
      'fixtureandsons',
      'cityoffixtureandsons',
      'fixtureandsonszz',
      'fixtureandsonsgov',
    ]);
    expect(probeNames(unit({ name: 'Cañon & Fíxture County', kind: 'county' }))).toEqual([
      'canonandfixturecounty',
      'canon-and-fixture-county',
      'canonandfixtureco',
    ]);
  });

  it('a leading city of is dropped and an other kind gives nothing', () => {
    expect(probeNames(unit({ name: 'CITY OF FIXTUREVILLE' }))[0]).toBe('fixtureville');
    expect(probeNames(unit({ name: 'FIXTURE PARK DISTRICT', kind: 'other' }))).toEqual([]);
  });
});

describe('registrable labels', () => {
  it('reads the label of each host form', () => {
    expect(registrableLabel('https://www.seattle.gov/')).toBe('seattle');
    expect(registrableLabel('seattle.gov')).toBe('seattle');
    expect(registrableLabel('a2gov.org')).toBe('a2gov');
    expect(registrableLabel('kingcounty.gov')).toBe('kingcounty');
    expect(registrableLabel('fixtureville.zz.us')).toBe('fixtureville');
    expect(registrableLabel('co.price.wi.us')).toBe('price');
  });

  it('is null for a value that is no address', () => {
    expect(registrableLabel('')).toBeNull();
    expect(registrableLabel('not a web address')).toBeNull();
  });
});

describe('the universe thresholds', () => {
  it('keeps municipalities and townships of 50,000 and counties of 100,000, largest first', () => {
    const units = [
      unit({ pid6: '900001', population: 49_999 }),
      unit({ pid6: '900002', population: 50_000 }),
      unit({ pid6: '900003', kind: 'county', population: 100_000 }),
      unit({ pid6: '900004', kind: 'county', population: 99_999 }),
      unit({ pid6: '900005', kind: 'township', population: 50_000 }),
      unit({ pid6: '900006', kind: 'other', population: 900_000 }),
      unit({ pid6: '900007', population: null }),
    ];
    expect(discoveryUniverse(units).map((u) => u.pid6)).toEqual(['900003', '900002', '900005']);
  });
});

describe('the pass names', () => {
  it('lists the universe, then the listed clients, then the file, each name once', () => {
    const universe = [unit({ name: 'SEATTLE CITY', state: 'WA', pid6: '999001' })];
    expect(
      discoverNames(
        universe,
        [
          { name: 'seattle', pid6: '999001' },
          { name: 'a2gov', pid6: '999002' },
        ],
        ['a2gov', 'emeryville'],
      ),
    ).toEqual([
      { name: 'seattle', pid6: '999001' },
      { name: 'cityofseattle', pid6: '999001' },
      { name: 'seattlewa', pid6: '999001' },
      { name: 'seattlegov', pid6: '999001' },
      { name: 'a2gov', pid6: '999002' },
      { name: 'emeryville', pid6: null },
    ]);
  });

  it('a names file line that is no client name is refused', () => {
    expect(parseNamesFile('emeryville\n\n  a2gov \n')).toEqual(['emeryville', 'a2gov']);
    expect(parseNamesFile('emeryville\nFixture_City\n')).toBeNull();
  });
});
