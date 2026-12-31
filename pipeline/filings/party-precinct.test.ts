import type { BFiling } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { fixtureFilingRow } from '../testing/filings.ts';
import { resolveOffice as id } from './adapters/id-sos/contest-map.ts';
import { resolveOffice as tx } from './adapters/tx-sos/contest-map.ts';
import { resolveTxOffice, txCounty } from './adapters/tx-common/office-text.ts';
import { comparePrecinctFilings } from './precinct-replay.ts';
import {
  normalizePartyRegisterSupplement,
  reconcilePartyRegisterEditions,
  splitTwoColumnPartyPdfItems,
} from './party-precinct.ts';
import type { ParseContext } from './types.ts';
import { resolveEnhancedCounty } from '../sources/state-results/enhanced-county.ts';
import type { ContestTally } from '../sources/state-results/types.ts';

function setup(state: 'ID' | 'TX') {
  const texas = state === 'TX',
    county = texas ? 'Anderson County' : 'Ada County';
  const geoid = texas ? '48001' : '16001',
    number = texas ? '000002' : '1101';
  const date = texas ? '2026-03-03' : '2026-05-19';
  const office = texas
    ? 'ANDERSON - PRECINCT CHAIR FOR PCHR_2_REP'
    : 'Precinct Committeemen, Ada - 1101';
  const row = fixtureFilingRow({
    office_text: office,
    district_text: texas ? null : 'Ada - 1101',
    jurisdiction_text: county,
    party: 'republican',
    election_date: date,
  });
  const key = 'census:990000',
    unit = 'party:' + state + ':' + geoid + ':republican',
    name = county + ' Republican Party';
  const districtKey = 'tiger:vtd:' + geoid + '004321';
  const title = name + (texas ? ' Precinct Chair' : ' Precinct Committeeman');
  const base = {
    slug: 'legacy',
    title,
    jurisdictionKey: unit,
    districtKey: 'county_approx:' + unit,
    officeTypeId: 'party-precinct-committee',
    seats: 1,
    placeholder: false,
  };
  const next = { ...base, districtKey, slug: 'specific', title: title + ', Precinct ' + number };
  const district = {
    key: districtKey,
    jurisdictionKey: 'state:' + state,
    name: 'Precinct ' + number + ' (2020 map)',
  };
  const election = {
    officeSlug: next.slug,
    key: 'election',
    date,
    party: 'republican',
    kind: 'primary' as const,
  };
  const parse: ParseContext = {
    state,
    today: '2026-12-20',
    checkedAt: '2026-12-20T00:00:00.000Z',
    jurisdictions: [
      { key, kind: 'county', name: county, parentKey: null },
      { key: unit, kind: 'party', name, parentKey: null },
    ],
    districts: [{ key: 'tiger:county:' + geoid, name: county, jurisdictionKey: key }, district],
    offices: [next],
    elections: [election],
    tracks: [],
    officeholders: [],
  };
  return { row, parse, base, next, district, election, match: texas ? tx : id };
}

describe.each(['ID', 'TX'] as const)('%s precinct primary', (state) => {
  const { match, row, parse, base, next, district, election } = setup(state);
  it('keeps the active stand-in until the ramp, never accepts dual forms', () => {
    expect(match(row, { ...parse, offices: [base] })).toBe('legacy');
    expect(match(row, parse)).toBe('specific');
    expect(match(row, { ...parse, offices: [next, base] })).toBeNull();
  });
  it('requires one unique geographic label and exact single-seat office', () => {
    for (const patch of [
      { placeholder: true },
      { seats: 2 },
      { districtKey: district.key + '0' },
      { title: base.title },
      { jurisdictionKey: 'other' },
    ]) {
      expect(match(row, { ...parse, offices: [{ ...next, ...patch }] })).toBeNull();
    }
    expect(match(row, { ...parse, offices: [next, next] })).toBeNull();
    expect(
      match(row, {
        ...parse,
        districts: [
          ...parse.districts,
          {
            ...district,
            key: district.key + '1',
            name: state === 'ID' ? 'Precinct 01101 (2020 map)' : 'Precinct 2 (2020 map)',
          },
        ],
      }),
    ).toBeNull();
    expect(
      match(row, { ...parse, jurisdictions: [...parse.jurisdictions, ...parse.jurisdictions] }),
    ).toBeNull();
  });
  it('holds a mismatched party, date, kind, jurisdiction, label or election', () => {
    for (const patch of [
      { party: null },
      { party: 'democratic' },
      { district_text: 'Other' },
      { jurisdiction_text: 'Wrong County' },
      { election_date: '2026-11-03' },
      { office_text: row.office_text + ' extra' },
    ])
      expect(match({ ...row, ...patch }, parse)).toBeNull();
    expect(match(row, parse, 'general')).toBeNull();
    expect(match(row, { ...parse, elections: [] })).toBeNull();
    expect(match(row, { ...parse, elections: [election, election] })).toBeNull();
    expect(match(row, { ...parse, elections: [{ ...election, party: null }] })).toBeNull();
  });
  it('counts proposed changes without reassigning or losing any filing', () => {
    const previous: BFiling = {
      source: state.toLowerCase() + '-sos',
      source_key: 'example',
      filing_key: 'example',
      state,
      raw: row,
      office_hint: 'legacy',
      election_kind: 'primary',
    };
    const replay = { ...previous, office_hint: 'specific' };
    expect(comparePrecinctFilings(state, [previous], [replay], parse)).toEqual({
      same: 0,
      proposed: 1,
      unresolved: 0,
      conflicts: 0,
    });
    expect(previous.office_hint).toBe('legacy');
    expect(comparePrecinctFilings(state, [previous], [previous], parse)?.conflicts).toBe(1);
    expect(
      comparePrecinctFilings(state, [previous], [replay], { ...parse, elections: [] })?.unresolved,
    ).toBe(1);
    expect(
      comparePrecinctFilings(
        state,
        [previous],
        [{ ...replay, raw: { ...row, status: 'withdrawn' } }],
        parse,
      )?.conflicts,
    ).toBe(1);
    expect(comparePrecinctFilings(state, [previous], [replay, replay], parse)).toBeNull();
    expect(comparePrecinctFilings(state, null, [replay], parse)).toBeNull();
    expect(comparePrecinctFilings(state, [previous], [], parse)).toBeNull();
  });
});

it('requires the Texas SOS party and precinct in the ballot code, including runoffs', () => {
  const { parse, row, election } = setup('TX');
  expect(tx({ ...row, office_text: 'Precinct Chair' }, parse)).toBeNull();
  expect(tx({ ...row, office_text: 'ANDERSON - PRECINCT CHAIR FOR PCHR_2_DEM' }, parse)).toBeNull();
  expect(resolveTxOffice(row, parse, txCounty('Anderson', parse))).toBeNull();
  const date = '2026-05-26';
  expect(
    tx(
      { ...row, election_date: date },
      { ...parse, elections: [{ ...election, date, kind: 'primary_runoff' }] },
      'primary_runoff',
    ),
  ).toBe('specific');
});

it('requires the Idaho district cell and a matching party suffix', () => {
  const { parse, row } = setup('ID');
  expect(id({ ...row, office_text: row.office_text + ' (Democratic)' }, parse)).toBeNull();
  expect(id({ ...row, office_text: row.office_text + ' (Republican)' }, parse)).toBe('specific');
  expect(id({ ...row, district_text: null }, parse)).toBeNull();
});

it('binds Idaho county returns to the exact precinct primary, never a county stand-in or uncertain winner', () => {
  const { parse, base } = setup('ID');
  const county = {
    key: 'census:990000',
    name: 'Ada County',
    kind: 'county' as const,
    folded: 'ada county',
    active: true,
    countyGeoids: ['16001'],
  };
  const named = { name: 'Synthetic Candidate', partyText: 'REP', votes: 5, writeIn: false };
  const tally: ContestTally = {
    contestName: '1101 Precinct Committeeman - Republican',
    electionLabel: 'Primary Election - May 19, 2026',
    jurisdictionText: 'Ada County',
    partyText: 'Republican',
    districtText: null,
    magnitude: null,
    candidates: [named],
    writeInTotal: 1,
  };
  const url =
    'https://results.voteidaho.gov/results/public/api/elections/ada-county-id/may2026/data';
  const resolve = (patch: Partial<ContestTally>, ctx = parse, site = url) =>
    resolveEnhancedCounty(
      'ID',
      { ...tally, ...patch },
      '2026-05-19',
      site,
      ctx,
      { id: 'enhanced-voting', resolver: 'inventory', severalPerDate: true },
      { units: [county], offices: [], rules: [] },
    );
  expect(resolve({})).toEqual({
    officeSlug: 'specific',
    party: 'republican',
    kind: 'primary',
    electionKey: 'election',
  });
  expect(resolve({}, { ...parse, offices: [base] })).toBeNull();
  expect(resolve({}, parse, url.replace('ada', 'other'))).toBeNull();
  for (const patch of [
    { magnitude: 2 },
    { partyText: 'Democratic' },
    { contestName: '1102 Precinct Committeeman - Republican' },
    { writeInTotal: 5 },
    { candidates: [named, named] },
    { candidates: [{ ...named, partyText: 'DEM' }] },
    { candidates: [{ ...named, writeIn: true }] },
  ])
    expect(resolve(patch)).toBeNull();
});

it('accepts a literal Texas digit-letter code only where both labels preserve it', () => {
  const { parse, row, next, district, base } = setup('TX');
  const coded = { ...row, office_text: 'ANDERSON - PRECINCT CHAIR FOR PCHR_2B_REP' };
  expect(tx(coded, parse)).toBeNull();
  const code = 'tiger:vtd:4800100002B';
  const context = {
    ...parse,
    districts: parse.districts.map((d) =>
      d === district ? { ...district, key: code, name: 'Precinct 00002B (2020 map)' } : d,
    ),
    offices: [{ ...next, districtKey: code, title: next.title.replace('000002', '00002B') }],
  };
  expect(tx(coded, context)).toBe('specific');
  expect(
    tx(coded, {
      ...context,
      districts: [...context.districts, { ...district, name: 'Precinct 2B (2020 map)' }],
    }),
  ).toBeNull();
  expect(tx(coded, { ...context, offices: [next] })).toBeNull();
  expect(tx({ ...coded, office_text: coded.office_text.replace('2B', '02B') }, context)).toBeNull();
  expect(
    tx(
      { ...coded, office_text: coded.office_text.replace('REP', 'DEM') },
      { ...parse, offices: [base] },
    ),
  ).toBeNull();
  expect(
    tx(
      { ...coded, office_text: coded.office_text.replace('ANDERSON', 'OTHER') },
      { ...parse, offices: [base] },
    ),
  ).toBeNull();
});

describe('Texas Legislative Council general precincts', () => {
  const { row, parse, base, next, district, election } = setup('TX');
  const key = 'precinct:TX:48001:10002';
  const current = { ...district, key, name: 'Precinct 0002 (2026 general map)' };
  const seat = { ...next, districtKey: key, title: base.title + ', Precinct 0002' };
  const context = {
    ...parse,
    districts: [...parse.districts.slice(0, 1), current],
    offices: [seat],
  };
  it('accepts numeric and alphanumeric 2026 precinct codes and only their own runoff', () => {
    expect(tx(row, context)).toBe('specific');
    const runoff = { ...election, date: '2026-05-26', kind: 'primary_runoff' as const };
    expect(
      tx({ ...row, election_date: runoff.date }, { ...context, elections: [runoff] }, runoff.kind),
    ).toBe('specific');
    expect(
      tx({ ...row, election_date: runoff.date }, { ...context, elections: [runoff] }),
    ).toBeNull();

    // Alphanumeric precinct code on the November 2026 map (e.g. Rockwall 001A) matches without
    // collapsing onto numeric precinct 0001.
    const rwKey = 'precinct:TX:48397:397001A';
    const rwUnit = 'party:TX:48397:republican';
    const rwName = 'Rockwall County Republican Party';
    const rwContext: ParseContext = {
      ...parse,
      jurisdictions: [
        { key: 'census:rw', kind: 'county', name: 'Rockwall County', parentKey: null },
        { key: rwUnit, kind: 'party', name: rwName, parentKey: null },
      ],
      districts: [
        { key: 'tiger:county:48397', name: 'Rockwall County', jurisdictionKey: 'census:rw' },
        { key: rwKey, jurisdictionKey: 'state:TX', name: 'Precinct 001A (2026 general map)' },
      ],
      offices: [
        {
          ...seat,
          slug: 'rw-001a',
          jurisdictionKey: rwUnit,
          districtKey: rwKey,
          title: `${rwName} Precinct Chair, Precinct 001A`,
        },
      ],
      elections: [{ ...election, officeSlug: 'rw-001a', key: 'rw-el' }],
    };
    const rwRow = {
      ...row,
      jurisdiction_text: 'Rockwall County',
      office_text: 'ROCKWALL - PRECINCT CHAIR FOR PCHR_1A_REP',
    };
    expect(tx(rwRow, rwContext)).toBe('rw-001a');
    expect(
      tx({ ...rwRow, office_text: 'ROCKWALL - PRECINCT CHAIR FOR PCHR_001A_REP' }, rwContext),
    ).toBe('rw-001a');
    expect(
      tx({ ...rwRow, office_text: 'ROCKWALL - PRECINCT CHAIR FOR PCHR_1_REP' }, rwContext),
    ).toBeNull();
  });
  it('refuses wrong vintages, changed map identities, mixed forms or competing seats', () => {
    for (const d of [
      { ...current, key: key + '1' },
      { ...current, name: 'Precinct 0002 (2020 map)' },
      { ...current, jurisdictionKey: 'state:WA' },
    ])
      expect(tx(row, { ...context, districts: [...parse.districts.slice(0, 1), d] })).toBeNull();
    for (const extra of [next, base, seat])
      expect(tx(row, { ...context, offices: [seat, extra] })).toBeNull();
    expect(
      tx(row, {
        ...context,
        districts: [...context.districts, { ...current, key: 'precinct:TX:48001:10003' }],
      }),
    ).toBeNull();
    expect(
      tx(
        { ...row, election_date: '2028-03-07' },
        { ...context, elections: [{ ...election, date: '2028-03-07' }] },
      ),
    ).toBeNull();
    for (const code of ['002A', '000002', '0000', '2.5', '3'])
      expect(
        tx({ ...row, office_text: 'ANDERSON - PRECINCT CHAIR FOR PCHR_' + code + '_REP' }, context),
      ).toBeNull();
    expect(tx({ ...row, party: 'democratic' }, context)).toBeNull();
  });

  it('tracks Campbell WY Jan 4 appointee expiry, deduplicates repeated 06-01 vacancies, and bridges Lycoming May->Nov slots', () => {
    const campbellNorm = normalizePartyRegisterSupplement([
      {
        state: 'WY',
        county: 'Campbell',
        party: 'Democratic',
        role: 'Precinct Committeewoman',
        precinct: '02-01',
        cycle: '2026',
        personName: 'Alex Appointee',
        evidenceState: 'appointed',
        editionDate: '2026-12-30',
        termEnd: '2027-01-04',
        sourceUrl: 'https://campbell.wyodems.net/precinct-committee-people/',
      },
      {
        state: 'WY',
        county: 'Campbell',
        party: 'Democratic',
        role: 'Precinct Committeeman',
        precinct: '06-01',
        cycle: '2026',
        personName: 'Vacant',
        evidenceState: 'explicit_open',
        editionDate: '2026-12-30',
        termEnd: null,
        sourceUrl: 'https://campbell.wyodems.net/precinct-committee-people/',
      },
      {
        // Duplicate 06-01 row (row 38 repeating row 26) must deduplicate.
        state: 'WY',
        county: 'Campbell',
        party: 'Democratic',
        role: 'Precinct Committeeman',
        precinct: '06-01',
        cycle: '2026',
        personName: 'Vacant',
        evidenceState: 'explicit_open',
        editionDate: '2026-12-30',
        termEnd: null,
        sourceUrl: 'https://campbell.wyodems.net/precinct-committee-people/',
      },
      {
        // Tioga-style Vacant (2) expands into 2 open slots; executive block is dropped.
        state: 'PA',
        county: 'Tioga',
        party: 'Republican',
        role: 'Committee Member',
        precinct: 'District 04',
        cycle: '2026',
        personName: 'Vacant (2)',
        evidenceState: 'explicit_open',
        editionDate: '2026-11-24',
        termEnd: '2030-05-21',
        sourceUrl: 'https://www.tiogacountypa.gop/about-us',
      },
      {
        state: 'PA',
        county: 'Tioga',
        party: 'Republican',
        role: 'State Committee Member',
        precinct: 'At-Large',
        cycle: '2026',
        personName: 'Pat StateIgnored',
        evidenceState: 'named_member',
        editionDate: '2026-11-24',
        termEnd: '2030-05-21',
        sourceUrl: 'https://www.tiogacountypa.gop/about-us',
      },
    ]);
    // 1 Campbell appointee + 1 deduped 06-01 open + 2 expanded Tioga open = 4 (State Committee excluded).
    expect(campbellNorm).toHaveLength(4);

    // On 2027-01-05, the Campbell 02-01 appointee ending 2027-01-04 triggers appointment_expiry_review.
    const campbellAfter = reconcilePartyRegisterEditions({
      earlier: [],
      later: campbellNorm.filter((r) => r.county === 'Campbell'),
      asOfDate: '2027-01-05',
    });
    expect(campbellAfter.find((d) => d.precinct === '02-01')).toMatchObject({
      status: 'appointment_expiry_review',
      infersCivicAffiliation: false,
    });

    // Lycoming PA May zero-candidate slot filled in November register + missing prior member retained.
    const lycomingBridge = reconcilePartyRegisterEditions({
      earlier: [
        {
          state: 'PA',
          county: 'Lycoming',
          party: 'Democratic',
          role: 'Committeeperson #1',
          precinct: 'Muncy 1',
          cycle: '2026',
          personName: null,
          evidenceState: 'explicit_open',
          editionDate: '2026-05-19',
          termEnd: '2030-05-21',
          sourceUrl: 'https://lycomingcountypa.gov/DemocraticCommittee.pdf',
        },
        {
          state: 'PA',
          county: 'Lycoming',
          party: 'Democratic',
          role: 'Committeeperson #2',
          precinct: 'Muncy 1',
          cycle: '2026',
          personName: 'Jordan MayWinner',
          evidenceState: 'declared_winner',
          editionDate: '2026-05-19',
          termEnd: '2030-05-21',
          sourceUrl: 'https://lycomingcountypa.gov/DemocraticCommittee.pdf',
        },
      ],
      later: [
        {
          state: 'PA',
          county: 'Lycoming',
          party: 'Democratic',
          role: 'Committeeperson #1',
          precinct: 'Muncy 1',
          cycle: '2026',
          personName: 'Casey NovMember',
          evidenceState: 'named_member',
          editionDate: '2026-11-17',
          termEnd: '2030-05-21',
          sourceUrl: 'https://lycomingcountypa.gov/DemocraticCommittee.pdf',
        },
      ],
      asOfDate: '2026-12-30',
    });
    expect(lycomingBridge.find((d) => d.role === 'Committeeperson #1')).toMatchObject({
      status: 'current_named',
      filledBetweenElections: true,
      infersCivicAffiliation: false,
    });
    expect(lycomingBridge.find((d) => d.role === 'Committeeperson #2')).toMatchObject({
      status: 'retained_prior_missing_in_later',
      infersCivicAffiliation: false,
    });

    // Two-column PDF geometry split keeps left (x~40/135) and right (x~316/412) separate.
    const cols = splitTwoColumnPartyPdfItems(
      [
        { x: 40, y: 700, text: 'Precinct A' },
        { x: 316, y: 700, text: 'Precinct B' },
        { x: 135, y: 690, text: 'Alex Left' },
        { x: 412, y: 690, text: 'Jordan Right' },
      ],
      280,
    );
    expect(cols.left).toHaveLength(2);
    expect(cols.right).toHaveLength(2);
  });
});
