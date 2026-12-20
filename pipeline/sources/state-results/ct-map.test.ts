import { describe, expect, it } from 'vitest';
import type { ContestOffice, ParseContext } from '../../filings/types.ts';
import type { ContestTally } from './types.ts';
import { resolveResultContest } from './contest.ts';
import { resolveCtGeneral } from './ct-map.ts';

const day = '2024-11-05';
const tally: ContestTally = {
  contestName: 'State Representative',
  districtText: '151',
  jurisdictionText: 'Fixture Town',
  partyText: null,
  electionLabel: 'General',
  magnitude: null,
  candidates: [
    { name: 'Fixture Candidate', partyText: 'Fixture Party', votes: 10, writeIn: false },
  ],
  writeInTotal: 0,
};
const office: ContestOffice = {
  jurisdictionKey: 'state:CT',
  slug: 'fixture-house',
  officeTypeId: 'state-house',
  districtKey: 'tiger:sldl:09151',
  title: 'State Representative, District 151',
  seats: 1,
  placeholder: false,
};
const parse: ParseContext = {
  state: 'CT',
  today: '2026-12-01',
  checkedAt: '2026-12-01T12:00:00.000Z',
  offices: [office],
  elections: [],
  districts: [],
  jurisdictions: [],
  tracks: [],
  officeholders: [],
};

describe('Connecticut district returns', () => {
  it('uses only statewide Connecticut exports with a named choice', () => {
    const source = { id: 'ct-sots-results', resolver: 'inventory' } as const;
    const url = 'https://example.test/results';
    expect(resolveResultContest('CT', tally, day, url, parse, source)?.officeSlug).toBe(
      office.slug,
    );
    expect(
      resolveResultContest('CT', tally, day, url, parse, { ...source, severalPerDate: true }),
    ).toBeNull();
    expect(
      resolveResultContest('CT', tally, day, url, parse, { ...source, id: 'vt-sos-results' }),
    ).toBeNull();
    expect(
      resolveResultContest('CT', { ...tally, candidates: [] }, day, url, parse, source),
    ).toBeNull();
  });
  it('places a single-town district on the state seat and retains the calendar key only when verified', () => {
    const general = { officeSlug: office.slug, kind: 'general' as const, party: null };
    expect(resolveCtGeneral(tally, '2022-11-08', parse)).toEqual({ ...general, electionKey: null });
    const election = { ...general, date: day, key: 'fixture-key' };
    expect(resolveCtGeneral(tally, day, { ...parse, elections: [election] })).toEqual({
      ...general,
      electionKey: election.key,
    });
    expect(
      resolveCtGeneral(tally, day, { ...parse, elections: [{ ...election, kind: 'special' }] }),
    ).toBeNull();
  });
  it.each([
    ['State Senator', '36', 'state-senate', 'tiger:sldu:09036', 'State Senator, District 36'],
    [
      'Representative in Congress',
      '5',
      'us-house',
      'tiger:cd:0905',
      'U.S. Representative, Congressional District 5',
    ],
  ] as const)(
    'requires the exact %s district and layer',
    (contestName, districtText, officeTypeId, districtKey, title) => {
      const race = { ...tally, contestName, districtText, jurisdictionText: null };
      const ctx = {
        ...parse,
        offices: [{ ...office, slug: officeTypeId, officeTypeId, districtKey, title }],
      };
      expect(resolveCtGeneral(race, day, ctx)?.officeSlug).toBe(officeTypeId);
      expect(resolveCtGeneral({ ...race, jurisdictionText: 'Fixture Town' }, day, ctx)).toBeNull();
      expect(resolveCtGeneral(race, day, parse)).toBeNull();
    },
  );
  it('holds prior maps, off-cycle general labels, partial terms and unsupported ballots', () => {
    for (const date of ['2020-11-03', '2023-11-07', '2024-11-06', '2025-02-25'])
      expect(resolveCtGeneral(tally, date, parse)).toBeNull();
    for (const patch of [
      { contestName: 'State Representative Full Term' },
      { contestName: 'First Selectman' },
      { electionLabel: 'Special' },
      { electionLabel: 'Primary' },
      { electionLabel: null },
      { partyText: 'Democratic' },
      { magnitude: 2 },
      { districtText: null },
      { districtText: '0151' },
      { districtText: '151A' },
    ])
      expect(resolveCtGeneral({ ...tally, ...patch }, day, parse)).toBeNull();
  });
  it('requires one exact nonplaceholder, single-seat office in the correct jurisdiction', () => {
    for (const patch of [
      { title: 'State Representative, District 15' },
      { officeTypeId: 'us-house' },
      { seats: null },
      { seats: 2 },
      { placeholder: true },
      { districtKey: 'tiger:sldu:09151' },
      { jurisdictionKey: 'state:RI' },
    ])
      expect(
        resolveCtGeneral(tally, day, { ...parse, offices: [{ ...office, ...patch }] }),
      ).toBeNull();
    expect(resolveCtGeneral(tally, day, { ...parse, state: 'RI' })).toBeNull();
    expect(
      resolveCtGeneral(tally, day, {
        ...parse,
        offices: [office, { ...office, slug: 'duplicate' }],
      }),
    ).toBeNull();
  });
});
