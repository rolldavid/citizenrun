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

describe('Connecticut municipal election returns', () => {
  const source = { id: 'ct-sots-results', resolver: 'inventory' } as const;
  const key = 'census:991234';
  const districtKey = 'tiger:cousub:0911000123';
  const unit = { key, name: 'Fixture town', kind: 'township', parentKey: null };
  const area = { key: districtKey, jurisdictionKey: key, name: unit.name };
  const seat = {
    slug: 'ct-fixture-first-selectman',
    title: 'First selectman, Fixture town',
    jurisdictionKey: key,
    districtKey,
    officeTypeId: 'township-board',
    seats: 1,
    placeholder: false,
  };
  const ctx = { ...parse, jurisdictions: [unit], districts: [area], offices: [seat] };
  const ballot = {
    ...tally,
    contestName: 'First Selectman',
    jurisdictionText: 'Fixture',
    districtText: 'Fixture',
    electionLabel: 'Municipal',
  };
  const date = '2025-11-04';
  const place = (row: ContestTally, context: ParseContext, day = date) =>
    resolveResultContest('CT', row, day, 'https://example.test/results', context, source);
  it.each([
    ['2019-11-05', 'Municipal'],
    ['2021-11-02', 'Municipal'],
    ['2023-11-07', 'General'],
    [date, 'Municipal'],
  ])('uses the reviewed regular election date and label for %s', (day, electionLabel) => {
    expect(place({ ...ballot, electionLabel }, ctx, day)).toEqual({
      officeSlug: seat.slug,
      kind: 'general',
      party: null,
      electionKey: null,
    });
  });
  it.each([
    ['City/Town Treasurer', 'Town treasurer'],
    ['Tax Collector', 'Collector of taxes'],
    ['City/Town Clerk', 'Town clerk'],
  ])('requires the separate title and type for %s', (contestName, title) => {
    const r = { ...ballot, contestName };
    const o = { ...seat, officeTypeId: 'township-officer', title: title + ', Fixture town' };
    const c = { ...ctx, offices: [o] };
    expect(place(r, c)?.officeSlug).toBe(o.slug);
    expect(place(r, ctx)).toBeNull();
    if (contestName === 'City/Town Clerk') expect(place(r, c, '2021-11-02')).toBeNull();
  });
  it('holds other ballots, split territories, multi-seat contests and unverified votes', () => {
    for (const patch of [
      { contestName: 'Selectman' },
      { contestName: 'First Selectman Partial Term' },
      { contestName: 'Registrar of Voters' },
      { electionLabel: 'Primary' },
      { electionLabel: 'General' },
      { electionLabel: 'Special' },
      { partyText: 'DEM' },
      { jurisdictionText: null },
      { districtText: null },
      { districtText: 'Fixture - 1st Taxing' },
      { magnitude: 2 },
      { candidates: tally.candidates.map((c) => ({ ...c, votes: 0 })) },
    ])
      expect(place({ ...ballot, ...patch }, ctx)).toBeNull();
    for (const day of ['2019-05-06', '2023-12-26', '2025-11-03', '2023-11-07'])
      expect(place(ballot, ctx, day)).toBeNull();
    expect(place(ballot, { ...ctx, today: '2025-11-03' })).toBeNull();
  });
  it('holds an ambiguous place, conflicting area or seat and mismatched election calendar', () => {
    for (const patch of [
      {
        jurisdictions: [
          unit,
          { ...unit, key: 'census:111222', name: 'Fixture borough', kind: 'city' },
        ],
      },
      { jurisdictions: [unit, unit] },
      { districts: [area, area] },
      { districts: [{ ...area, name: 'Other town' }] },
      { districts: [{ ...area, key: 'tiger:place:0900001' }] },
      { offices: [seat, seat] },
      ...[
        { seats: 2 },
        { placeholder: true },
        { districtKey: 'other' },
        { officeTypeId: 'township-officer' },
        { title: 'Other, Fixture town' },
      ].map((change) => ({ offices: [{ ...seat, ...change }] })),
    ])
      expect(place(ballot, { ...ctx, ...patch })).toBeNull();
    const election = {
      key: 'fixture',
      officeSlug: seat.slug,
      kind: 'general' as const,
      party: null,
      date,
    };
    expect(place(ballot, { ...ctx, elections: [election] })?.electionKey).toBe('fixture');
    for (const elections of [
      [election, election],
      [{ ...election, kind: 'special' as const }],
      [{ ...election, party: 'democratic' }],
    ])
      expect(place(ballot, { ...ctx, elections })).toBeNull();
  });

  it('places CT city Mayor on municipal dates and CT statewide executives on even-year generals', () => {
    const cityKey = 'census:995678';
    const cityUnit = { key: cityKey, name: 'Hartford city', kind: 'city', parentKey: null };
    const mayorSeat: ContestOffice = {
      slug: 'ct-hartford-mayor',
      title: 'Mayor, Hartford city',
      jurisdictionKey: cityKey,
      districtKey: 'tiger:place:0937000',
      officeTypeId: 'mayor',
      seats: 1,
      placeholder: false,
    };
    const govSeat: ContestOffice = {
      slug: 'ct-governor',
      title: 'Governor of Connecticut',
      jurisdictionKey: 'state:CT',
      districtKey: 'tiger:state:09',
      officeTypeId: 'governor',
      seats: 1,
      placeholder: false,
    };
    const extended: ParseContext = {
      ...ctx,
      jurisdictions: [cityUnit],
      offices: [mayorSeat, govSeat],
    };
    expect(
      place(
        {
          ...ballot,
          contestName: 'Mayor',
          jurisdictionText: 'Hartford',
          districtText: 'Hartford',
          electionLabel: 'General',
        },
        extended,
        '2023-11-07',
      ),
    ).toEqual({
      officeSlug: 'ct-hartford-mayor',
      kind: 'general',
      party: null,
      electionKey: null,
    });
    expect(
      resolveCtGeneral(
        {
          ...tally,
          contestName: 'Governor and Lieutenant Governor',
          districtText: null,
          jurisdictionText: null,
        },
        '2022-11-08',
        extended,
      ),
    ).toEqual({
      officeSlug: 'ct-governor',
      kind: 'general',
      party: null,
      electionKey: null,
    });
  });

  it('places 2025 municipal town boards, Hartford and Waterbury charter offices, registrars, and probate judges', () => {
    const hartfordKey = 'census:995678';
    const waterburyKey = 'census:995679';
    const richCtx: ParseContext = {
      ...ctx,
      jurisdictions: [
        unit,
        { key: hartfordKey, name: 'Hartford city', kind: 'city', parentKey: null },
        { key: waterburyKey, name: 'Waterbury city', kind: 'city', parentKey: null },
      ],
      offices: [
        seat,
        {
          slug: 'ct-fixture-baa',
          title: 'Board of assessment appeals member, Fixture town',
          jurisdictionKey: key,
          districtKey,
          officeTypeId: 'township-officer',
          seats: 3,
          placeholder: false,
        },
        {
          slug: 'ct-fixture-selectman',
          title: 'Selectman, Fixture town',
          jurisdictionKey: key,
          districtKey,
          officeTypeId: 'township-board',
          seats: 2,
          placeholder: false,
        },
        {
          slug: 'ct-fixture-registrar',
          title: 'Registrar of voters, Fixture town',
          jurisdictionKey: key,
          districtKey,
          officeTypeId: 'township-officer',
          seats: 2,
          placeholder: false,
        },
        {
          slug: 'ct-hartford-registrar',
          title: 'Registrar of voters, Hartford city',
          jurisdictionKey: hartfordKey,
          districtKey: 'tiger:place:0937000',
          officeTypeId: 'city-officer',
          seats: 2,
          placeholder: false,
        },
        {
          slug: 'ct-hartford-council',
          title: 'Court of Common Council member, Hartford city',
          jurisdictionKey: hartfordKey,
          districtKey: 'tiger:place:0937000',
          officeTypeId: 'city-council',
          seats: 9,
          placeholder: false,
        },
        {
          slug: 'ct-hartford-treasurer',
          title: 'City treasurer, Hartford city',
          jurisdictionKey: hartfordKey,
          districtKey: 'tiger:place:0937000',
          officeTypeId: 'city-officer',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ct-hartford-constables',
          title: 'Constable, Hartford city',
          jurisdictionKey: hartfordKey,
          districtKey: 'tiger:place:0937000',
          officeTypeId: 'city-officer',
          seats: 7,
          placeholder: false,
        },
        {
          slug: 'ct-hartford-boe',
          title: 'Hartford Board of Education',
          jurisdictionKey: 'census:999001',
          districtKey: 'tiger:unsd:0901920',
          officeTypeId: 'school-board',
          seats: 4,
          placeholder: false,
        },
        {
          slug: 'ct-waterbury-aldermen-1',
          title: 'Board of Aldermen member, Waterbury city District 1',
          jurisdictionKey: waterburyKey,
          districtKey: 'parent_fallback:census:995679:district-1',
          officeTypeId: 'city-council',
          seats: 3,
          placeholder: false,
        },
        {
          slug: 'ct-waterbury-sheriff',
          title: 'City sheriff, Waterbury city',
          jurisdictionKey: waterburyKey,
          districtKey: 'tiger:place:0980000',
          officeTypeId: 'city-officer',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ct-waterbury-boe',
          title: 'Waterbury Board of Education',
          jurisdictionKey: 'census:999002',
          districtKey: 'tiger:unsd:0904830',
          officeTypeId: 'school-board',
          seats: 10,
          placeholder: false,
        },
        {
          slug: 'ct-probate-10',
          title: 'Judge of probate, Farmington Regional Probate District',
          jurisdictionKey: 'state:CT',
          districtKey: 'union:ct:court-probate-farmington-regional',
          officeTypeId: 'trial-judge',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ct-probate-39',
          title: 'Judge of probate, West Haven city',
          jurisdictionKey: 'census:995680',
          districtKey: 'tiger:place:0982800',
          officeTypeId: 'trial-judge',
          seats: 1,
          placeholder: false,
        },
      ],
    };

    expect(place({ ...ballot, contestName: 'Board of Assessment Appeals' }, richCtx)).toEqual({
      officeSlug: 'ct-fixture-baa',
      kind: 'general',
      party: null,
      electionKey: null,
    });
    expect(
      place(
        { ...ballot, contestName: 'Board of Assessment Appeals To Fill Vacancy for Two Years' },
        richCtx,
      ),
    ).toEqual({
      officeSlug: 'ct-fixture-baa',
      kind: 'special',
      party: null,
      electionKey: null,
    });
    expect(
      place({ ...ballot, contestName: 'Board of Assessment Appeals Alternate' }, richCtx),
    ).toBeNull();
    expect(place({ ...ballot, contestName: 'Selectman' }, richCtx)).toEqual({
      officeSlug: 'ct-fixture-selectman',
      kind: 'general',
      party: null,
      electionKey: null,
    });
    expect(
      place(
        {
          ...ballot,
          contestName: 'Registrar of Voters',
          jurisdictionText: 'Hartford',
          districtText: 'Hartford',
          electionLabel: 'General',
        },
        richCtx,
        '2022-11-08',
      )?.officeSlug,
    ).toBe('ct-hartford-registrar');
    expect(
      place(
        {
          ...ballot,
          contestName: 'City/Town Council',
          jurisdictionText: 'Hartford',
          districtText: 'Hartford',
          electionLabel: 'General',
        },
        richCtx,
        '2023-11-07',
      )?.officeSlug,
    ).toBe('ct-hartford-council');
    expect(
      place(
        {
          ...ballot,
          contestName: 'City/Town Treasurer',
          jurisdictionText: 'Hartford',
          districtText: 'Hartford',
          electionLabel: 'General',
        },
        richCtx,
        '2023-11-07',
      )?.officeSlug,
    ).toBe('ct-hartford-treasurer');
    expect(
      place(
        {
          ...ballot,
          contestName: 'Constables',
          jurisdictionText: 'Hartford',
          districtText: 'Hartford',
          electionLabel: 'General',
        },
        richCtx,
        '2023-11-07',
      )?.officeSlug,
    ).toBe('ct-hartford-constables');
    expect(
      place(
        {
          ...ballot,
          contestName: 'Board of Education',
          jurisdictionText: 'Hartford',
          districtText: 'Hartford',
        },
        richCtx,
      )?.officeSlug,
    ).toBe('ct-hartford-boe');
    expect(
      place(
        {
          ...ballot,
          contestName: 'Board of Aldermen/women',
          jurisdictionText: 'Waterbury',
          districtText: 'Waterbury - 01',
        },
        richCtx,
      )?.officeSlug,
    ).toBe('ct-waterbury-aldermen-1');
    expect(
      place(
        {
          ...ballot,
          contestName: 'Sheriff City Sheriff',
          jurisdictionText: 'Waterbury',
          districtText: 'Waterbury',
        },
        richCtx,
      )?.officeSlug,
    ).toBe('ct-waterbury-sheriff');
    expect(
      place(
        {
          ...ballot,
          contestName: 'Board of Education',
          jurisdictionText: 'Waterbury',
          districtText: 'Waterbury',
        },
        richCtx,
      )?.officeSlug,
    ).toBe('ct-waterbury-boe');
    expect(
      place(
        {
          ...ballot,
          contestName: 'Judge of Probate',
          jurisdictionText: null,
          districtText: '10',
          electionLabel: 'General',
        },
        richCtx,
        '2022-11-08',
      ),
    ).toEqual({
      officeSlug: 'ct-probate-10',
      kind: 'general',
      party: null,
      electionKey: null,
    });
    expect(
      place(
        {
          ...ballot,
          contestName: 'Judge of Probate To Fill Vacancy',
          jurisdictionText: 'West Haven',
          districtText: '39',
        },
        richCtx,
      ),
    ).toEqual({
      officeSlug: 'ct-probate-39',
      kind: 'special',
      party: null,
      electionKey: null,
    });
  });

  it('places CT statewide, probate, and registrar primaries, legislative specials, and Waterbury clerks', () => {
    const waterburyKey = 'census:995679';
    const specialCtx: ParseContext = {
      ...ctx,
      jurisdictions: [
        unit,
        { key: waterburyKey, name: 'Waterbury city', kind: 'city', parentKey: null },
      ],
      offices: [
        office,
        {
          slug: 'ct-lt-gov',
          title: 'Lieutenant Governor of Connecticut',
          jurisdictionKey: 'state:CT',
          districtKey: 'tiger:state:09',
          officeTypeId: 'statewide-executive-other',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ct-probate-10',
          title: 'Judge of probate, Farmington Regional Probate District',
          jurisdictionKey: 'state:CT',
          districtKey: 'union:ct:court-probate-farmington-regional',
          officeTypeId: 'trial-judge',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ct-waterbury-town-clerk',
          title: 'Town clerk, Waterbury city',
          jurisdictionKey: waterburyKey,
          districtKey: 'tiger:place:0980000',
          officeTypeId: 'city-officer',
          seats: 1,
          placeholder: false,
        },
      ],
    };
    expect(
      resolveCtGeneral(
        {
          ...tally,
          contestName: 'Lieutenant Governor',
          districtText: null,
          jurisdictionText: null,
          electionLabel: 'Primary',
          partyText: 'Democratic',
        },
        '2022-08-09',
        specialCtx,
      ),
    ).toEqual({
      officeSlug: 'ct-lt-gov',
      kind: 'primary',
      party: 'democratic',
      electionKey: null,
    });
    expect(
      resolveCtGeneral(
        {
          ...tally,
          contestName: 'Judge of Probate',
          districtText: '10',
          jurisdictionText: null,
          electionLabel: 'Primary',
          partyText: 'Republican',
        },
        '2022-08-09',
        specialCtx,
      ),
    ).toEqual({
      officeSlug: 'ct-probate-10',
      kind: 'primary',
      party: 'republican',
      electionKey: null,
    });
    expect(
      resolveCtGeneral({ ...tally, electionLabel: 'Special' }, '2025-02-25', specialCtx),
    ).toEqual({
      officeSlug: office.slug,
      kind: 'special',
      party: null,
      electionKey: null,
    });
    expect(
      resolveCtGeneral(
        {
          ...ballot,
          contestName: 'Town Clerk',
          jurisdictionText: 'Waterbury',
          districtText: 'Waterbury',
        },
        '2025-11-04',
        specialCtx,
      ),
    ).toEqual({
      officeSlug: 'ct-waterbury-town-clerk',
      kind: 'general',
      party: null,
      electionKey: null,
    });
  });

  it('places 2025 one-seat CT town mayors, clerk/treasurer/collector title variants, and consolidated city single-seat officers', () => {
    const berlinKey = 'census:193134';
    const berlinDistrict = 'tiger:cousub:0911004300';
    const milfordKey = 'census:161445';
    const oneSeatCtx: ParseContext = {
      ...ctx,
      jurisdictions: [
        unit,
        { key: berlinKey, name: 'Berlin town', kind: 'township', parentKey: null },
        { key: milfordKey, name: 'Milford city', kind: 'city', parentKey: null },
      ],
      districts: [area, { key: berlinDistrict, jurisdictionKey: berlinKey, name: 'Berlin town' }],
      offices: [
        seat,
        {
          slug: 'ct-fixture-town-clerk',
          title: 'Town clerk, Fixture town',
          jurisdictionKey: key,
          districtKey,
          officeTypeId: 'township-officer',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ct-fixture-treasurer',
          title: 'Town treasurer, Fixture town',
          jurisdictionKey: key,
          districtKey,
          officeTypeId: 'township-officer',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ct-fixture-collector',
          title: 'Collector of taxes, Fixture town',
          jurisdictionKey: key,
          districtKey,
          officeTypeId: 'township-officer',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ct-berlin-mayor',
          title: 'Mayor, Berlin town',
          jurisdictionKey: berlinKey,
          districtKey: berlinDistrict,
          officeTypeId: 'mayor',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ct-milford-city-clerk',
          title: 'City clerk, Milford city',
          jurisdictionKey: milfordKey,
          districtKey: 'tiger:place:0947500',
          officeTypeId: 'city-officer',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ct-milford-city-treasurer',
          title: 'City treasurer, Milford city',
          jurisdictionKey: milfordKey,
          districtKey: 'tiger:place:0947500',
          officeTypeId: 'city-officer',
          seats: 1,
          placeholder: false,
        },
      ],
    };

    expect(
      place(
        { ...ballot, contestName: 'Mayor', jurisdictionText: 'Berlin', districtText: 'Berlin' },
        oneSeatCtx,
        '2025-11-04',
      )?.officeSlug,
    ).toBe('ct-berlin-mayor');
    expect(
      place({ ...ballot, contestName: 'First Selectwoman' }, oneSeatCtx, '2025-11-04')?.officeSlug,
    ).toBe(seat.slug);
    expect(
      place({ ...ballot, contestName: 'Town Clerk' }, oneSeatCtx, '2025-11-04')?.officeSlug,
    ).toBe('ct-fixture-town-clerk');
    expect(
      place({ ...ballot, contestName: 'Town Treasurer' }, oneSeatCtx, '2025-11-04')?.officeSlug,
    ).toBe('ct-fixture-treasurer');
    expect(
      place({ ...ballot, contestName: 'Treasurer' }, oneSeatCtx, '2025-11-04')?.officeSlug,
    ).toBe('ct-fixture-treasurer');
    expect(
      place({ ...ballot, contestName: 'Collector of Revenue' }, oneSeatCtx, '2025-11-04')
        ?.officeSlug,
    ).toBe('ct-fixture-collector');
    expect(
      place(
        {
          ...ballot,
          contestName: 'City Clerk',
          jurisdictionText: 'Milford',
          districtText: 'Milford',
        },
        oneSeatCtx,
        '2025-11-04',
      )?.officeSlug,
    ).toBe('ct-milford-city-clerk');
    expect(
      place(
        {
          ...ballot,
          contestName: 'Treasurer',
          jurisdictionText: 'Milford',
          districtText: 'Milford',
        },
        oneSeatCtx,
        '2025-11-04',
      )?.officeSlug,
    ).toBe('ct-milford-city-treasurer');
  });
});
