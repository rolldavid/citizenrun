import { describe, expect, it } from 'vitest';
import type { ContestElection, ContestOffice, ParseContext } from '../../filings/types.ts';
import { resolveResultContest } from './contest.ts';
import type { InventoryResolveContext, ResultContestSource } from './contest.ts';
import { resolveSouthernContest } from './southern-contest.ts';
import type { ContestTally } from './types.ts';

const al: ResultContestSource = { id: 'al-sos-results', resolver: 'inventory' };
const nm: ResultContestSource = { id: 'nm-sos-results', resolver: 'inventory' };
const county = {
  key: 'census:100001',
  name: 'Autauga County',
  active: true,
  kind: 'county' as const,
  folded: 'autauga county',
  countyGeoids: ['01001'],
};
const inventory: InventoryResolveContext = { units: [county], rules: [], offices: [] };
const sheriff: ContestOffice = {
  slug: 'sheriff',
  title: 'Autauga County Sheriff',
  officeTypeId: 'sheriff',
  jurisdictionKey: county.key,
  districtKey: 'tiger:county:01001',
  seats: 1,
  placeholder: false,
};
const ballot: ContestTally = {
  contestName: 'AUTAUGA COUNTY SHERIFF',
  districtText: null,
  jurisdictionText: 'AUTAUGA',
  magnitude: null,
  electionLabel: '2026_GENERAL_ELECTION',
  partyText: null,
  candidates: [{ name: 'Fixture', partyText: 'REP', votes: 1, writeIn: false }],
  writeInTotal: 0,
};
const general: ContestElection = {
  kind: 'general',
  date: '2026-11-03',
  officeSlug: sheriff.slug,
  party: null,
  key: 'general',
};
const parse: ParseContext = {
  today: '2026-12-18',
  checkedAt: '2026-12-18T00:00:00Z',
  state: 'AL',
  offices: [sheriff],
  elections: [general],
  districts: [{ key: sheriff.districtKey, jurisdictionKey: county.key, name: county.name }],
  tracks: [],
  jurisdictions: [],
  officeholders: [],
};
const url = 'https://example.test/results';
describe('Alabama county workbooks', () => {
  const place = (
    tally = ballot,
    date = general.date,
    ctx = parse,
    inv: InventoryResolveContext | null = inventory,
  ) => resolveResultContest('AL', tally, date, url, ctx, al, inv);
  it('requires the same reporting county, exact single-seat district and office', () => {
    expect(place()).toEqual({
      officeSlug: 'sheriff',
      kind: 'general',
      party: null,
      electionKey: 'general',
    });
    for (const change of [
      { jurisdictionText: null },
      { jurisdictionText: 'BALDWIN' },
      { districtText: '1' },
      { magnitude: 2 },
      { electionLabel: '2026-Primary' },
      { partyText: 'REP' },
      { contestName: 'AUTAUGA COUNTY SHERIFF (SPECIAL)' },
      { contestName: 'STATE REPRESENTATIVE, DISTRICT 71' },
      { candidates: [{ name: 'Fixture', partyText: null, votes: 1, writeIn: true }] },
    ])
      expect(place({ ...ballot, ...change })).toBeNull();
    for (const units of [
      [county, county],
      [{ ...county, active: false }],
      [{ ...county, countyGeoids: ['01003'] }],
      [{ ...county, countyGeoids: ['01001', '01003'] }],
    ])
      expect(place(ballot, general.date, parse, { ...inventory, units })).toBeNull();
    expect(place(ballot, general.date, parse, null)).toBeNull();
    expect(place(ballot, '2026-11-04')).toBeNull();
    expect(place({ ...ballot, electionLabel: '2024-General' }, '2024-11-05')).toBeNull();
    expect(
      place({ ...ballot, electionLabel: '2022-General' }, '2022-11-08')?.electionKey,
    ).toBeNull();
  });
  it('distinguishes shared roles and their different regular cycles', () => {
    for (const [role, title, officeTypeId, date] of [
      ['CIRCUIT CLERK, AUTAUGA COUNTY', 'Circuit Clerk', 'county-row-other', '2024-11-05'],
      ['AUTAUGA COUNTY JUDGE OF PROBATE', 'Probate Judge', 'trial-judge', '2024-11-05'],
      ['AUTAUGA COUNTY CORONER', 'Coroner', 'county-row-other', '2022-11-08'],
      ['AUTAUGA COUNTY TAX COLLECTOR', 'Tax Collector', 'county-treasurer', '2020-11-03'],
      ['AUTAUGA COUNTY TAX ASSESSOR', 'Tax Assessor', 'county-assessor', '2020-11-03'],
      [
        'AUTAUGA COUNTY REVENUE COMMISSIONER',
        'Revenue Commissioner',
        'county-assessor',
        '2020-11-03',
      ],
    ] as const) {
      const item = { ...ballot, contestName: role, electionLabel: date.slice(0, 4) + '-General' };
      const target = { ...sheriff, slug: 'target', title: 'Autauga County ' + title, officeTypeId };
      const other = { ...target, slug: 'other', title: 'Autauga County Other' };
      expect(place(item, date, { ...parse, offices: [other] })).toBeNull();
      expect(place(item, date, { ...parse, offices: [target, other] })?.officeSlug).toBe('target');
    }
  });
  it('uses only the stated primary party and measured regular date', () => {
    const item = { ...ballot, electionLabel: '2026_PRIMARY_ELECTION', partyText: 'DEM' };
    expect(place(item, '2026-05-19')).toMatchObject({ kind: 'primary', party: 'democratic' });
    expect(place({ ...item, partyText: null }, '2026-05-19')).toBeNull();
    expect(place(item, '2026-06-16')).toBeNull();
    expect(place({ ...item, electionLabel: '2018-Primary' }, '2018-06-05')?.party).toBe(
      'democratic',
    );
    expect(place({ ...item, electionLabel: '2022-Primary' }, '2022-05-24')).toMatchObject({
      kind: 'primary',
      party: 'democratic',
    });
    expect(
      place(
        { ...item, electionLabel: '2026_PRIMARY_RUNOFF_ELECTION', partyText: 'REP' },
        '2026-06-16',
      ),
    ).toMatchObject({ kind: 'primary_runoff', party: 'republican' });
    expect(
      place({ ...item, electionLabel: '2022-Primary-Runoff', partyText: 'REP' }, '2022-06-21'),
    ).toMatchObject({ kind: 'primary_runoff', party: 'republican' });
    // Off-cycle year for Sheriff (4-year midterm cycle) stays null even in a valid runoff.
    expect(
      place({ ...item, electionLabel: '2020-Primary-Runoff', partyText: 'REP' }, '2020-07-14'),
    ).toBeNull();
  });
});
describe('New Mexico statewide contest IDs', () => {
  const house = {
    ...sheriff,
    slug: 'house',
    officeTypeId: 'state-house',
    jurisdictionKey: 'state:NM',
    districtKey: 'tiger:sldl:35008',
    title: 'New Mexico State Representative, District 8',
  };
  const district = {
    key: house.districtKey,
    jurisdictionKey: house.jurisdictionKey,
    name: 'State House District 8',
  };
  const election: ContestElection = {
    officeSlug: house.slug,
    key: 'rep',
    kind: 'primary',
    date: '2026-06-02',
    party: 'republican',
  };
  const ctx = {
    ...parse,
    state: 'NM',
    offices: [house],
    districts: [district],
    elections: [election],
  };
  const item = {
    ...ballot,
    contestName: 'State Representative',
    districtText: '8',
    jurisdictionText: 'Valencia',
    electionLabel: 'Primary',
    partyText: 'Republican',
    magnitude: 1,
  };
  const place = (
    change: Partial<ContestTally> = {},
    context: ParseContext = ctx,
    date = election.date,
  ) => resolveResultContest('NM', { ...item, ...change }, date, url, context, nm);
  it('uses the numbered district irrespective of the sole reporting county and excludes an off-cycle Senate primary', () => {
    expect(place()).toEqual({
      officeSlug: 'house',
      kind: 'primary',
      party: 'republican',
      electionKey: 'rep',
    });
    expect(
      place({ jurisdictionText: null }, { ...ctx, elections: [] }, '2024-06-04')?.electionKey,
    ).toBeNull();
    const senate = {
      ...house,
      slug: 'senate',
      officeTypeId: 'state-senate',
      districtKey: 'tiger:sldu:35008',
      title: 'New Mexico State Senator, District 8',
    };
    const context = {
      ...ctx,
      offices: [senate],
      districts: [{ ...district, key: senate.districtKey, name: 'State Senate District 8' }],
    };
    expect(place({ contestName: 'State Senate' }, context)).toBeNull();
    expect(place({ contestName: 'State Senate' }, context, '2024-06-04')?.officeSlug).toBe(
      'senate',
    );
    expect(place({ contestName: 'State Senator' }, context, '2024-06-04')?.officeSlug).toBe(
      'senate',
    );
    expect(place({}, { ...ctx, elections: [] }, '2022-06-07')?.officeSlug).toBe('house');
    expect(place({}, ctx, '2020-06-02')).toBeNull();
  });
  it('refuses mismatched labels, parties, dates, ambiguous seats and conflicting calendars', () => {
    for (const change of [
      { districtText: '08' },
      { districtText: '71' },
      { magnitude: null },
      { magnitude: 2 },
      { electionLabel: 'Special' },
      { partyText: null },
      { partyText: 'REP' },
      { partyText: 'Democratic' },
    ])
      expect(place(change)).toBeNull();
    for (const elections of [
      [election, election],
      [{ ...election, key: '' }],
      [{ ...election, kind: 'special' as const }],
      [{ ...election, party: null }],
    ])
      expect(place({}, { ...ctx, elections })).toBeNull();
    for (const offices of [
      [house, { ...house, slug: 'other' }],
      [{ ...house, seats: 2 }],
      [{ ...house, placeholder: true }],
      [{ ...house, title: 'House 8' }],
      [{ ...house, jurisdictionKey: 'state:AL' }],
    ])
      expect(place({}, { ...ctx, offices })).toBeNull();
    expect(place({}, { ...ctx, districts: [district, district] })).toBeNull();
    expect(place({}, { ...ctx, today: '2026-06-01' })).toBeNull();
  });
  it('guards source identity and delegates unrelated feeds or titles', () => {
    for (const source of [
      al,
      { ...nm, severalPerDate: true },
      { ...nm, resolver: 'filing_map' as const },
    ])
      expect(resolveSouthernContest('NM', item, election.date, ctx, source)).toBeNull();
    expect(resolveSouthernContest('NM', item, election.date, ctx, undefined)).toBeUndefined();
    expect(
      resolveSouthernContest(
        'NM',
        { ...item, contestName: 'County Commissioner' },
        election.date,
        ctx,
        nm,
      ),
    ).toBeUndefined();
  });

  it('places 2026-11-03 contested and unopposed NM House seats plus Senate District 33 while refusing off-cycle Senate districts', () => {
    const general2026: ContestElection = {
      officeSlug: house.slug,
      key: 'nm-house-8|2026-11-03|general|',
      kind: 'general',
      date: '2026-11-03',
      party: null,
    };
    const senate33: ContestOffice = {
      ...house,
      slug: 'nm-new-mexico-state-senate-district-33',
      officeTypeId: 'state-senate',
      districtKey: 'tiger:sldu:35033',
      title: 'New Mexico State Senator, District 33',
    };
    const senate8: ContestOffice = {
      ...house,
      slug: 'nm-new-mexico-state-senate-district-8',
      officeTypeId: 'state-senate',
      districtKey: 'tiger:sldu:35008',
      title: 'New Mexico State Senator, District 8',
    };
    const ctx2026: ParseContext = {
      ...ctx,
      today: '2026-12-26',
      offices: [house, senate33, senate8],
      districts: [
        district,
        {
          key: senate33.districtKey,
          jurisdictionKey: 'state:NM',
          name: 'State Senate District 33',
        },
        {
          key: senate8.districtKey,
          jurisdictionKey: 'state:NM',
          name: 'State Senate District 8',
        },
      ],
      elections: [general2026],
    };

    // Unopposed single-name House seat on 2026-11-03.
    expect(
      place(
        {
          electionLabel: 'General',
          partyText: null,
          jurisdictionText: null,
          candidates: [{ name: 'Unopposed Rep', partyText: 'REP', votes: 9200, writeIn: false }],
        },
        ctx2026,
        '2026-11-03',
      ),
    ).toEqual({
      officeSlug: 'house',
      kind: 'general',
      party: null,
      electionKey: 'nm-house-8|2026-11-03|general|',
    });

    // Senate District 33 vacancy election on 2026-11-03 resolves cleanly; off-cycle District 8 stays null.
    expect(
      place(
        {
          contestName: 'State Senator',
          districtText: '33',
          electionLabel: 'General',
          partyText: null,
          jurisdictionText: null,
        },
        ctx2026,
        '2026-11-03',
      ),
    ).toEqual({
      officeSlug: 'nm-new-mexico-state-senate-district-33',
      kind: 'general',
      party: null,
      electionKey: null,
    });
    expect(
      place(
        {
          contestName: 'State Senator',
          districtText: '8',
          electionLabel: 'General',
          partyText: null,
          jurisdictionText: null,
        },
        ctx2026,
        '2026-11-03',
      ),
    ).toBeNull();
  });
});
