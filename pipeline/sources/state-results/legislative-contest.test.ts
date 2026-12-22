import { describe, it, expect } from 'vitest';
import type { ContestOffice, ContestElection, ParseContext } from '../../filings/types.ts';
import { resolveResultContest } from './contest.ts';
import type { ResultContestSource } from './contest.ts';
import type { ContestTally } from './types.ts';
import { bindGeneral, resolveLegislativeContest } from './legislative-contest.ts';

const wy: ResultContestSource = { id: 'wy-sos-results', resolver: 'inventory' };
const de: ResultContestSource = { id: 'de-sos-results', resolver: 'inventory' };
const vt: ResultContestSource = { id: 'vt-sos-results', resolver: 'inventory' };
const house: ContestOffice = {
  officeTypeId: 'state-house',
  title: 'State Representative, District 1',
  jurisdictionKey: 'state:WY',
  districtKey: 'tiger:sldl:56001',
  slug: 'fixture-house',
  seats: 1,
  placeholder: false,
};
const vote: ContestTally = {
  contestName: 'House District 1',
  districtText: null,
  jurisdictionText: null,
  electionLabel: 'General Election',
  magnitude: null,
  partyText: null,
  candidates: [{ name: 'Fixture', partyText: null, votes: 1, writeIn: false }],
  writeInTotal: 0,
};
const day = '2026-11-03';
const election: ContestElection = {
  key: 'fixture-election',
  officeSlug: house.slug,
  date: day,
  kind: 'general',
  party: null,
};
const parse: ParseContext = {
  state: 'WY',
  today: '2026-12-18',
  checkedAt: '2026-12-18T00:00:00.000Z',
  offices: [house],
  elections: [election],
  tracks: [],
  officeholders: [],
  districts: [],
  jurisdictions: [],
};
describe('general election binding', () => {
  it('requires one real office and only a compatible calendar contest', () => {
    expect(bindGeneral(house.slug, day, parse)?.electionKey).toBe(election.key);
    expect(bindGeneral(house.slug, '2024-11-05', parse)?.electionKey).toBeNull();
    for (const offices of [[], [house, house], [{ ...house, placeholder: true }]])
      expect(bindGeneral(house.slug, day, { ...parse, offices })).toBeNull();
    for (const wrong of ['2016-11-08', '2025-11-04', '2026-11-04', '2028-11-07', '2026-08-18'])
      expect(bindGeneral(house.slug, wrong, parse)).toBeNull();
    for (const elections of [
      [election, election],
      [{ ...election, party: 'democratic' }],
      [{ ...election, kind: 'special' as const }],
    ])
      expect(bindGeneral(house.slug, day, { ...parse, elections })).toBeNull();
  });
});
describe('exact legislative returns', () => {
  it('maps only the measured statewide sources and refuses mixed evidence', () => {
    const resolve = (item: ContestTally, ctx = parse, source = wy, date = day) =>
      resolveResultContest('WY', item, date, 'https://example.test/results', ctx, source);
    expect(resolve(vote)?.officeSlug).toBe(house.slug);
    for (const source of [
      de,
      { ...wy, severalPerDate: true },
      { ...wy, resolver: 'filing_map' as const },
    ])
      expect(resolve(vote, parse, source)).toBeNull();
    for (const item of [
      { contestName: 'House District 01' },
      { contestName: 'House District 1 special' },
      { districtText: '1' },
      { jurisdictionText: 'Albany' },
      { electionLabel: null },
      { partyText: 'Independent' },
      { magnitude: 2 },
      { candidates: [] },
    ])
      expect(resolve({ ...vote, ...item })).toBeNull();
    for (const item of [
      { seats: 2 },
      { title: 'State Senator, District 1' },
      { districtKey: 'tiger:sldl:10001' },
      { jurisdictionKey: 'state:DE' },
    ])
      expect(resolve(vote, { ...parse, offices: [{ ...house, ...item }] })).toBeNull();
    expect(
      resolve(vote, { ...parse, offices: [house, { ...house, slug: 'duplicate' }] }),
    ).toBeNull();
    expect(resolve(vote, parse, wy, '2020-11-03')).toBeNull();
    expect(
      resolveLegislativeContest('WY', { ...vote, contestName: 'Sheriff' }, day, parse, wy),
    ).toBeUndefined();
  });
  it('keeps the 2026 Wyoming district 6 off the regular Senate cycle', () => {
    const row = { ...vote, contestName: 'Senate District 6' };
    const ctx = {
      ...parse,
      offices: [
        {
          ...house,
          districtKey: 'tiger:sldu:56006',
          officeTypeId: 'state-senate',
          title: 'State Senator, District 6',
        },
      ],
    };
    expect(resolveLegislativeContest('WY', row, day, ctx, wy)).toBeNull();
    expect(resolveLegislativeContest('WY', row, '2024-11-05', ctx, wy)?.kind).toBe('general');
  });
  it('checks the primary date and party instead of using the other party on a sole calendar row', () => {
    const date = '2026-08-18';
    const row = { ...vote, partyText: 'Republican', electionLabel: 'Primary Election' };
    const rep = { ...election, kind: 'primary' as const, date, party: 'republican' };
    const dem = { ...rep, key: 'other-election', party: 'democratic' };
    const resolve = (elections: ContestElection[]) =>
      resolveLegislativeContest('WY', row, date, { ...parse, elections }, wy);
    expect(resolve([dem, rep])).toMatchObject({
      party: 'republican',
      kind: 'primary',
      electionKey: rep.key,
    });
    expect(resolve([dem])).toBeNull();
    expect(resolve([rep, rep])).toBeNull();
    expect(resolveLegislativeContest('WY', row, '2026-08-19', parse, wy)).toBeNull();
    expect(
      resolveLegislativeContest('WY', { ...row, partyText: null }, date, parse, wy),
    ).toBeNull();
  });
  it('separates Delaware primary and general labels and the two regular Senate groups', () => {
    const ctx = {
      ...parse,
      state: 'DE',
      offices: [
        {
          ...house,
          officeTypeId: 'state-senate',
          title: 'State Senator, District 1',
          districtKey: 'tiger:sldu:10001',
          jurisdictionKey: 'state:DE',
        },
      ],
    };
    const row = {
      ...vote,
      contestName: 'State Senator District 1',
      electionLabel: '2022 General Election',
    };
    expect(resolveLegislativeContest('DE', row, '2022-11-08', ctx, de)?.kind).toBe('general');
    expect(resolveLegislativeContest('DE', row, day, ctx, de)).toBeNull();
    expect(
      resolveLegislativeContest(
        'DE',
        { ...row, electionLabel: '2024 General Election' },
        '2024-11-05',
        ctx,
        de,
      ),
    ).toBeNull();
    expect(
      resolveLegislativeContest(
        'DE',
        { ...row, electionLabel: '2022 State Primary Election', partyText: 'Democratic Party' },
        '2022-09-13',
        ctx,
        de,
      ),
    ).toMatchObject({ party: 'democratic', kind: 'primary', electionKey: null });
  });
  it('uses full Vermont district names and seat counts, independent of the reporting town', () => {
    const district = {
      name: 'Addison-2 State House District',
      jurisdictionKey: 'state:VT',
      key: 'tiger:sldl:50A-2',
    };
    const office = {
      ...house,
      jurisdictionKey: 'state:VT',
      title: 'State Representative, District A-2',
      districtKey: district.key,
      seats: 2,
    };
    const ctx = { ...parse, state: 'VT', offices: [office], districts: [district] };
    const row = {
      ...vote,
      contestName: 'State Representative',
      districtText: 'Addison 2',
      jurisdictionText: 'Fixture town',
      magnitude: 2,
    };
    expect(resolveLegislativeContest('VT', row, day, ctx, vt)?.electionKey).toBe(election.key);
    for (const item of [
      { magnitude: 1 },
      { districtText: null },
      { districtText: 'Addison' },
      { districtText: 'Addison 3' },
    ])
      expect(resolveLegislativeContest('VT', { ...row, ...item }, day, ctx, vt)).toBeNull();
    expect(
      resolveLegislativeContest('VT', row, day, { ...ctx, districts: [district, district] }, vt),
    ).toBeNull();
  });

  it('places Vermont legislative primaries for major parties and directional district spellings', () => {
    const chs = {
      name: 'Chittenden South East Senatorial District',
      jurisdictionKey: 'state:VT',
      key: 'tiger:sldu:50CHS',
    };
    const senate = {
      ...house,
      officeTypeId: 'state-senate',
      jurisdictionKey: 'state:VT',
      title: 'State Senator, District CHS',
      districtKey: chs.key,
      slug: 'vt-senate-chs',
      seats: 3,
    };
    const ctx = { ...parse, state: 'VT', offices: [senate], districts: [chs], elections: [] };
    const primaryRow = {
      ...vote,
      contestName: 'State Senate',
      districtText: 'Chittenden-Southeast',
      electionLabel: 'Primary Election',
      magnitude: 3,
      partyText: 'Progressive',
    };
    expect(resolveLegislativeContest('VT', primaryRow, '2024-08-13', ctx, vt)).toEqual({
      officeSlug: 'vt-senate-chs',
      kind: 'primary',
      party: 'progressive',
      electionKey: null,
    });
    expect(
      resolveLegislativeContest(
        'VT',
        { ...primaryRow, partyText: 'Democratic' },
        '2022-08-09',
        ctx,
        vt,
      ),
    ).toEqual({
      officeSlug: 'vt-senate-chs',
      kind: 'primary',
      party: 'democratic',
      electionKey: null,
    });
    expect(
      resolveLegislativeContest('VT', { ...primaryRow, partyText: null }, '2024-08-13', ctx, vt),
    ).toBeNull();
  });
});
