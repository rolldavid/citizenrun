import { describe, expect, it } from 'vitest';
import type { ParseContext } from '../../filings/types.ts';
import type { InventoryResolveContext, ResultContestSource } from './contest.ts';
import { resolveEnhancedCounty } from './enhanced-county.ts';
import type { ContestTally } from './types.ts';

const source: ResultContestSource = {
  id: 'enhanced-voting',
  resolver: 'inventory',
  severalPerDate: true,
};
const idPrimary = '2026-05-19',
  general = '2026-11-03',
  waPrimary = '2026-08-04';
const idSite = 'https://results.voteidaho.gov/results/public/api/elections/ada-county-id/';
const waSite = 'https://results.votewa.gov/results/public/api/elections/asotin-county-wa/';
const tally: ContestTally = {
  contestName: 'County Assessor - Republican',
  jurisdictionText: 'Ada County',
  districtText: null,
  partyText: 'Republican',
  electionLabel: 'Primary Election - May 19, 2026',
  magnitude: 1,
  candidates: [{ name: 'Fixture Candidate', votes: 10, partyText: 'Republican', writeIn: false }],
  writeInTotal: 0,
};
function fixture(state: 'ID' | 'WA') {
  const id = state === 'ID';
  const key = 'census:990001',
    name = id ? 'Ada County' : 'Asotin County',
    fips = id ? '16001' : '53003';
  const unit = {
    key,
    name,
    kind: 'county' as const,
    folded: name.toLowerCase(),
    active: true,
    countyGeoids: [fips],
  };
  const office = {
    slug: 'fixture-assessor',
    title: name + ' Assessor',
    officeTypeId: 'county-assessor',
    jurisdictionKey: key,
    districtKey: 'tiger:county:' + fips,
    placeholder: false,
    seats: 1,
  };
  const primary = {
    key: 'primary',
    officeSlug: office.slug,
    kind: 'primary' as const,
    party: id ? 'republican' : null,
    date: id ? idPrimary : waPrimary,
  };
  const parse: ParseContext = {
    state,
    today: '2026-12-18',
    checkedAt: '2026-12-18T00:00:00.000Z',
    jurisdictions: [{ key, name, kind: 'county', parentKey: null }],
    districts: [{ key: office.districtKey, jurisdictionKey: key, name }],
    offices: [office],
    elections: [
      primary,
      { ...primary, key: 'general', kind: 'general', party: null, date: general },
      ...(id ? [{ ...primary, key: 'other', party: 'democratic' }] : []),
    ],
    tracks: [],
    officeholders: [],
  };
  const inventory: InventoryResolveContext = { units: [unit], offices: [], rules: [] };
  return { unit, office, primary, parse, inventory };
}
const id = fixture('ID'),
  wa = fixture('WA');
function match(
  change: Partial<ContestTally> = {},
  context: Partial<ParseContext> = {},
  url = idSite + 'may2026/data',
  inventory: InventoryResolveContext | null = id.inventory,
) {
  return resolveEnhancedCounty(
    'ID',
    { ...tally, ...change },
    idPrimary,
    url,
    { ...id.parse, ...context },
    source,
    inventory,
  );
}
describe('Enhanced Voting countywide results', () => {
  it('agrees on the Idaho party in both printed fields and the calendar', () => {
    for (const contestName of [
      'County Assessor - Republican',
      'County Assessor- Republican',
      'County Assessor-REP',
    ]) {
      expect(match({ contestName })).toEqual({
        officeSlug: id.office.slug,
        electionKey: 'primary',
        party: 'republican',
        kind: 'primary',
      });
    }
    expect(
      match({ contestName: 'County Assessor - Democratic', partyText: 'Democratic' }),
    ).toMatchObject({ party: 'democratic', electionKey: 'other' });
    expect(match({ contestName: 'County Assessor - DEM', partyText: 'Democratic' })).toMatchObject({
      party: 'democratic',
      electionKey: 'other',
    });
    const sheriffOffice = {
      ...id.office,
      slug: 'fixture-sheriff',
      title: 'Ada County Sheriff',
      officeTypeId: 'sheriff',
    };
    const prosecutorOffice = {
      ...id.office,
      slug: 'fixture-prosecutor',
      title: 'Ada County Prosecuting Attorney',
      officeTypeId: 'district-attorney',
    };
    expect(
      match(
        { contestName: 'County Sheriff - Republican', partyText: 'Republican' },
        {
          offices: [sheriffOffice],
          elections: [{ ...id.primary, officeSlug: sheriffOffice.slug, key: 'sheriff-rep' }],
        },
      ),
    ).toEqual({
      officeSlug: sheriffOffice.slug,
      electionKey: 'sheriff-rep',
      party: 'republican',
      kind: 'primary',
    });
    expect(
      match(
        { contestName: 'County Prosecuting Attorney - DEM', partyText: 'Democratic' },
        {
          offices: [prosecutorOffice],
          elections: [
            {
              ...id.primary,
              officeSlug: prosecutorOffice.slug,
              party: 'democratic',
              key: 'prosecutor-dem',
            },
          ],
        },
      ),
    ).toEqual({
      officeSlug: prosecutorOffice.slug,
      electionKey: 'prosecutor-dem',
      party: 'democratic',
      kind: 'primary',
    });
    for (const change of [
      { partyText: 'Democratic' },
      { partyText: null },
      { contestName: 'County Assessor' },
      { magnitude: 2 },
      { districtText: 'District 1' },
      { electionLabel: 'General Election - November 3, 2026' },
    ])
      expect(match(change)).toBeNull();
    for (const elections of [
      [],
      [id.primary, id.primary],
      [{ ...id.primary, party: null }],
      [{ ...id.primary, kind: 'general' as const }],
    ])
      expect(match({}, { elections })).toBeNull();
  });
  it('binds the unpartied WA primary and the Idaho general to their exact source dates', () => {
    const candidate = {
      ...tally,
      contestName: 'Assessor',
      partyText: null,
      electionLabel: '2026 Primary',
      jurisdictionText: 'Asotin County',
    };
    const run = (t: ContestTally, date: string) =>
      resolveEnhancedCounty(
        'WA',
        t,
        date,
        waSite + '20260804/data',
        wa.parse,
        source,
        wa.inventory,
      );
    expect(run(candidate, waPrimary)).toMatchObject({
      kind: 'primary',
      party: null,
      electionKey: 'primary',
    });
    expect(run({ ...candidate, partyText: 'Democratic' }, waPrimary)).toBeNull();
    expect(run(candidate, '2026-08-26')).toBeNull();
    const row = {
      ...tally,
      contestName: 'County Assessor',
      partyText: 'Nonpartisan',
      electionLabel: 'General Election - November 3, 2026',
      magnitude: null,
    };
    expect(
      resolveEnhancedCounty(
        'ID',
        row,
        general,
        idSite + 'nov2026/data',
        id.parse,
        source,
        id.inventory,
      ),
    ).toMatchObject({ kind: 'general', party: null, electionKey: 'general' });
    expect(
      resolveEnhancedCounty(
        'ID',
        { ...row, partyText: 'Democratic' },
        general,
        idSite + 'nov2026/data',
        id.parse,
        source,
        id.inventory,
      ),
    ).toBeNull();
  });
  it('requires a unique county, matching site, census unit, FIPS and exact one-seat office', () => {
    for (const change of [
      { state: 'WA' },
      { today: '2026-05-18' },
      { jurisdictions: [] },
      { districts: [] },
      { offices: [id.office, id.office] },
    ])
      expect(match({}, change)).toBeNull();
    for (const change of [
      { title: 'Ada County Clerk' },
      { districtKey: 'tiger:county:16003' },
      { officeTypeId: 'county-row-other' },
      { seats: 2 },
      { placeholder: true },
    ])
      expect(match({}, { offices: [{ ...id.office, ...change }] })).toBeNull();
    const url = idSite + 'may2026/data';
    for (const bad of [
      url.replace('ada-county-id', 'id'),
      url.replace('ada-county', 'adams-county'),
      url.replace('may2026', 'nov2026'),
      url.replace('voteidaho.gov', 'example.invalid'),
    ])
      expect(match({}, {}, bad)).toBeNull();
    for (const units of [
      [],
      [id.unit, id.unit],
      [{ ...id.unit, active: false }],
      [{ ...id.unit, countyGeoids: ['16003'] }],
    ])
      expect(match({}, {}, url, { ...id.inventory, units })).toBeNull();
    expect(match({}, {}, url, null)).toBeNull();
  });
  it('leaves statewide, district, recall and unrelated sources outside these rules', () => {
    for (const contestName of [
      'County Commissioner District 1',
      'Recall of County Assessor',
      'State Senator District 2',
      'County Assessor District 1',
    ])
      expect(match({ contestName })).toBeUndefined();
    expect(
      resolveEnhancedCounty(
        'ID',
        tally,
        idPrimary,
        idSite + 'may2026/data',
        id.parse,
        { ...source, id: 'id-results' },
        id.inventory,
      ),
    ).toBeUndefined();
  });
});
