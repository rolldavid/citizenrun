import { describe, expect, it } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import { MD_MANUAL, readElectedLists } from '../../sources/state-local-rosters/md.ts';
import { directoryHolderOf, mergeRosterHolders } from '../s09-local.ts';
import { marylandSchoolHoldings } from './md-schools.ts';
import type { RosterRead, StoredDirectories } from './state.ts';

const names = [
  'Avery Sample',
  'Casey Example',
  'Jordan Fixture',
  'Remy Example',
  'Skyler Sample',
  'Lee Fixture',
  'Parker Test',
];
const date = '2026-12-15',
  at = date + 'T08:00:00.000Z';
type County = 'Carroll' | 'Howard' | 'Wicomico' | 'Anne Arundel';
function fixture(county: County) {
  const pooled = county === 'Carroll',
    howard = county === 'Howard',
    wicomico = county === 'Wicomico';
  const path = pooled ? 'carr' : howard ? 'how' : wicomico ? 'wi' : 'an';
  const url = 'https://msa.maryland.gov/msa/mdmanual/36loc/' + path + '/html/' + path + 'e.html';
  const size = pooled ? 5 : 7,
    count = howard ? 5 : size;
  const members = names.slice(0, count).map((n, i) => {
    const role = i ? '' : 'President (chosen by Board in Dec., 1-year term), ';
    if (pooled) return n + ', <i>' + role + '</i>' + (i % 2 ? '2028' : '2030');
    const seat = (wicomico ? 'Dist. ' : 'Councilmanic Dist. ') + String(i + 1);
    return n + ', <i>' + role + seat + (howard ? ',' : '') + '</i>' + (howard ? ' 2028' : '');
  });
  const html =
    '<h2>BOARD OF EDUCATION</h2><p><i>Elected by Voters to 4-year terms:</i><br>' +
    members.join('<br>') +
    (pooled || howard ? '' : '<br>Terms expire ' + (wicomico ? '2030' : '2028') + '.') +
    '<br>Appointed by Board to 1-year term: Student Example, student, 2027.</p>';
  const parsed = readElectedLists(html, {
    unit: { kind: 'county', county: null, name: county, state: 'MD' },
    sourceUrl: url,
    municipal: false,
    electionMonth: null,
    readOn: date,
  });
  const rows = parsed.rows.map(directoryHolderOf).filter((r) => r !== null);
  expect(rows).toHaveLength(count);
  const unit = jurisdiction('census:990019', {
    state: 'MD',
    kind: 'school_district',
    name: county + ' County Public Schools',
    census_active: true,
  });
  const refs = members.slice(0, pooled ? 1 : count).map((_, idx) =>
    officeRef('md-fixture-' + String(idx + 1), {
      jurisdiction_key: unit.source_key,
      jurisdiction_kind: 'school_district',
      office_type_id: 'school-board',
      district_key: pooled
        ? 'tiger:unsd:2400210'
        : 'parent_fallback:' + unit.source_key + ':district-' + String(idx + 1),
      county_geoid: pooled ? '24013' : howard ? '24027' : wicomico ? '24045' : '24003',
      template_key:
        county.toLowerCase().replaceAll(' ', '-') +
        '-board-of-education' +
        (howard ? '-districts' : ''),
      schedule: 'md_school_board',
      track_set: 'md_school_nonpartisan',
      term_years: 4,
      partisan: false,
      seats: pooled ? 5 : 1,
      template_seats: pooled ? 5 : 1,
      body_size: size,
    }),
  );
  const records = new Map(
    refs.map((r, i) => [
      r.slug,
      office(r.slug, {
        title: unit.name + ' Board of Education' + (pooled ? '' : ', District ' + String(i + 1)),
        district_key: r.district_key,
        office_type_id: r.office_type_id,
        jurisdiction_key: r.jurisdiction_key,
        seats: r.seats,
        term_years: 4,
        partisan: false,
        body_size: r.body_size,
      }),
    ]),
  );
  const read: RosterRead<StoredDirectories> = {
    source: 'directories',
    state: 'MD',
    read_on: date,
    read_at: at,
    payload: { rows, outcomes: { [MD_MANUAL.key]: 'ok' } },
  };
  return { units: [unit], read, refs, records, today: '2026-12-20', blocked: new Set<string>() };
}

describe('elected school lists in the Maryland Manual', () => {
  it('keeps the at-large roster separate from county seats and never manufactures term dates', () => {
    const set = fixture('Carroll');
    const holdings = marylandSchoolHoldings(set);
    expect(holdings).toHaveLength(5);
    expect(holdings[0]).toMatchObject({
      officeKey: 'md-fixture-1',
      seatLabel: null,
      name: names[0],
      since: null,
      termEnd: null,
      proof: { checked_at: at, quote: set.read.payload.rows[0]?.quote },
    });
    const merge = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: [...holdings, ...holdings],
      derived: [],
      seats: new Map([['md-fixture-1', 5]]),
    });
    expect(merge.officeholders).toHaveLength(5);
    const honorsHtml =
      '<h2>BOARD OF EDUCATION</h2><p><i>Elected by Voters to 4-year terms:</i><br>' +
      [
        'Avery Sample, Esq., <i>Chairperson (chosen by Board in Dec., 1-year term), </i>2030',
        'Casey Example, Jr., <i>Vice Chair (chosen by Board in Dec., 1-year term), </i>2028',
        'Jordan Fixture, M.D., 2030',
        'Remy Example, CPA, 2028',
        'Skyler Sample, 2030',
      ].join('<br>') +
      '</p>';
    const honorsRows = readElectedLists(honorsHtml, {
      unit: { kind: 'county', county: null, name: 'Carroll', state: 'MD' },
      sourceUrl: 'https://msa.maryland.gov/msa/mdmanual/36loc/carr/html/carre.html',
      municipal: false,
      electionMonth: null,
      readOn: date,
    })
      .rows.map(directoryHolderOf)
      .filter((r) => r !== null);
    const honorsHoldings = marylandSchoolHoldings({
      ...set,
      read: { ...set.read, payload: { ...set.read.payload, rows: honorsRows } },
    });
    expect(honorsHoldings).toHaveLength(5);
    expect(honorsHoldings.find((h) => h.last === 'Example')).toMatchObject({
      name: 'Casey Example, Jr.',
      suffix: 'jr',
    });
  });
  it('resolves the specific district label for both councilmanic notes and the new Wicomico districts', () => {
    for (const county of ['Howard', 'Wicomico', 'Anne Arundel'] as const) {
      const set = fixture(county);
      set.read.payload.rows.reverse();
      const holdings = marylandSchoolHoldings(set);
      expect(holdings).toHaveLength(county === 'Howard' ? 5 : 7);
      expect(holdings.find((h) => h.name === names[1])).toMatchObject({
        officeKey: 'md-fixture-2',
        seatLabel: county === 'Wicomico' ? 'Dist. 2' : 'Councilmanic Dist. 2',
      });
    }
  });
  it('abstains if a district member is also listed at large in Howard', () => {
    const set = fixture('Howard');
    const first = set.read.payload.rows[0];
    if (!first?.name) throw new Error('fixture');
    set.read.payload.rows.push({
      ...first,
      seat: 'At Large',
      quote: first.name + ', At Large, 2026',
      term_end: '2026',
    });
    expect(marylandSchoolHoldings(set)).toEqual([]);
  });
  it('withholds the whole group on partial or ambiguous membership, interrupted reads or unsupported years', () => {
    const set = fixture('Wicomico');
    const { read } = set;
    const rows = read.payload.rows;
    const first = rows[0],
      second = rows[1];
    if (!first || !second) throw new Error('fixture');
    const invalid = [
      rows.slice(1),
      [...rows, first],
      [first, ...rows.slice(0, -1)],
      ...[
        { seat: 'At Large' },
        { seat: 'Dist. 2', quote: first.quote.replace('Dist. 1', 'Dist. 2') },
        { source_url: 'https://unrelated.example.test/' },
        { office_title: 'COUNTY COUNCIL' },
        { quote: first.quote + ' (Appointed)' },
        { term_end: '2026' },
        { term_end: '2028' },
        { term_years: 1 },
        { read_on: '2026-12-08' },
        { unit_kind: 'city' as const },
        { quote: first.quote + ' omit@example.test' },
        {
          name: second.name,
          first: second.first,
          last: second.last,
          quote: first.quote.replace(first.name ?? '', second.name ?? ''),
        },
      ].map((change) => [{ ...first, ...change }, ...rows.slice(1)]),
    ];
    for (const r of invalid)
      expect(
        marylandSchoolHoldings({
          ...set,
          read: { ...read, payload: { ...read.payload, rows: r } },
        }),
      ).toEqual([]);
    for (const today of ['2026-12-14', '2028-11-02'])
      expect(marylandSchoolHoldings({ ...set, today })).toEqual([]);
    // Past day 7 within the active term window stays preserved with its original check date.
    expect(marylandSchoolHoldings({ ...set, today: '2026-12-23' }).length).toBeGreaterThan(0);
    for (const day of ['2026-12-06', '2028-11-02']) {
      const at = day + 'T08:00:00.000Z';
      expect(
        marylandSchoolHoldings({
          ...set,
          today: day,
          read: {
            ...read,
            read_at: at,
            payload: { ...read.payload, rows: rows.map((r) => ({ ...r, read_on: day })) },
          },
        }),
      ).toEqual([]);
    }
    for (const outcome of ['refused', 'terms_refused', 'failed', 'partial'])
      expect(
        marylandSchoolHoldings({
          ...set,
          read: { ...read, payload: { ...read.payload, outcomes: { [MD_MANUAL.key]: outcome } } },
        }),
      ).toEqual([]);
  });
  it('never rebinds a different school, a placeholder or an occupied or disputed office', () => {
    const set = fixture('Carroll');
    const ref = set.refs[0],
      unit = set.units[0];
    if (!ref || !unit) throw new Error('fixture');
    expect(marylandSchoolHoldings({ ...set, units: [...set.units, unit] })).toEqual([]);
    for (const change of [
      { county_geoid: '24001' },
      { seats: 4 },
      { body_size: 4 },
      { district_key: 'tiger:unsd:2400660' },
      { partisan: true },
      { template_key: 'council' },
    ])
      expect(marylandSchoolHoldings({ ...set, refs: [{ ...ref, ...change }] })).toEqual([]);
    expect(marylandSchoolHoldings({ ...set, blocked: new Set([ref.slug]) })).toEqual([]);
    const record = set.records.get(ref.slug);
    if (!record) throw new Error('fixture');
    for (const change of [
      { placeholder: true },
      { district_key: 'tiger:unsd:2400660' },
      { title: record.title + ', District 1' },
    ])
      expect(
        marylandSchoolHoldings({
          ...set,
          records: new Map([[ref.slug, { ...record, ...change }]]),
        }),
      ).toEqual([]);
  });
});
