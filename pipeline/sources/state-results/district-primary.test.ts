import { describe, expect, it } from 'vitest';
import type { ParseContext } from '../../filings/types.ts';
import { resolveResultContest } from './contest.ts';
import type { ContestTally } from './types.ts';

type State = 'CO' | 'RI' | 'CT';
const sources = { CO: 'co-sos-results', RI: 'ri-boe-results', CT: 'ct-sots-results' } as const;
const co = 'https://results.enr.clarityelections.com/CO/121727/12/reports/detailxml.zip';
function context(state: State, layer: 'cd' | 'sldu' | 'sldl' = 'sldl'): ParseContext {
  const jurisdictionKey = 'state:' + state;
  const key =
    'tiger:' +
    layer +
    ':' +
    { CT: '09', CO: '08', RI: '44' }[state] +
    (layer === 'cd' ? '01' : '001');
  const name =
    (layer === 'cd' ? 'Congressional' : layer === 'sldu' ? 'State Senate' : 'State House') +
    ' District 1';
  const title =
    layer === 'cd'
      ? 'U.S. Representative, Congressional District 1'
      : (state === 'CO' ? 'Colorado ' : '') +
        (layer === 'sldu' ? 'State Senator, District 1' : 'State Representative, District 1');
  return {
    state,
    today: '2026-12-01',
    checkedAt: '2026-12-01T00:00:00Z',
    jurisdictions: [
      { name: 'Fixture town', kind: 'township', key: 'census:990001', parentKey: null },
    ],
    districts: [{ key, name, jurisdictionKey }],
    offices: [
      {
        slug: 'fixture',
        districtKey: key,
        jurisdictionKey,
        officeTypeId:
          layer === 'cd' ? 'us-house' : layer === 'sldu' ? 'state-senate' : 'state-house',
        title,
        seats: 1,
        placeholder: false,
      },
    ],
    elections: [],
    tracks: [],
    officeholders: [],
  };
}
const ri: ContestTally = {
  contestName: 'Representative in General Assembly District 1',
  districtText: 'District 1',
  jurisdictionText: 'Fixture',
  electionLabel: 'Statewide Primary',
  magnitude: 1,
  partyText: 'DEM',
  candidates: [{ name: 'Fixture A', votes: 65, writeIn: false, partyText: 'DEM' }],
  writeInTotal: 0,
};
const colorado: ContestTally = {
  ...ri,
  contestName: 'State Representative - District 1 - Republican Party',
  districtText: null,
  jurisdictionText: null,
  electionLabel: '2024 Primary',
  partyText: 'Republican Party',
  candidates: ri.candidates.map((c) => ({ ...c, partyText: null })),
};
const ct: ContestTally = {
  ...ri,
  contestName: 'State Representative',
  districtText: '1',
  magnitude: null,
  electionLabel: 'Primary',
  partyText: 'Democratic',
  candidates: ri.candidates.map((c) => ({ ...c, partyText: 'Democratic' })),
};
function result(
  st: State,
  t: ContestTally,
  day: string,
  parse = context(st),
  url = co,
  county = false,
) {
  return resolveResultContest(st, t, day, url, parse, {
    id: sources[st],
    resolver: 'inventory',
    severalPerDate: county,
  });
}
const primary = {
  officeSlug: 'fixture',
  kind: 'primary',
  party: 'democratic',
  electionKey: null,
} as const;
describe('state archive district primaries', () => {
  it('checks RI party, title, district and candidate lines together, including one reporting town', () => {
    const date = '2024-09-10';
    expect(result('RI', ri, date)).toEqual(primary);
    expect(result('RI', ri, '2022-09-13')).toEqual(primary);
    expect(
      result(
        'RI',
        { ...ri, contestName: 'Senator in General Assembly District 1' },
        date,
        context('RI', 'sldu'),
      ),
    ).toEqual(primary);
    expect(
      result(
        'RI',
        { ...ri, contestName: 'Representative in Congress District 1' },
        date,
        context('RI', 'cd'),
      ),
    ).toEqual(primary);
    for (const patch of [
      { contestName: 'Representative District Committee District 1' },
      { districtText: 'District 2' },
      { partyText: 'REP' },
      { jurisdictionText: 'Unknown' },
      { magnitude: 2 },
      { writeInTotal: 65 },
    ])
      expect(result('RI', { ...ri, ...patch }, date)).toBeNull();
  });
  it('checks Colorado site, date, party heading, Congress and Senate stagger independently', () => {
    const day = '2024-06-25';
    const expected = { ...primary, party: 'republican' };
    expect(result('CO', colorado, day)).toEqual(expected);
    const area = { key: 'tiger:county:08031', jurisdictionKey: 'state:CO', name: 'Denver County' };
    const parse = context('CO');
    expect(
      result('CO', { ...colorado, jurisdictionText: 'Denver' }, day, {
        ...parse,
        districts: [...parse.districts, area],
      }),
    ).toEqual(expected);
    const federal = {
      ...colorado,
      contestName:
        'Representative to the 119th United States Congress - District 1 - Republican Party',
    };
    expect(result('CO', federal, day, context('CO', 'cd'))).toEqual(expected);
    expect(
      result(
        'CO',
        { ...federal, contestName: federal.contestName.replace('119th', '118th') },
        day,
        context('CO', 'cd'),
      ),
    ).toBeNull();
    const senate = { ...colorado, contestName: 'State Senator - District 1 - Republican Party' };
    expect(result('CO', senate, day, context('CO', 'sldu'))).toBeNull();
    expect(
      result(
        'CO',
        { ...senate, electionLabel: '2022 Primary' },
        '2022-06-28',
        context('CO', 'sldu'),
        co.replace('121727', '113964'),
      ),
    ).toEqual(expected);
    for (const bad of [
      co.replace('121727', '113964'),
      co.replace('/CO/', '/CO/Denver/'),
      co + '?fake=1',
    ])
      expect(result('CO', colorado, day, parse, bad)).toBeNull();
    expect(result('CO', { ...colorado, partyText: 'Democratic Party' }, day)).toBeNull();
    expect(result('CO', colorado, day, parse, co, true)).toBeNull();
  });
  it('binds a CT nomination only to a compatible primary for its own party', () => {
    const date = '2026-08-11';
    const parse = context('CT');
    const election = {
      date,
      kind: 'primary',
      officeSlug: 'fixture',
      key: 'fixture-primary',
      party: 'democratic',
    } as const;
    const opposite = { ...election, party: 'republican', key: 'other' } as const;
    expect(result('CT', ct, date, { ...parse, elections: [election, opposite] })).toEqual({
      ...primary,
      electionKey: election.key,
    });
    for (const elections of [
      [opposite],
      [election, election],
      [{ ...election, kind: 'general' as const }],
    ]) {
      expect(result('CT', ct, date, { ...parse, elections })).toBeNull();
    }
    for (const d of ['2020-08-11', '2026-09-01', '2026-11-03'])
      expect(result('CT', ct, d)).toBeNull();
    for (const d of ['2022-08-09', '2024-08-13', date])
      expect(result('CT', ct, d)).toEqual(primary);
    expect(
      result('CT', { ...ct, contestName: 'State Senator' }, '2024-08-13', context('CT', 'sldu')),
    ).toEqual(primary);
    expect(result('CT', ct, date, { ...parse, today: '2026-08-10' })).toBeNull();
    expect(
      result('CT', ct, date, { ...parse, offices: [...parse.offices, ...parse.offices] }),
    ).toBeNull();
    for (const patch of [
      { placeholder: true },
      { seats: 2 },
      { title: 'Other' },
      { jurisdictionKey: 'state:RI' },
    ])
      expect(
        result('CT', ct, date, {
          ...parse,
          offices: parse.offices.map((o) => ({ ...o, ...patch })),
        }),
      ).toBeNull();
  });
});
