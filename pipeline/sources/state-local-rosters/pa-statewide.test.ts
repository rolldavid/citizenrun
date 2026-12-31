import { it, expect } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import { writeXls } from '../../filings/adapters/ky-common/xls-writer.ts';
import { BrowserExportError } from '../../lib/fetch/browser.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import { bodyOfficeOf } from '../../stages/local/bodies.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { PA_DCED_OFFICIALS, readPennsylvaniaOfficials, type PaExportSession } from './pa.ts';
import {
  PA_EXPORT,
  buildPaCountyCorroborationIndex,
  paElectionDay,
  paEvidence,
  paRoleOf,
  paRosterEvidence,
  paSheet,
  paTurnoverYear,
  parsePaWorkbook,
} from './pa-statewide.ts';

const today = '2026-12-20',
  checkedAt = today + 'T04:00:00.000Z';
const date = Date.parse('2026-03-21') / 86400000 + 25569;
const header = [
  'COUNTY_NAME',
  'MUNICIPALITY_ID',
  'MUNICIPALITY_NAME',
  'MUNICIPALITY CLASS',
  'OFFICIAL_CODE',
  'TITLE',
  'NAME',
  'POLITICAL_AFFILIATION',
  'YTE',
  'LAST UPDATED DATE',
  'ADDRESS1',
  'EMAIL',
  'SEX',
];
const counties = Array.from({ length: 67 }, (_, i) => [
  i === 0 ? 'ALPHA' : i === 1 ? 'BETA' : i === 50 ? 'PHILADELPHIA' : 'TEST ' + String(i),
  String(i + 1).padStart(2, '0') + '1233',
  'TEST BORO',
  i === 50 ? 'Counties' : 'Boroughs',
  '30',
  'Secretary',
  'Casey Fixture',
  '',
  2028,
  date,
]);
const entry = (code: string, title: string, name: string, year: number, borough = false) => [
  'ALPHA',
  borough ? '010013' : '010015',
  borough ? 'SAMPLE BORO' : 'SAMPLE TWP',
  borough ? 'Boroughs' : 'Second Class Townships',
  code,
  title,
  name,
  'Republican',
  year,
  date + 0.5,
  'Private',
  'private@example.org',
  'Private',
];
const board = [
  entry('02', 'President / Chairperson', 'Robin Fixture', 2028),
  entry('03', 'Supervisor', 'Taylor Example', 2030),
  entry('04', 'Supervisor', 'Kelly Test', 2032),
];
const tax = entry('20', 'Tax Collector', 'Riley Sample', 2030);
const mayor = entry('01', 'Mayor / Executive', 'Alex Example', 2030, true);
const report = (entries: (string | number)[][]) => [header, ...counties, ...entries];

function model() {
  const a = jurisdiction('census:990001', {
    kind: 'county',
    name: 'Alpha County',
    state: 'PA',
    census_active: true,
  });
  const b = jurisdiction('census:990002', {
    kind: 'county',
    name: 'Beta County',
    state: 'PA',
    census_active: true,
  });
  const town = jurisdiction('census:990003', {
    kind: 'township',
    name: 'Sample township',
    state: 'PA',
    census_active: true,
  });
  const same = { ...town, source_key: 'census:990004' };
  const borough = jurisdiction('census:990005', {
    kind: 'city',
    name: 'Sample borough',
    state: 'PA',
    census_active: true,
  });
  const offices = [town, same].map((u, i) =>
    office('pa-board-' + String(i), {
      title: u.name + ' Board of Supervisors',
      jurisdiction_key: u.source_key,
      district_key: i ? 'tiger:cousub:4200399999' : 'tiger:cousub:4200199999',
      seats: 3,
      office_type_id: 'township-board',
    }),
  );
  offices.push(
    office('pa-tax', {
      title: town.name + ' Tax Collector',
      jurisdiction_key: town.source_key,
      district_key: 'tiger:cousub:4200199999',
      seats: 1,
      office_type_id: 'township-officer',
    }),
  );
  offices.push(
    office('pa-mayor', {
      title: borough.name + ' Mayor',
      jurisdiction_key: borough.source_key,
      district_key: 'tiger:place:4299999',
      seats: 1,
      office_type_id: 'mayor',
    }),
  );
  const refs = offices.map((r) =>
    officeRef(r.slug, {
      office_type_id: r.office_type_id,
      jurisdiction_key: r.jurisdiction_key,
      jurisdiction_kind: r.slug === 'pa-mayor' ? 'city' : 'township',
      county_geoid: r.jurisdiction_key === same.source_key ? '42003' : '42001',
      district_key: r.district_key,
      seats: r.seats,
    }),
  );
  for (const [u, g] of [
    [a, '42001'],
    [b, '42003'],
  ] as const)
    refs.push(
      officeRef('pa-county-' + g, {
        jurisdiction_kind: 'county',
        jurisdiction_key: u.source_key,
        county_geoid: g,
        district_key: 'tiger:county:' + g,
      }),
    );
  const rows = (paSheet(report([...board, tax, mayor]), today) ?? [])
    .map(directoryHolderOf)
    .filter((r) => r !== null);
  return {
    rows,
    refs,
    units: [a, b, town, same, borough],
    offices: offices.map(bodyOfficeOf),
    records: new Map(offices.map((o) => [o.slug, o])),
    checkedAt,
    today,
  };
}

it('reads only a complete statewide export, keeps the original dates and discards private fields', async () => {
  const file = writeXls(report([...board, tax, mayor]));
  const run = async (exportPostBack: NonNullable<PaExportSession['exportPostBack']>) => {
    const bucket = createMemoryBucket();
    const ctx = fixtureContext({
      bucket,
      fetcher: fakeFetcher(bucket, {}),
      now: new Date(checkedAt),
    });
    return readPennsylvaniaOfficials(ctx, {
      session: () =>
        Promise.resolve({
          exportPostBack,
          readSelectOptions() {
            throw Error('unexpected county fallback');
          },
          exportAfterChoices() {
            throw Error('unexpected viewer fallback');
          },
        }),
    });
  };
  const result = await run((opts) => {
    expect(opts).toEqual(PA_EXPORT);
    return Promise.resolve({
      bytes: file,
      status: 200,
      suggestedName: 'unused',
      finalUrl: new URL(opts.relativeAction, opts.pageUrl).href,
    });
  });
  if (result.kind !== 'ok') throw Error(result.kind);
  expect(result.rows).toHaveLength(5);
  expect(result.rows[0]).toMatchObject({
    termStart: null,
    termEnd: '2028',
    asOf: '2026-03-21',
    readOn: today,
    party: 'Republican',
  });
  expect(JSON.stringify(result)).not.toMatch(/private|@|example.org/i);
  expect(parsePaWorkbook(file.subarray(0, 500), today)).toBeNull();
  expect(
    paSheet(
      report([tax]).filter((_, i) => i !== 3),
      today,
    ),
  ).toBeNull();
  expect(
    (await run(() => Promise.reject(new BrowserExportError('error', 'no_download')))).kind,
  ).toBe('fetch_error');
  expect(
    (await run(() => Promise.reject(new BrowserExportError('challenge', 'robots_challenge')))).kind,
  ).toBe('refused');
  expect(
    (
      await run(() =>
        Promise.resolve({
          bytes: file,
          status: 200,
          suggestedName: '',
          finalUrl: 'https://example.org/',
        }),
      )
    ).kind,
  ).toBe('failed');
});

it('matches exact county, class, office, district and capacity, and never infers a term day', () => {
  const m = model(),
    { holdings } = placeDirectoryRows(m);
  expect(holdings.map((h) => h.officeKey).sort()).toEqual([
    'pa-board-0',
    'pa-board-0',
    'pa-board-0',
    'pa-mayor',
    'pa-tax',
  ]);
  expect(holdings.every((h) => h.since === null && h.termEnd === null)).toBe(true);
  for (const change of [
    { county_geoid: '42003' },
    { seats: 5 },
    { district_key: 'ward:42001:2' },
    { office_type_id: 'county-commission' },
  ]) {
    const refs = m.refs.map((r) => (r.slug === 'pa-board-0' ? { ...r, ...change } : r));
    expect(placeDirectoryRows({ ...m, refs }).holdings).toHaveLength(2);
  }
  expect(placeDirectoryRows({ ...m, rows: m.rows.slice(1) }).holdings).toHaveLength(4);
  expect(
    placeDirectoryRows({ ...m, rows: m.rows.map((r) => ({ ...r, as_of: '2026-04-01' })) }).holdings,
  ).toHaveLength(0);
  expect(placeDirectoryRows({ ...m, today: '2026-12-29' }).holdings).toHaveLength(5);
  expect(
    placeDirectoryRows({ ...m, outcomes: { [PA_DCED_OFFICIALS.key]: 'failed' } }).holdings,
  ).toHaveLength(0);
});

it('preserves valid board rows alongside vacant or odd entries while rejecting over-capacity, duplicate, and invalid rows', () => {
  const extra = entry('05', 'Supervisor', 'Devin Sample', 2030);
  // Over-capacity, duplicate codes, duplicate names, wrong classes, expired terms, and stale/future dates stay rejected.
  for (const rows of [
    [...board, extra],
    [...board, ...board],
    board.map((r) => r.map((v) => (v === 'Kelly Test' ? 'Taylor Example' : v))),
    [tax, tax],
    [tax.map((v) => (v === 'Tax Collector' ? 'Appointed Tax Collector' : v))],
    [mayor.map((v) => (v === 'Boroughs' ? 'Cities' : v))],
    [tax.map((v) => (v === 2030 ? 2026 : v))],
    [tax.map((v) => (v === date + 0.5 ? Date.parse('2025-11-04') / 86400000 + 25569 : v))],
    [tax.map((v) => (v === date + 0.5 ? 46800 : v))],
  ]) {
    expect(paSheet(report(rows), today)).toBeNull();
  }
  // Partial boards, boards with a vacant/firm sibling row, and boards with repeated term ends keep all valid rows.
  expect(paSheet(report(board.slice(1)), today)).toHaveLength(2);
  expect(
    paSheet(
      report(board.map((r) => r.map((v) => (v === 'Kelly Test' ? 'Vacant' : v)))),
      today,
    )?.map((r) => r.holder?.full),
  ).toEqual(['Robin Fixture', 'Taylor Example']);
  expect(
    paSheet(report([...board, entry('05', 'Supervisor', 'Vacant', 2030)]), today)?.map(
      (r) => r.holder?.full,
    ),
  ).toEqual(['Robin Fixture', 'Taylor Example', 'Kelly Test']);
  expect(
    paSheet(report(board.map((r) => r.map((v) => (v === 2032 ? 2030 : v)))), today),
  ).toHaveLength(3);
  // A wrong future end year alone does not refuse a person edited in the current cycle, and leaves termEnd empty.
  const wrongYearBoard = paSheet(
    report(board.map((r) => r.map((v) => (v === 2032 ? 2027 : v)))),
    today,
  );
  expect(wrongYearBoard?.map((r) => [r.holder?.full, r.termEnd])).toEqual([
    ['Robin Fixture', '2028'],
    ['Taylor Example', '2030'],
    ['Kelly Test', null],
  ]);
  // The first week of January is no longer blanked when a person's running term continues.
  expect(paSheet(report([tax]), '2028-01-02')).toHaveLength(1);
  expect(paElectionDay(2026)).toBe('2025-11-04');
  const electionDay = Date.parse('2025-11-04') / 86400000 + 25569;
  const dayAfterElection = Date.parse('2025-11-05') / 86400000 + 25569;
  const preMonday = Date.parse('2026-01-04') / 86400000 + 25569;
  // Edits on or before election day are refused; edits from the day after election day onward pass once read on/after first Monday of January.
  expect(paSheet(report([tax.map((v) => (v === date + 0.5 ? electionDay : v))]), today)).toBeNull();
  expect(
    paSheet(report([tax.map((v) => (v === date + 0.5 ? electionDay - 1 : v))]), today),
  ).toBeNull();
  expect(
    paSheet(report([tax.map((v) => (v === date + 0.5 ? dayAfterElection : v))]), '2026-01-04'),
  ).toBeNull();
  expect(
    paSheet(report([tax.map((v) => (v === date + 0.5 ? dayAfterElection : v))]), '2026-01-05'),
  ).toHaveLength(1);
  expect(paSheet(report([tax.map((v) => (v === date + 0.5 ? preMonday : v))]), today)).toHaveLength(
    1,
  );
  // Mismatched DCED ID class (second-class ID ending in 5 labeled First Class) stays rejected.
  expect(
    paSheet(
      report([tax.map((v) => (v === 'Second Class Townships' ? 'First Class Townships' : v))]),
      today,
    ),
  ).toBeNull();
  expect(
    paSheet(report([entry('03', 'Council Member', 'Jordan Fiction', 2030, true)]), today)?.map(
      (r) => r.holder?.full,
    ),
  ).toEqual(['Jordan Fiction']);
  const auditors = [
    entry('23', 'Chair, Auditors', 'Madison Test', 2030),
    entry('24', 'Secretary, Auditors', 'Avery Sample', 2032),
    entry('25', 'Elected Auditor', 'Sam Example', 2028),
  ];
  expect(paSheet(report(auditors), today)).toHaveLength(3);
  // Partial auditor boards, non-distinct end years, vacant sibling slots, non-person firms,
  // and earlier in-term edits are handled cleanly while retaining valid running-term auditors.
  expect(paSheet(report(auditors.slice(1)), today)).toHaveLength(2);
  expect(paSheet(report(auditors.slice(0, 1)), today)).toHaveLength(1);
  expect(
    paSheet(
      report([...auditors.slice(0, 2), entry('25', 'Elected Auditor', 'RKL LLP', 2028)]),
      today,
    )?.map((r) => r.holder?.full),
  ).toEqual(['Madison Test', 'Avery Sample']);
  expect(
    paSheet(
      report([
        entry('23', 'Chair, Auditors', 'Madison Test', 2030),
        entry('24', 'Secretary, Auditors', 'Avery Sample', 2030),
        entry('25', 'Elected Auditor', 'Vacant', 2028),
      ]),
      today,
    ),
  ).toHaveLength(2);
  const inTerm2024 = Date.parse('2024-03-15') / 86400000 + 25569;
  expect(
    paSheet(
      report([
        entry('23', 'Chair, Auditors', 'Madison Test', 2030).map((v) =>
          v === date + 0.5 ? inTerm2024 : v,
        ),
      ]),
      today,
    ),
  ).toHaveLength(1);
  // Duplicate auditor person or duplicate slot code is still rejected.
  expect(
    paSheet(
      report([
        entry('23', 'Chair, Auditors', 'Madison Test', 2030),
        entry('24', 'Secretary, Auditors', 'Madison Test', 2032),
      ]),
      today,
    ),
  ).toBeNull();
  expect(
    paSheet(
      report([
        entry('23', 'Chair, Auditors', 'Madison Test', 2030),
        entry('23', 'Chair, Auditors', 'Avery Sample', 2032),
      ]),
      today,
    ),
  ).toBeNull();
});

it('does not reset the evidence clock when a failed refresh has an eligible earlier receipt', () => {
  const m = model();
  const updated = Date.parse('2026-12-18') / 86400000 + 25569;
  const rows = (
    paSheet(report([tax.map((v) => (v === date + 0.5 ? updated : v))]), '2026-12-19') ?? []
  )
    .map(directoryHolderOf)
    .filter((t) => t !== null);
  const checked = '2026-12-19T05:00:00.000Z';
  const input = {
    ...m,
    rows,
    outcomes: { [PA_DCED_OFFICIALS.key]: 'failed' },
    retainedChecks: { [PA_DCED_OFFICIALS.key]: checked },
  };
  const { holdings } = placeDirectoryRows(input);
  expect(holdings).toHaveLength(1);
  expect(holdings[0]).toMatchObject({ carried: true, proof: { checked_at: checked } });
  expect(placeDirectoryRows({ ...input, today: '2026-12-28' }).holdings).toMatchObject([
    { carried: true, proof: { checked_at: checked } },
  ]);
});

it('withholds Lycoming non-mayors and Indiana tax collectors without corroboration, and passes them with county term end years when both papers agree', () => {
  for (const county of ['INDIANA', 'LYCOMING']) {
    const table = report([tax, mayor]).map((line) => line.map((v) => (v === 'ALPHA' ? county : v)));
    const rows = paSheet(table, today);
    expect(rows?.map((r) => r.officeTitle)).toEqual(['Mayor / Executive']);
  }

  // Two-paper corroboration: Lycoming board & collector pass when Lycoming county list also prints them,
  // taking the county list's term end year even where DCED disagrees.
  const lycomingTable = report([...board, tax, mayor]).map((line) =>
    line.map((v) => (v === 'ALPHA' ? 'LYCOMING' : v)),
  );
  const lycomingCorroboration = buildPaCountyCorroborationIndex([
    {
      county: 'Lycoming',
      unitName: 'Sample',
      unitKind: 'township',
      officeTitle: 'Board of Supervisors',
      first: 'Robin',
      last: 'Fixture',
      termEnd: '2029',
      sourceUrl:
        'https://lycomingcountypa.gov/Documents/Government/Departments/Voter%20Services/BoroughTownshipOfficials.pdf',
    },
    {
      county: 'Lycoming',
      unitName: 'Sample',
      unitKind: 'township',
      officeTitle: 'Board of Supervisors',
      first: 'Taylor',
      last: 'Example',
      termEnd: '2031',
      sourceUrl:
        'https://lycomingcountypa.gov/Documents/Government/Departments/Voter%20Services/BoroughTownshipOfficials.pdf',
    },
    {
      county: 'Lycoming',
      unitName: 'Sample',
      unitKind: 'township',
      officeTitle: 'Tax Collector',
      first: 'Riley',
      last: 'Sample',
      termEnd: '2029',
      sourceUrl:
        'https://lycomingcountypa.gov/Documents/Government/Departments/Voter%20Services/BoroughTownshipOfficials.pdf',
    },
  ]);
  const lycomingRows = paSheet(lycomingTable, today, lycomingCorroboration);
  expect(lycomingRows?.map((r) => [r.officeTitle, r.holder?.full, r.termEnd])).toEqual([
    ['President / Chairperson', 'Robin Fixture', '2029'],
    ['Supervisor', 'Taylor Example', '2031'],
    ['Tax Collector', 'Riley Sample', '2029'],
    ['Mayor / Executive', 'Alex Example', '2030'],
  ]);

  // Indiana tax collector passes when corroborated by Indiana County Tax Collectors list, taking 2029 termEnd.
  const indianaTable = report([tax, mayor]).map((line) =>
    line.map((v) => (v === 'ALPHA' ? 'INDIANA' : v)),
  );
  const indianaCorroboration = buildPaCountyCorroborationIndex([
    {
      county: 'Indiana',
      unitName: 'Sample',
      unitKind: 'township',
      officeTitle: 'Tax Collector',
      first: 'Riley',
      last: 'Sample',
      termEnd: '2029',
      sourceUrl:
        'https://www.indianacountypa.gov/wp-content/uploads/2026-Tax-Collectors-October.pdf',
    },
  ]);
  const indianaRows = paSheet(indianaTable, today, indianaCorroboration);
  expect(indianaRows?.map((r) => [r.officeTitle, r.holder?.full, r.termEnd])).toEqual([
    ['Tax Collector', 'Riley Sample', '2029'],
    ['Mayor / Executive', 'Alex Example', '2030'],
  ]);
});

it('credits only the exact PA political affiliation on a current, partisan, successfully placed roster', () => {
  const m = model();
  const input = {
    ...m,
    records: new Map([...m.records].map(([k, r]) => [k, { ...r, partisan: true }])),
    outcomes: { [PA_DCED_OFFICIALS.key]: 'ok' },
  };
  const { holdings } = placeDirectoryRows(input);
  expect(holdings.map((h) => h.rosterParty)).toEqual(Array(5).fill('republican'));
  const row = m.rows.find((r) => r.office_title === 'Tax Collector');
  if (!row) throw Error('fixture');
  const democrat = {
    ...row,
    quote: row.quote.replace('Republican', 'Democratic'),
    roster_party: 'democratic' as const,
  };
  expect(placeDirectoryRows({ ...input, rows: [democrat] }).holdings[0]).toMatchObject({
    rosterParty: 'democratic',
    proof: { quote: democrat.quote, source_url: PA_DCED_OFFICIALS.url, checked_at: checkedAt },
  });
  for (const changed of [
    { ...row, roster_party: 'democratic' as const },
    { ...row, quote: row.quote.replace('Republican', 'Other') },
    { ...row, quote: row.quote.replace('Republican', '') },
    { ...row, saved_at: checkedAt },
  ]) {
    expect(
      placeDirectoryRows({ ...input, rows: [changed] }).holdings.map((h) => h.rosterParty),
    ).toEqual([undefined]);
  }
  for (const diff of [
    { records: m.records },
    { outcomes: {} },
    { checkedAt: '2026-12-21T04:00:00.000Z' },
  ]) {
    expect(
      placeDirectoryRows({ ...input, ...diff, rows: [row] }).holdings.map((h) => h.rosterParty),
    ).toEqual([undefined]);
  }
  for (const quote of [
    row.quote.replace('ALPHA', 'INDIANA'),
    row.quote.replace('20 …', '02 …'),
    row.quote.replace('2026-03-21', '2026-03-15'),
    row.quote.replace('SAMPLE TWP', 'OTHER TWP'),
    row.quote.replace('2030', '2028'),
    row.quote.replace('Riley Sample', 'Jordan Sample'),
  ])
    expect(placeDirectoryRows({ ...input, rows: [{ ...row, quote }] }).holdings).toEqual([]);
  expect(placeDirectoryRows({ ...input, rows: [row, democrat] }).holdings).toEqual([]);
});

it('evaluates each staggered board member by their own running term and edit day', () => {
  const asOf = (r: (string | number)[], day: string) =>
    r.map((x) => (x === date + 0.5 ? Date.parse(day) / 86400000 + 25569 : x));
  const [first, second, third] = board;
  if (!first || !second || !third) throw Error('fixture');
  const group = [asOf(first, '2022-02-02'), asOf(second, '2024-07-01'), third];
  const rows = (paSheet(report(group), today) ?? [])
    .map(directoryHolderOf)
    .filter((x) => x !== null);
  expect(rows).toHaveLength(3);
  const old = rows[0];
  if (!old) throw Error('missing mid-term member');
  expect(old.as_of).toBe('2022-02-02');
  // Mid-term row edited after its own 2022-2028 term began is accepted by paEvidence and placed.
  expect(paEvidence(old.quote, today)?.row.holder?.full).toBe('Robin Fixture');
  const placement = placeDirectoryRows({
    ...model(),
    rows,
    records: new Map([...model().records].map(([k, r]) => [k, { ...r, partisan: true }])),
    outcomes: { [PA_DCED_OFFICIALS.key]: 'ok' },
  });
  expect(placement.holdings.map((h) => h.name)).toEqual([
    'Robin Fixture',
    'Taylor Example',
    'Kelly Test',
  ]);
  expect(placement.holdings.every((h) => h.rosterParty === 'republican')).toBe(true);
  expect(placement.listed).toHaveLength(0);
  expect(placement.holdings[0]?.termEnd).toBeNull();
  expect(placement.holdings[0]?.since).toBeNull();
  const mixed = rows.map((row, i) => (i === 0 ? { ...row, read_on: '2026-12-19' } : row));
  expect(placeDirectoryRows({ ...model(), rows: mixed }).holdings).toHaveLength(0);
  expect(
    placeDirectoryRows({ ...model(), rows: rows.slice(1) }).holdings.map((h) => h.name),
  ).toEqual(['Taylor Example', 'Kelly Test']);
  // Rows edited on or before their own term's election day stay rejected.
  expect(paSheet(report([asOf(first, '2021-11-02'), second, third]), today)).toHaveLength(2);
  expect(paSheet(report([first, second, asOf(third, '2025-11-04')]), today)).toHaveLength(2);
  expect(
    paSheet(
      report([asOf(first, '2022-02-02'), asOf(second, '2024-07-01'), asOf(third, '2025-11-04')]),
      today,
    ),
  ).toHaveLength(2);
  expect(
    paSheet(
      report([asOf(first, '2022-02-02'), asOf(second, '2024-07-01'), asOf(third, '2025-12-22')]),
      today,
    ),
  ).toHaveLength(3);
  expect(paSheet(report([asOf(tax, '2025-11-04')]), today)).toBeNull();
  expect(paSheet(report([asOf(tax, '2025-12-22')]), today)).toHaveLength(1);
});

const councilDay = '2026-12-21';
const council = ['Ari', 'Bea', 'Cory', 'Drew', 'Eli', 'Flo', 'Gia'].map((given, index) => [
  'ALLEGHENY',
  '020063',
  'ASPINWALL BORO',
  'Boroughs',
  '0' + String(index + 2),
  index === 0 ? 'President / Chairperson' : 'Council Member',
  given + ' Fixture',
  'Democrat',
  index < 3 ? 2028 : 2030,
  index === 0 ? Date.parse('2024-01-09') / 86400000 + 25569 : date,
  'Private',
  'private@example.org',
  'Private',
]);
function councilRows(entries: (number | string)[][], day = councilDay) {
  const data = report(entries).map((row) =>
    row[0] === 'BETA' ? ['ALLEGHENY', ...row.slice(1)] : row,
  );
  return (paSheet(data, day) ?? []).map(directoryHolderOf).filter((row) => row !== null);
}

it('keeps valid borough council members while rejecting ward titles, duplicates, and over-capacity rosters', () => {
  const rows = councilRows(council);
  expect(rows).toHaveLength(7);
  expect(JSON.stringify(rows)).not.toContain('Private');
  expect(rows.filter((row) => paEvidence(row.quote, councilDay))).toHaveLength(7);
  // Group-level disqualifiers drop the whole council: duplicate non-chair person, ward title, over-capacity, duplicate code.
  for (const [i, j, value] of [
    [2, 6, 'Bea Fixture'],
    [3, 5, 'Council Member Ward 2'],
  ] as const) {
    const changed = council.map((row, index) =>
      row.map((item, k) => (index === i && j === k ? value : item)),
    );
    expect(councilRows(changed)).toHaveLength(0);
  }
  // When the Chairperson (code 02) also appears on a regular Council Member line, deduplicate once
  // and keep the President / Chairperson row.
  const chairAlsoMember = council.map((row, index) =>
    row.map((item, k) => (index === 2 && k === 6 ? 'Ari Fixture' : item)),
  );
  const dedupedCouncil = councilRows(chairAlsoMember);
  expect(dedupedCouncil).toHaveLength(6);
  expect(dedupedCouncil.filter((r) => r.name === 'Ari Fixture').map((r) => r.office_title)).toEqual(
    ['President / Chairperson'],
  );
  expect(councilRows([...council, ...council.slice(0, 1)])).toHaveLength(0);
  expect(
    councilRows([
      ...council,
      [
        'ALLEGHENY',
        '020063',
        'ASPINWALL BORO',
        'Boroughs',
        '09',
        'Council Member',
        'Hal Fixture',
        'Democrat',
        2030,
        date,
        'Private',
        'private@example.org',
        'Private',
      ],
    ]),
  ).toHaveLength(0);
  // Row-level defects (edit on/before election day or Vacant) drop only the affected row.
  for (const [i, j, value] of [
    [0, 9, Date.parse('2023-11-07') / 86400000 + 25569],
    [5, 9, Date.parse('2025-11-04') / 86400000 + 25569],
    [2, 6, 'Vacant'],
  ] as const) {
    const changed = council.map((row, index) =>
      row.map((item, k) => (index === i && j === k ? value : item)),
    );
    expect(councilRows(changed)).toHaveLength(6);
  }
  // A too-far end year (2032 on a 4-year council seat) edited in 2026 keeps the person with null termEnd.
  const wrongEndCouncil = councilRows(
    council.map((row, index) => row.map((item, k) => (index === 3 && k === 8 ? 2032 : item))),
  );
  expect(wrongEndCouncil).toHaveLength(7);
  expect(wrongEndCouncil.find((r) => r.name === 'Drew Fixture')?.term_end).toBeNull();
  // Partial (6-seat) and 5-seat borough councils without a county receipt are preserved.
  expect(councilRows(council.slice(1))).toHaveLength(6);
  expect(councilRows(council.slice(0, 5))).toHaveLength(5);
  const unreceipted = council
    .slice(0, 5)
    .map((row) => row.map((item, k) => (k === 1 ? '020073' : k === 2 ? 'AVALON BORO' : item)));
  expect(councilRows(unreceipted)).toHaveLength(5);
  // Wrong municipality class (township code ending in 3) is still rejected.
  expect(
    councilRows(
      council.map((row) => row.map((item, k) => (k === 3 ? 'Second Class Townships' : item))),
    ),
  ).toHaveLength(0);
});

it('binds the reviewed DCED borough ID to its exact Census office and only places current entries', () => {
  const county = jurisdiction('census:990002', {
    kind: 'county',
    name: 'Allegheny County',
    state: 'PA',
    census_active: true,
  });
  const u = jurisdiction('census:133461', {
    kind: 'city',
    name: 'Aspinwall borough',
    state: 'PA',
    census_active: true,
  });
  const o = office('pa-council', {
    jurisdiction_key: u.source_key,
    district_key: 'tiger:place:4203320',
    title: 'Aspinwall borough Council',
    office_type_id: 'city-council',
    seats: 7,
    body_size: 7,
    partisan: true,
  });
  const ref = officeRef(o.slug, {
    jurisdiction_key: u.source_key,
    jurisdiction_kind: 'city',
    district_key: o.district_key,
    office_type_id: o.office_type_id,
    template_key: 'borough-council',
    county_geoid: '42003',
    body_size: 7,
    seats: 7,
    term_years: 4,
  });
  const countyRef = officeRef('pa-county', {
    jurisdiction_key: county.source_key,
    jurisdiction_kind: 'county',
    county_geoid: '42003',
    district_key: 'tiger:county:42003',
  });
  const m = {
    rows: councilRows(council),
    outcomes: { [PA_DCED_OFFICIALS.key]: 'ok' },
    refs: [countyRef, ref],
    units: [county, u],
    offices: [bodyOfficeOf(o)],
    records: new Map([[o.slug, o]]),
    today: councilDay,
    checkedAt: councilDay + 'T05:00:00.000Z',
  };
  const { holdings } = placeDirectoryRows(m);
  expect(holdings).toHaveLength(7);
  expect(holdings.every((h) => h.rosterParty === 'democratic')).toBe(true);
  expect(
    holdings.every((h) => h.officeKey === o.slug && h.since === null && h.termEnd === null),
  ).toBe(true);
  for (const change of [
    { body_size: 5 },
    { term_years: 2 },
    { county_geoid: '42005' },
    { seats: 5 },
    { template_key: null },
  ]) {
    expect(
      placeDirectoryRows({ ...m, refs: [countyRef, { ...ref, ...change }] }).holdings,
    ).toHaveLength(0);
  }
  const district_key = 'tiger:place:4299999';
  expect(
    placeDirectoryRows({
      ...m,
      refs: [countyRef, { ...ref, district_key }],
      records: new Map([[o.slug, { ...o, district_key }]]),
    }).holdings,
  ).toHaveLength(0);
  expect(placeDirectoryRows({ ...m, today: '2026-12-29' }).holdings).toHaveLength(7);
  expect(placeDirectoryRows({ ...m, rows: m.rows.slice(1) }).holdings).toHaveLength(6);
  // Borough councils without a hand-entered county receipt also place cleanly onto their borough-council office.
  const avalon = jurisdiction('census:133999', {
    kind: 'city',
    name: 'Avalon borough',
    state: 'PA',
    census_active: true,
  });
  const avalonOffice = office('pa-avalon-council', {
    jurisdiction_key: avalon.source_key,
    district_key: 'tiger:place:4203608',
    title: 'Avalon borough Council',
    office_type_id: 'city-council',
    seats: 7,
    body_size: 7,
    partisan: true,
  });
  const avalonRef = officeRef(avalonOffice.slug, {
    jurisdiction_key: avalon.source_key,
    jurisdiction_kind: 'city',
    district_key: avalonOffice.district_key,
    office_type_id: avalonOffice.office_type_id,
    template_key: 'borough-council',
    county_geoid: '42003',
    body_size: 7,
    seats: 7,
    term_years: 4,
  });
  const avalonEntries = council
    .slice(1, 6)
    .map((row) => row.map((item, k) => (k === 1 ? '020073' : k === 2 ? 'AVALON BORO' : item)));
  const avalonPlaced = placeDirectoryRows({
    rows: councilRows(avalonEntries),
    outcomes: { [PA_DCED_OFFICIALS.key]: 'ok' },
    refs: [countyRef, avalonRef],
    units: [county, avalon],
    offices: [bodyOfficeOf(avalonOffice)],
    records: new Map([[avalonOffice.slug, avalonOffice]]),
    today: councilDay,
    checkedAt: councilDay + 'T05:00:00.000Z',
  });
  expect(avalonPlaced.holdings).toHaveLength(5);
  expect(avalonPlaced.holdings.every((h) => h.officeKey === avalonOffice.slug)).toBe(true);
});

it('retains officers with valid comma roles or ALL-CAPS suffixes and normalizes unit punctuation and South New Castle CDP', () => {
  const auditors = [
    entry('23', 'Chair, Auditors', 'JANE DOE, CHAIRMAN', 2030),
    entry('24', 'Secretary, Auditors', 'JOHN SMITH, JR., Secretary', 2032),
    entry('25', 'Elected Auditor', 'MARY JONES, Treasurer', 2028),
  ];
  const parsed = paSheet(report(auditors), today);
  expect(parsed).toHaveLength(3);
  expect(parsed?.map((r) => [r.holder?.full, r.role])).toEqual([
    ['JANE DOE', 'CHAIRMAN'],
    ['JOHN SMITH JR.', 'Secretary'],
    ['MARY JONES', 'Treasurer'],
  ]);
  for (const badName of [
    'JANE DOE, ACTING CHAIR',
    'Borough Secretary',
    'Township Treasurer',
    'Vacant, Secretary',
  ]) {
    expect(paSheet(report([entry('20', 'Tax Collector', badName, 2030)]), today)).toBeNull();
  }
  const county = jurisdiction('census:991001', {
    kind: 'county',
    name: 'Alpha County',
    state: 'PA',
    census_active: true,
  });
  const countyRef = officeRef('pa-norm-county', {
    jurisdiction_key: county.source_key,
    jurisdiction_kind: 'county',
    county_geoid: '42001',
    district_key: 'tiger:county:42001',
  });
  for (const [dcedUnit, censusName, isTown] of [
    ['ST CLAIR TWP', 'St. Clair township', true],
    ['MT PLEASANT BORO', 'Mount Pleasant borough', false],
    ['OHARA TWP', "O'Hara township", true],
    ['VALLEY HI BORO', 'Valley-Hi borough', false],
    ['SOUTH NEW CASTLE BORO', 'South New Castle CDP', false],
  ] as const) {
    const u = jurisdiction('census:991002', {
      kind: isTown ? 'township' : 'city',
      name: censusName,
      state: 'PA',
      census_active: true,
    });
    const o = office('pa-norm-tax', {
      jurisdiction_key: u.source_key,
      district_key: isTown ? 'tiger:cousub:4200100001' : 'tiger:place:4200001',
      title: censusName + ' Tax Collector',
      office_type_id: isTown ? 'township-officer' : 'city-officer',
      seats: 1,
    });
    const ref = officeRef(o.slug, {
      jurisdiction_key: u.source_key,
      jurisdiction_kind: isTown ? 'township' : 'city',
      county_geoid: '42001',
      district_key: o.district_key,
      office_type_id: o.office_type_id,
      seats: 1,
    });
    const row = [
      'ALPHA',
      isTown ? '010015' : '010013',
      dcedUnit,
      isTown ? 'Second Class Townships' : 'Boroughs',
      '20',
      'Tax Collector',
      'Riley Sample',
      'Republican',
      2030,
      date + 0.5,
      'Private',
      'private@example.org',
      'Private',
    ];
    const rows = (paSheet(report([row]), today) ?? [])
      .map(directoryHolderOf)
      .filter((r) => r !== null);
    expect(
      placeDirectoryRows({
        rows,
        units: [county, u],
        refs: [countyRef, ref],
        records: new Map([[o.slug, o]]),
        offices: [bodyOfficeOf(o)],
        today,
        checkedAt,
      }).holdings,
      dcedUnit,
    ).toHaveLength(1);
  }
});

it('keeps rows edited on 2027-12-02 whose terms still run when the clock is set to 2028-01-03', () => {
  const jan3 = '2028-01-03';
  const dec2Excel = Date.parse('2027-12-02') / 86400000 + 25569;
  expect(paTurnoverYear('2028-01-02')).toBe(2026);
  expect(paTurnoverYear(jan3)).toBe(2028);

  const rowWith = (
    id: string,
    unit: string,
    kind: string,
    code: string,
    title: string,
    name: string,
    end: number,
  ) => ['ALPHA', id, unit, kind, code, title, name, 'Democratic', end, dec2Excel];

  const rows = paSheet(
    report([
      // 4-year Mayor ending 2030 (began 2026-01-05): still running on 2028-01-03.
      rowWith('010013', 'SAMPLE BORO', 'Boroughs', '01', 'Mayor / Executive', 'Morgan Birch', 2030),
      // 6-year Supervisor ending 2030 (began 2024-01-01) and 2032 (began 2026-01-05): still running.
      rowWith(
        '010015',
        'SAMPLE TWP',
        'Second Class Townships',
        '02',
        'President / Chairperson',
        'Avery Cedar',
        2030,
      ),
      rowWith(
        '010015',
        'SAMPLE TWP',
        'Second Class Townships',
        '03',
        'Supervisor',
        'Quinn Elm',
        2032,
      ),
      // Term ending 2028 expired on first Monday of January 2028 (2028-01-03): must be excluded.
      rowWith(
        '010015',
        'SAMPLE TWP',
        'Second Class Townships',
        '04',
        'Supervisor',
        'Casey Expired',
        2028,
      ),
      // 4-year Tax Collector ending 2032 edited 2027-12-02 (after Nov 2027 election): held before
      // first Monday of January 2028, then accepted on swear-in day (2028-01-03).
      rowWith(
        '010015',
        'SAMPLE TWP',
        'Second Class Townships',
        '20',
        'Tax Collector',
        'Jamie Incoming',
        2032,
      ),
    ]),
    jan3,
  );

  expect(rows?.map((r) => [r.holder?.full, r.termEnd, r.asOf])).toEqual([
    ['Morgan Birch', '2030', '2027-12-02'],
    ['Avery Cedar', '2030', '2027-12-02'],
    ['Quinn Elm', '2032', '2027-12-02'],
    ['Jamie Incoming', '2032', '2027-12-02'],
  ]);
  expect(
    paSheet(
      report([
        rowWith(
          '010015',
          'SAMPLE TWP',
          'Second Class Townships',
          '20',
          'Tax Collector',
          'Jamie Incoming',
          2032,
        ),
      ]),
      '2028-01-02',
    ),
  ).toBeNull();
});

it('does not refuse a person for a wrong or empty end year alone and rejects tax collection firms', () => {
  // Tax collector edited in 2026 with wrong end year 2032 (4-year office) -> kept with null termEnd.
  const wrongEndTax = paSheet(report([tax.map((v) => (v === 2030 ? 2032 : v))]), today);
  expect(wrongEndTax).toHaveLength(1);
  expect(wrongEndTax?.[0]).toMatchObject({
    holder: { full: 'Riley Sample' },
    termEnd: null,
    asOf: '2026-03-21',
  });

  // Tax collector edited in 2026 with blank end year -> kept with null termEnd.
  const blankEndTax = paSheet(report([tax.map((v) => (v === 2030 ? '' : v))]), today);
  expect(blankEndTax).toHaveLength(1);
  expect(blankEndTax?.[0]).toMatchObject({
    holder: { full: 'Riley Sample' },
    termEnd: null,
  });

  // Stale row from 2024 with wrong or blank end year stays rejected.
  const stale2024 = Date.parse('2024-03-15') / 86400000 + 25569;
  expect(
    paSheet(
      report([tax.map((v) => (v === 2030 ? 2032 : v === date + 0.5 ? stale2024 : v))]),
      today,
    ),
  ).toBeNull();
  expect(
    paSheet(report([tax.map((v) => (v === 2030 ? '' : v === date + 0.5 ? stale2024 : v))]), today),
  ).toBeNull();

  // Tax collection firms and government offices are rejected as Tax Collectors.
  for (const firm of [
    'Berkheimer Tax Innovations',
    'Keystone Collections Group',
    'Jordan Tax Service',
    'HAB-DLT',
    'Central Tax Bureau',
    'County Treasurer',
  ]) {
    expect(paSheet(report([entry('20', 'Tax Collector', firm, 2030)]), today), firm).toBeNull();
  }
});

it('widens roleOf and placement to First Class Townships, 5-supervisor Second Class Townships, Cities, and Counties without duplicating Mt. Lebanon or Penn Hills', () => {
  // First Class Township roleOf accepts codes 02 and 03..17 with verified sizes.
  expect(paRoleOf('First Class Townships', '02', '090154')).toMatchObject({
    role: 'Board of Commissioners',
    seats: 7,
    termYears: 4,
  });
  expect(paRoleOf('First Class Townships', '17', '090154')).toMatchObject({
    role: 'Board of Commissioners',
    seats: 7,
    termYears: 4,
  });
  // Verified 5-supervisor Second Class Township (Butler Cranberry Twp 100575) gets 5; Venango Cranberry (610275) and unlisted stay 3.
  expect(paRoleOf('Second Class Townships', '02', '100575')).toMatchObject({
    role: 'Board of Supervisors',
    seats: 5,
    termYears: 6,
  });
  expect(paRoleOf('Second Class Townships', '02', '610275')).toMatchObject({
    role: 'Board of Supervisors',
    seats: 3,
    termYears: 6,
  });
  expect(paRoleOf('Second Class Townships', '02', '010015')).toMatchObject({
    role: 'Board of Supervisors',
    seats: 3,
    termYears: 6,
  });
  // Converted First Class Townships with legacy -5 DCED IDs (Lower Macungie 390305, Pocono 450365).
  expect(
    paRosterEvidence(
      [
        'LEHIGH',
        '390305',
        'LOWER MACUNGIE TWP',
        'First Class Townships',
        '03',
        'Commissioner',
        'Skyler Pine',
        'Republican',
        '2030',
        '2026-03-21',
      ].join(' … '),
      today,
    )?.seats,
  ).toBe(5);

  const county = jurisdiction('census:995001', {
    kind: 'county',
    name: 'Alpha County',
    state: 'PA',
    census_active: true,
  });
  const fctUnit = jurisdiction('census:174278', {
    kind: 'township',
    name: 'Bristol township',
    state: 'PA',
    census_active: true,
  });
  const sct5Unit = jurisdiction('census:174291', {
    kind: 'township',
    name: 'Cranberry township',
    state: 'PA',
    census_active: true,
  });
  const mtLebanon = jurisdiction('census:133655', {
    kind: 'city',
    name: 'Mount Lebanon municipality',
    state: 'PA',
    census_active: true,
  });
  const cityUnit = jurisdiction('census:995010', {
    kind: 'city',
    name: 'Oakridge city',
    state: 'PA',
    census_active: true,
  });
  const boro5Unit = jurisdiction('census:187201', {
    kind: 'city',
    name: 'New Oxford borough',
    state: 'PA',
    census_active: true,
  });

  const offices = [
    office('pa-alpha-comm', {
      title: 'Alpha County Commissioners',
      jurisdiction_key: county.source_key,
      district_key: 'tiger:county:42001',
      seats: 3,
      office_type_id: 'county-commission',
    }),
    office('pa-alpha-sheriff', {
      title: 'Alpha County Sheriff',
      jurisdiction_key: county.source_key,
      district_key: 'tiger:county:42001',
      seats: 1,
      office_type_id: 'sheriff',
    }),
    office('pa-alpha-coroner', {
      title: 'Alpha County Coroner',
      jurisdiction_key: county.source_key,
      district_key: 'tiger:county:42001',
      seats: 1,
      office_type_id: 'county-row-other',
    }),
    office('pa-bristol-board', {
      title: 'Bristol township Board of Supervisors',
      jurisdiction_key: fctUnit.source_key,
      district_key: 'tiger:cousub:4200108804',
      seats: 7,
      body_size: 7,
      office_type_id: 'township-board',
    }),
    office('pa-cranberry-board', {
      title: 'Cranberry township Board of Supervisors',
      jurisdiction_key: sct5Unit.source_key,
      district_key: 'tiger:cousub:4200116912',
      seats: 5,
      body_size: 5,
      office_type_id: 'township-board',
    }),
    office('pa-mt-lebanon-council', {
      title: 'Mount Lebanon municipality Council',
      jurisdiction_key: mtLebanon.source_key,
      district_key: 'tiger:place:4251794',
      seats: 5,
      body_size: 5,
      office_type_id: 'city-council',
    }),
    office('pa-oakridge-mayor', {
      title: 'Oakridge city Mayor',
      jurisdiction_key: cityUnit.source_key,
      district_key: 'tiger:place:4299010',
      seats: 1,
      office_type_id: 'mayor',
    }),
    office('pa-oakridge-council', {
      title: 'Oakridge city Council',
      jurisdiction_key: cityUnit.source_key,
      district_key: 'tiger:place:4299010',
      seats: 4,
      body_size: 4,
      office_type_id: 'city-council',
    }),
    office('pa-newoxford-council', {
      title: 'New Oxford borough Council',
      jurisdiction_key: boro5Unit.source_key,
      district_key: 'tiger:place:4253872',
      seats: 5,
      body_size: 5,
      office_type_id: 'city-council',
    }),
  ];

  const refs = offices.map((o) =>
    officeRef(o.slug, {
      jurisdiction_key: o.jurisdiction_key,
      jurisdiction_kind:
        o.jurisdiction_key === county.source_key
          ? 'county'
          : o.jurisdiction_key === fctUnit.source_key || o.jurisdiction_key === sct5Unit.source_key
            ? 'township'
            : 'city',
      county_geoid: '42001',
      district_key: o.district_key,
      office_type_id: o.office_type_id,
      seats: o.seats,
      body_size: o.body_size,
      template_key: o.slug === 'pa-newoxford-council' ? 'borough-council' : null,
      term_years: o.slug === 'pa-newoxford-council' ? 4 : null,
    }),
  );

  const dcedEntries: (string | number)[][] = [
    // County commissioners + sheriff + coroner
    [
      'ALPHA',
      '010001',
      'ALPHA COUNTY',
      'Counties',
      '02',
      'President / Chairperson',
      'Robin Alder',
      'Republican',
      2028,
      date,
    ],
    [
      'ALPHA',
      '010001',
      'ALPHA COUNTY',
      'Counties',
      '03',
      'Commissioner',
      'Taylor Aspen',
      'Democratic',
      2028,
      date,
    ],
    [
      'ALPHA',
      '010001',
      'ALPHA COUNTY',
      'Counties',
      '65',
      'Sheriff',
      'Casey Maple',
      'Republican',
      2030,
      date,
    ],
    [
      'ALPHA',
      '010001',
      'ALPHA COUNTY',
      'Counties',
      '60',
      'Coroner',
      'Jordan Willow',
      'Republican',
      2030,
      date,
    ],
    // First Class Township (Bristol, verified 7 commissioners)
    ...['Ada', 'Ben', 'Cam', 'Dee', 'Eli', 'Fay', 'Gus'].map((g, i) => [
      'ALPHA',
      '090154',
      'BRISTOL TWP',
      'First Class Townships',
      String(i + 2).padStart(2, '0'),
      i === 0 ? 'President / Chairperson' : 'Commissioner',
      g + ' Spruce',
      'Democratic',
      i < 3 ? 2028 : 2030,
      date,
    ]),
    // Listed 5-supervisor Second Class Township (Cranberry, verified 5 supervisors)
    ...['Hal', 'Ivy', 'Jay', 'Kim', 'Leo'].map((g, i) => [
      'ALPHA',
      '100575',
      'CRANBERRY TWP',
      'Second Class Townships',
      String(i + 2).padStart(2, '0'),
      i === 0 ? 'President / Chairperson' : 'Supervisor',
      g + ' Birch',
      'Republican',
      i < 2 ? 2028 : i < 4 ? 2030 : 2032,
      date,
    ]),
    // Mount Lebanon (First Class Township in DCED, municipality Council in our model: no second board)
    ...['Mae', 'Ned', 'Ora', 'Pat', 'Ray'].map((g, i) => [
      'ALPHA',
      '022164',
      'MT LEBANON TWP',
      'First Class Townships',
      String(i + 2).padStart(2, '0'),
      i === 0 ? 'President / Chairperson' : 'Commissioner',
      g + ' Linden',
      'Democratic',
      i < 3 ? 2028 : 2030,
      date,
    ]),
    // City mayor + 4-member council
    [
      'ALPHA',
      '010092',
      'OAKRIDGE CITY',
      'Cities',
      '01',
      'Mayor / Executive',
      'Sam Laurel',
      'Democratic',
      2030,
      date,
    ],
    ...['Tia', 'Uma', 'Val', 'Wes'].map((g, i) => [
      'ALPHA',
      '010092',
      'OAKRIDGE CITY',
      'Cities',
      String(i + 2).padStart(2, '0'),
      i === 0 ? 'President / Chairperson' : 'Council Member',
      g + ' Rowan',
      'Democratic',
      i < 2 ? 2028 : 2030,
      date,
    ]),
    // Verified 5-seat borough council (New Oxford 010813)
    ...['Zoe', 'Art', 'Bea', 'Cal', 'Dot'].map((g, i) => [
      'ALPHA',
      '010813',
      'NEW OXFORD BORO',
      'Boroughs',
      String(i + 2).padStart(2, '0'),
      i === 0 ? 'President / Chairperson' : 'Council Member',
      g + ' Hazel',
      'Republican',
      i < 3 ? 2028 : 2030,
      date,
    ]),
  ];

  // Note: 090154/100545/022164 have different county prefixes in real DCED; remap county rows to match.
  const table = report(dcedEntries).map((r) => {
    const id = String(r[1]);
    if (id === '090154') return ['ALPHA', '010154', ...r.slice(2)];
    if (id === '100575') return ['ALPHA', '010575', ...r.slice(2)];
    if (id === '022164') return ['ALPHA', '012164', ...r.slice(2)];
    return r;
  });
  // Instead, use the true county prefixes from the 67-county fixture so verified IDs stay intact:
  const trueTable = [
    header,
    ...Array.from({ length: 67 }, (_, i) => {
      const code = String(i + 1).padStart(2, '0');
      const name =
        code === '01'
          ? 'ALPHA'
          : code === '02'
            ? 'ALLEGHENY'
            : code === '09'
              ? 'BUCKS'
              : code === '10'
                ? 'BUTLER'
                : code === '51'
                  ? 'PHILADELPHIA'
                  : 'TEST ' + String(i);
      return [
        name,
        code + '1233',
        'TEST BORO',
        code === '51' ? 'Counties' : 'Boroughs',
        '30',
        'Secretary',
        'Casey Fixture',
        '',
        2028,
        date,
      ];
    }),
    ...dcedEntries.map((r) => {
      const id = String(r[1]);
      if (id === '090154') return ['BUCKS', ...r.slice(1)];
      if (id === '100575') return ['BUTLER', ...r.slice(1)];
      if (id === '022164') return ['ALLEGHENY', ...r.slice(1)];
      return r;
    }),
  ];
  expect(table).toBeTruthy();

  const bucksCounty = jurisdiction('census:995002', {
    kind: 'county',
    name: 'Bucks County',
    state: 'PA',
    census_active: true,
  });
  const butlerCounty = jurisdiction('census:995003', {
    kind: 'county',
    name: 'Butler County',
    state: 'PA',
    census_active: true,
  });
  const alleghenyCounty = jurisdiction('census:995004', {
    kind: 'county',
    name: 'Allegheny County',
    state: 'PA',
    census_active: true,
  });

  const fixedOffices = offices.map((o) => {
    if (o.slug === 'pa-bristol-board') return { ...o, district_key: 'tiger:cousub:4201708804' };
    if (o.slug === 'pa-cranberry-board') return { ...o, district_key: 'tiger:cousub:4201916912' };
    return o;
  });
  const fixedRefs = [
    ...fixedOffices.map((o) => {
      const countyGeoid =
        o.slug === 'pa-bristol-board'
          ? '42017'
          : o.slug === 'pa-cranberry-board'
            ? '42019'
            : o.slug === 'pa-mt-lebanon-council'
              ? '42003'
              : '42001';
      return officeRef(o.slug, {
        jurisdiction_key: o.jurisdiction_key,
        jurisdiction_kind:
          o.jurisdiction_key === county.source_key
            ? 'county'
            : o.jurisdiction_key === fctUnit.source_key ||
                o.jurisdiction_key === sct5Unit.source_key
              ? 'township'
              : 'city',
        county_geoid: countyGeoid,
        district_key: o.district_key,
        office_type_id: o.office_type_id,
        seats: o.seats,
        body_size: o.body_size,
        template_key: o.slug === 'pa-newoxford-council' ? 'borough-council' : null,
        term_years: o.slug === 'pa-newoxford-council' ? 4 : null,
      });
    }),
    officeRef('pa-bucks-ref', {
      jurisdiction_key: bucksCounty.source_key,
      jurisdiction_kind: 'county',
      county_geoid: '42017',
      district_key: 'tiger:county:42017',
    }),
    officeRef('pa-butler-ref', {
      jurisdiction_key: butlerCounty.source_key,
      jurisdiction_kind: 'county',
      county_geoid: '42019',
      district_key: 'tiger:county:42019',
    }),
    officeRef('pa-allegheny-ref', {
      jurisdiction_key: alleghenyCounty.source_key,
      jurisdiction_kind: 'county',
      county_geoid: '42003',
      district_key: 'tiger:county:42003',
    }),
  ];
  expect(refs).toHaveLength(9);

  const parsedRows = (paSheet(trueTable, today) ?? [])
    .map(directoryHolderOf)
    .filter((r) => r !== null);
  expect(parsedRows).toHaveLength(31);

  const { holdings } = placeDirectoryRows({
    rows: parsedRows,
    units: [
      county,
      bucksCounty,
      butlerCounty,
      alleghenyCounty,
      fctUnit,
      sct5Unit,
      mtLebanon,
      cityUnit,
      boro5Unit,
    ],
    refs: fixedRefs,
    records: new Map(fixedOffices.map((o) => [o.slug, o])),
    offices: fixedOffices.map(bodyOfficeOf),
    today,
    checkedAt,
  });

  const countsByOffice = new Map<string, number>();
  for (const h of holdings) {
    countsByOffice.set(h.officeKey, (countsByOffice.get(h.officeKey) ?? 0) + 1);
  }
  expect(Object.fromEntries(countsByOffice)).toEqual({
    'pa-alpha-comm': 2,
    'pa-alpha-sheriff': 1,
    'pa-alpha-coroner': 1,
    'pa-bristol-board': 7,
    'pa-cranberry-board': 5,
    'pa-mt-lebanon-council': 5,
    'pa-oakridge-mayor': 1,
    'pa-oakridge-council': 4,
    'pa-newoxford-council': 5,
  });
});

it('retains unverified First Class Townships up to 15 seats, deduplicates Chair+Member lines, and preserves distinct generational suffixes while keeping other caps strict', () => {
  // 1. Unverified First Class Townships allow up to the statutory 15 commissioners marked variableSeats: true;
  // verified First Class Townships (e.g. 090154 = 7) and Second Class Townships (3) keep strict caps.
  expect(paRoleOf('First Class Townships', '02', '022854')).toMatchObject({
    role: 'Board of Commissioners',
    seats: 15,
    variableSeats: true,
    termYears: 4,
  });
  expect(paRoleOf('First Class Townships', '02', '090154')).toMatchObject({
    role: 'Board of Commissioners',
    seats: 7,
    variableSeats: false,
    termYears: 4,
  });
  expect(paRoleOf('Second Class Townships', '02', '010015')).toMatchObject({
    role: 'Board of Supervisors',
    seats: 3,
    termYears: 6,
  });

  const makeFirstClassRows = (id: string, unit: string, count: number) =>
    Array.from({ length: count }, (_, idx) => [
      'ALPHA',
      id,
      unit,
      'First Class Townships',
      String(idx + 2).padStart(2, '0'),
      idx === 0 ? 'President / Chairperson' : 'Commissioner',
      `Alex${String.fromCharCode(65 + idx)} Cedar`,
      'Democratic',
      idx % 2 === 0 ? 2028 : 2030,
      date,
    ]);

  // 9-, 11-, 14-, and 15-member unverified First Class Townships all pass; 16 exceeds statutory max 15.
  for (const count of [9, 11, 14, 15]) {
    const parsed = paSheet(report(makeFirstClassRows('012854', 'NORTHWARD TWP', count)), today);
    expect(parsed, `count=${String(count)}`).toHaveLength(count);
  }
  expect(paSheet(report(makeFirstClassRows('012854', 'NORTHWARD TWP', 16)), today)).toBeNull();

  // Verified 7-seat First Class Township (090154) still strictly rejects 8 members.
  const boroAndFctTable = [
    header,
    ...Array.from({ length: 67 }, (_, i) => {
      const code = String(i + 1).padStart(2, '0');
      const name =
        code === '01'
          ? 'ALPHA'
          : code === '09'
            ? 'BUCKS'
            : code === '51'
              ? 'PHILADELPHIA'
              : 'TEST ' + String(i);
      return [
        name,
        code + '1233',
        'TEST BORO',
        code === '51' ? 'Counties' : 'Boroughs',
        '30',
        'Secretary',
        'Casey Fixture',
        '',
        2028,
        date,
      ];
    }),
    ...Array.from({ length: 8 }, (_, idx) => [
      'BUCKS',
      '090154',
      'BRISTOL TWP',
      'First Class Townships',
      String(idx + 2).padStart(2, '0'),
      idx === 0 ? 'President / Chairperson' : 'Commissioner',
      `Jordan${String.fromCharCode(65 + idx)} Pine`,
      'Democratic',
      2028,
      date,
    ]),
  ];
  expect(paSheet(boroAndFctTable, today)).toBeNull();

  // Unverified Second Class Township still strictly rejects 4 supervisors.
  expect(
    paSheet(report([...board, entry('05', 'Supervisor', 'Morgan Alder', 2030)]), today),
  ).toBeNull();

  // 2. One person appearing on two lines (Chair code 02 + regular Supervisor code 03) deduplicates
  // to count once and retains the Chair title, even when 4 lines cover a 3-seat board.
  const chairPlusMember = [
    entry('02', 'President / Chairperson', 'Robin Fixture', 2028),
    entry('03', 'Supervisor', 'Robin Fixture', 2028),
    entry('04', 'Supervisor', 'Taylor Example', 2030),
    entry('05', 'Supervisor', 'Kelly Test', 2032),
  ];
  const dedupedBoard = paSheet(report(chairPlusMember), today);
  expect(dedupedBoard).toHaveLength(3);
  expect(dedupedBoard?.map((r) => [r.holder?.full, r.officeTitle])).toEqual([
    ['Robin Fixture', 'President / Chairperson'],
    ['Taylor Example', 'Supervisor'],
    ['Kelly Test', 'Supervisor'],
  ]);

  // Two non-chair member lines duplicating the same person still reject the board.
  const duplicateNonChair = [
    entry('02', 'President / Chairperson', 'Robin Fixture', 2028),
    entry('03', 'Supervisor', 'Taylor Example', 2030),
    entry('04', 'Supervisor', 'Taylor Example', 2032),
  ];
  expect(paSheet(report(duplicateNonChair), today)).toBeNull();

  // 3. Two distinct people sharing first+last name with different generational suffixes stay distinct.
  const fatherAndSon = [
    entry('02', 'President / Chairperson', 'John Sample Sr.', 2028),
    entry('03', 'Supervisor', 'John Sample Jr.', 2030),
    entry('04', 'Supervisor', 'Kelly Test', 2032),
  ];
  const parsedRelatives = paSheet(report(fatherAndSon), today);
  expect(parsedRelatives).toHaveLength(3);
  expect(parsedRelatives?.map((r) => [r.holder?.full, r.holder?.suffix])).toEqual([
    ['John Sample Sr.', 'sr'],
    ['John Sample Jr.', 'jr'],
    ['Kelly Test', null],
  ]);

  const romanSuffixes = [
    entry('02', 'President / Chairperson', 'Alex Mercer II', 2028),
    entry('03', 'Supervisor', 'Alex Mercer III', 2030),
    entry('04', 'Supervisor', 'Alex Mercer IV', 2032),
  ];
  expect(paSheet(report(romanSuffixes), today)).toHaveLength(3);

  // Identical name and identical suffix on two non-chair member lines still rejects.
  const sameSuffixDuplicate = [
    entry('02', 'President / Chairperson', 'Robin Fixture', 2028),
    entry('03', 'Supervisor', 'John Sample Jr.', 2030),
    entry('04', 'Supervisor', 'John Sample Jr.', 2032),
  ];
  expect(paSheet(report(sameSuffixDuplicate), today)).toBeNull();
});

it('keeps people with firm-like surnames outside tax collector, strips trailing titles, splits concatenated names, and rejects collection firms (DN-210)', () => {
  // 12 synthetic kept-person patterns across Bureau/Berkheimer surnames, trailing titles
  // (Tax Collector, CPA, Elected), and concatenated FirstLast / initial+last tokens.
  const keptCases: readonly (readonly [
    code: string,
    title: string,
    rawName: string,
    expectedFull: string,
    borough?: boolean,
  ])[] = [
    ['03', 'Supervisor', 'Alex Bureau', 'Alex Bureau'],
    ['25', 'Elected Auditor', 'Jordan Berkheimer', 'Jordan Berkheimer'],
    ['02', 'President / Chairperson', 'Casey Berkheimer', 'Casey Berkheimer'],
    ['01', 'Mayor / Executive', 'Morgan Bureau', 'Morgan Bureau', true],
    ['20', 'Tax Collector', 'Riley Sample, Tax Collector', 'Riley Sample'],
    ['20', 'Tax Collector', 'Taylor Example Tax Collector', 'Taylor Example'],
    ['25', 'Elected Auditor', 'Drew Sample, CPA', 'Drew Sample'],
    ['25', 'Elected Auditor', 'Jamie Fixture C.P.A.', 'Jamie Fixture'],
    ['03', 'Supervisor', 'Quinn Sample, Elected', 'Quinn Sample'],
    ['03', 'Supervisor', 'Avery Example (Elected)', 'Avery Example'],
    ['04', 'Supervisor', 'RobinSample', 'Robin Sample'],
    ['04', 'Supervisor', 'J.Brooks', 'J. Brooks'],
  ];

  for (const [code, title, rawName, expectedFull, isBorough] of keptCases) {
    const unitId = isBorough ? '010013' : '010015';
    const unitName = isBorough ? 'SAMPLE BORO' : 'SAMPLE TWP';
    const unitClass = isBorough ? 'Boroughs' : 'Second Class Townships';
    const quote = [
      'ALPHA',
      unitId,
      unitName,
      unitClass,
      code,
      title,
      rawName,
      'Republican',
      '2030',
      '2026-03-21',
    ].join(' … ');
    const ev = paRosterEvidence(quote, today);
    expect(ev, rawName).not.toBeNull();
    expect(ev?.row.holder?.full, rawName).toBe(expectedFull);
  }

  // Compound surnames with standard prefixes (McDonald, DeLuca, VanHorn) are NOT split.
  const compoundQuote = [
    'ALPHA',
    '010015',
    'SAMPLE TWP',
    'Second Class Townships',
    '03',
    'Supervisor',
    'Casey McDonald',
    'Republican',
    '2030',
    '2026-03-21',
  ].join(' … ');
  expect(paRosterEvidence(compoundQuote, today)?.row.holder?.full).toBe('Casey McDonald');

  // Bureau and Berkheimer MUST still be refused when the office IS Tax Collector, and the three
  // collection firm variants MUST always be refused (even on non-tax-collector posts).
  const rejectedCases: readonly (readonly [code: string, title: string, rawName: string])[] = [
    ['20', 'Tax Collector', 'Keystone Municipal Collections'],
    ['20', 'Tax Collector', 'Keystone Municpal Collections'],
    ['20', 'Tax Collector', 'Keystone Municipal Collection'],
    ['20', 'Tax Collector', 'Pennsylvania Municipal Service'],
    ['20', 'Tax Collector', 'Pennsylvania Municipal Services'],
    ['20', 'Tax Collector', 'Jordan Berkheimer'],
    ['20', 'Tax Collector', 'Alex Bureau'],
    ['03', 'Supervisor', 'Keystone Municipal Collections'],
    ['03', 'Supervisor', 'Keystone Municpal Collections'],
    ['03', 'Supervisor', 'Pennsylvania Municipal Service'],
    ['03', 'Supervisor', 'Berkheimer Associates'],
    ['03', 'Supervisor', 'Collections Bureau'],
    ['20', 'Tax Collector', 'Tax Collector'],
  ];

  for (const [code, title, rawName] of rejectedCases) {
    const quote = [
      'ALPHA',
      '010015',
      'SAMPLE TWP',
      'Second Class Townships',
      code,
      title,
      rawName,
      '',
      '2030',
      '2026-03-21',
    ].join(' … ');
    expect(paRosterEvidence(quote, today), `${title}: ${rawName}`).toBeNull();
  }
});
