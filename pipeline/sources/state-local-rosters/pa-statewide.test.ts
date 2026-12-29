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
  paSheet,
  paEvidence,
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
  // Over-capacity, duplicate codes, duplicate names, wrong classes, expired/odd terms, and stale dates stay rejected.
  for (const rows of [
    [...board, extra],
    [...board, ...board],
    board.map((r) => r.map((v) => (v === 'Kelly Test' ? 'Taylor Example' : v))),
    [tax, tax],
    [tax.map((v) => (v === 'Tax Collector' ? 'Appointed Tax Collector' : v))],
    [mayor.map((v) => (v === 'Boroughs' ? 'Cities' : v))],
    [tax.map((v) => (v === 2030 ? 2026 : v))],
    [tax.map((v) => (v === 2030 ? 2027 : v))],
    [tax.map((v) => (v === date + 0.5 ? Date.parse('2025-11-04') / 86400000 + 25569 : v))],
    [tax.map((v) => (v === date + 0.5 ? 46800 : v))],
  ]) {
    expect(paSheet(report(rows), today)).toBeNull();
  }
  // Partial boards, boards with a vacant/odd/firm sibling row, and boards with repeated term ends keep all valid rows.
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
  expect(
    paSheet(report(board.map((r) => r.map((v) => (v === 2032 ? 2027 : v)))), today)?.map(
      (r) => r.holder?.full,
    ),
  ).toEqual(['Robin Fixture', 'Taylor Example']);
  expect(paSheet(report([tax]), '2028-01-02')).toBeNull();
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

it('uses the full staggered board as context and only places independently refreshed people', () => {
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
  if (!old) throw Error('missing context');
  expect(old.as_of).toBe('2022-02-02');
  expect(paEvidence(old.quote, today)).toBeNull();
  const placement = placeDirectoryRows({ ...model(), rows });
  expect(placement.holdings.map((h) => h.name)).toEqual(['Kelly Test']);
  expect(placement.listed).toHaveLength(0);
  expect(placement.holdings[0]?.termEnd).toBeNull();
  expect(placement.holdings[0]?.since).toBeNull();
  const mixed = rows.map((row, i) => (i === 0 ? { ...row, read_on: '2026-12-19' } : row));
  expect(placeDirectoryRows({ ...model(), rows: mixed }).holdings).toHaveLength(0);
  expect(
    placeDirectoryRows({ ...model(), rows: rows.slice(1) }).holdings.map((h) => h.name),
  ).toEqual(['Kelly Test']);
  expect(paSheet(report([asOf(first, '2021-11-02'), second, third]), today)).toHaveLength(2);
  expect(paSheet(report([first, second, asOf(third, '2025-11-04')]), today)).toHaveLength(2);
  expect(
    paSheet(
      report([asOf(first, '2022-02-02'), asOf(second, '2024-07-01'), asOf(third, '2025-11-04')]),
      today,
    ),
  ).toBeNull();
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
  expect(rows.filter((row) => paEvidence(row.quote, councilDay))).toHaveLength(6);
  // Group-level disqualifiers drop the whole council: duplicate person, ward title, over-capacity, duplicate code.
  for (const [i, j, value] of [
    [2, 6, 'Ari Fixture'],
    [3, 5, 'Council Member Ward 2'],
  ] as const) {
    const changed = council.map((row, index) =>
      row.map((item, k) => (index === i && j === k ? value : item)),
    );
    expect(councilRows(changed)).toHaveLength(0);
  }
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
  // Row-level defects (edit on/before election day, invalid 6-year term, or Vacant) drop only the affected row.
  for (const [i, j, value] of [
    [0, 9, Date.parse('2023-11-07') / 86400000 + 25569],
    [5, 9, Date.parse('2025-11-04') / 86400000 + 25569],
    [3, 8, 2032],
    [2, 6, 'Vacant'],
  ] as const) {
    const changed = council.map((row, index) =>
      row.map((item, k) => (index === i && j === k ? value : item)),
    );
    expect(councilRows(changed)).toHaveLength(6);
  }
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
  expect(holdings).toHaveLength(6);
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
  expect(placeDirectoryRows({ ...m, today: '2026-12-29' }).holdings).toHaveLength(6);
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
