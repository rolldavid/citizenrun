import { expect, it } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import { loadSources, sourceHostRules } from '../../lib/data-files.ts';
import { effectiveMode } from '../../lib/fetch/modes.ts';
import type { RunContext } from '../../lib/runner.ts';
import { bodyOfficeOf } from '../../stages/local/bodies.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import {
  MS_AS_OF,
  MS_DIRECTORY,
  msCounty,
  msCountyPages,
  msCurrent,
  msHeld,
  msJusticeCourtExceedsPopulationCap,
  msJusticeCourtMaxByPopulation,
  msName,
  readMississippi,
  readMississippiPages,
} from './ms.ts';
import type { PdfItem } from './va.ts';
const today = '2026-12-20',
  checkedAt = today + 'T10:00:00.000Z';
const item = (x: number, y: number, str: string, width = 25): PdfItem => ({ x, y, width, str });
const names = ['Avery Example', 'Jordan Sample', 'Casey Test', 'Finley Example', 'Riley Fixture'];
function page() {
  return [
    item(160, 611, 'ALCORN COUNTY'),
    item(36, 550, 'Sheriff'),
    item(80, 550, '.........'),
    item(135, 550, 'Taylor Example'),
    item(239, 550, 'private@example.org'),
    item(36, 490, 'Supervisors'),
    ...names.flatMap((name, i) => [
      item(48, 480 - i * 15, 'District ' + String(i + 1)),
      item(135, 480 - i * 15, name),
    ]),
    item(36, 380, 'Tax Assessor'),
    item(135, 380, 'Drew Sample'),
    item(36, 360, 'Tax Collector'),
    item(135, 360, 'Drew Sample'),
  ];
}
const parse = (p: PdfItem[]) => msCounty(p, 'ALCORN COUNTY', 50, today);
it('keeps only office evidence, requires complete numbered groups and ignores a combined assessor/collector', () => {
  const rows = parse(page());
  expect(rows).toHaveLength(6);
  expect(rows[0]).toMatchObject({
    officeTitle: 'Sheriff',
    termStart: null,
    termEnd: null,
    sourceUrl: MS_DIRECTORY.url + '#page=50',
    quote: 'ALCORN COUNTY … Sheriff … Taylor Example',
    asOf: MS_AS_OF,
  });
  expect(rows.map((r) => r.seat)).toEqual([
    null,
    'District 1',
    'District 2',
    'District 3',
    'District 4',
    'District 5',
  ]);
  expect(JSON.stringify(rows)).not.toMatch(/private|example.org|Drew/);
  const changed = (from: string, to: string) =>
    page().map((i) => (i.str === from ? { ...i, str: to } : i));
  for (const p of [
    changed('District 1', 'District 5'),
    changed('District 1', 'Post 1'),
    changed('District 1', 'District 10'),
    changed('Supervisors', 'Board Attorney'),
    changed('Avery Example', 'Jordan Sample'),
    changed('Casey Test', 'Vacant Seat'),
    changed('Finley Example', 'Interim Officer'),
    page().filter((i) => i.y !== 480),
    [...page(), item(135, 480, 'Additional Person')],
  ]) {
    expect(parse(p).map((r) => r.officeTitle)).toEqual(['Sheriff']);
  }
  expect(
    parse(changed('Supervisors', 'Election Commissioners')).filter((r) => r.seat),
  ).toHaveLength(5);
  expect(parse(changed('Supervisors', 'Constables')).filter((r) => r.seat)).toHaveLength(5);
  expect(parse(changed('Supervisors', 'Justice Court Judges')).filter((r) => r.seat)).toHaveLength(
    5,
  );
  // Separate Tax Assessor and Tax Collector emit both officers.
  const splitTax = page().map((i) =>
    i.y === 360 && i.x === 135 ? { ...i, str: 'Morgan Test' } : i,
  );
  expect(
    parse(splitTax)
      .filter((r) => r.officeTitle === 'Tax Assessor' || r.officeTitle === 'Tax Collector')
      .map((r) => [r.officeTitle, r.holder?.full]),
  ).toEqual([
    ['Tax Assessor', 'Drew Sample'],
    ['Tax Collector', 'Morgan Test'],
  ]);
  for (const text of [
    'Appointed Member',
    'Prior Person, Other Person',
    'Office Vacant',
    'Alex Fixture 21',
    'Alex Fixture @example.org',
  ])
    expect(msName(text)).toBeNull();
  expect(msName('Alex Fixture, JR.')).toMatchObject({ full: 'Alex Fixture, JR.', suffix: 'jr' });
  expect(msHeld('JACKSON COUNTY', 'Chancery Clerk')).toBe(true);
  expect(msHeld('HINDS COUNTY', 'Supervisors')).toBe(true);
  expect(msHeld('LEE COUNTY', 'Supervisors')).toBe(true);
  expect(msHeld('RANKIN COUNTY', 'Supervisors')).toBe(false);
  expect(msHeld('HARRISON COUNTY', 'Supervisors')).toBe(false);
  expect(msHeld('HINDS COUNTY', 'Circuit Clerk')).toBe(false);
  expect(msHeld('WARREN COUNTY', 'Election Commissioners')).toBe(false);
  expect(msHeld('WARREN COUNTY', 'Election Commissioners', 'District 1')).toBe(true);
  expect(msHeld('WARREN COUNTY', 'Election Commissioners', 'District 2')).toBe(false);
  expect(msHeld('NOXUBEE COUNTY', 'Constables', 'Southern District')).toBe(true);
  expect(msHeld('NOXUBEE COUNTY', 'Constables', 'Northern District')).toBe(false);
});
it('joins Harrison County across pages 72 and 73, parses judicial-district single holders, holds Warren District 1 and enforces the justice court population cap', () => {
  const harrison72 = [
    item(149, 612, 'HARRISON COUNTY'),
    item(138, 579, 'Area: 975.9 square miles • Population: 211,044'),
    item(36, 548, 'Chancery Clerk'),
    item(48, 541, 'First Judicial'),
    item(135, 541, 'Skyler Example'),
    item(48, 527, 'Second Judicial'),
    item(135, 527, 'Skyler Example'),
    item(36, 391, 'Constables'),
    item(48, 384, 'District 1'),
    item(135, 384, 'Avery Example'),
    item(48, 377, 'District 2'),
    item(135, 377, 'Jordan Sample'),
    item(48, 370, 'District 3'),
    item(135, 370, 'Casey Test'),
    item(48, 363, 'District 4'),
    item(135, 363, 'Finley Example'),
    item(48, 356, 'District 5'),
    item(135, 356, 'Riley Fixture'),
    item(36, 180, 'Justice Court Judges'),
    item(48, 173, 'Post 1'),
    item(135, 173, 'Robin Example'),
    item(48, 166, 'Post 2'),
    item(135, 166, 'Quinn Sample'),
    item(48, 159, 'Post 3'),
    item(135, 159, 'Jamie Test'),
    item(48, 152, 'Post 4'),
    item(135, 152, 'Dakota Fixture'),
    item(48, 145, 'Post 5'),
    item(135, 145, 'Reese Example'),
  ];
  const harrison73 = [
    item(149, 612, 'HARRISON COUNTY'),
    item(188, 593, '(CONTINUED)'),
    item(36, 579, 'Supervisors'),
    item(48, 572, 'District 1'),
    item(135, 572, 'Morgan Alpha'),
    item(48, 558, 'District 2'),
    item(135, 558, 'Taylor Beta'),
    item(48, 544, 'District 3'),
    item(135, 544, 'Cameron Gamma'),
    item(48, 529, 'District 4'),
    item(135, 529, 'Hayden Delta'),
    item(48, 515, 'District 5'),
    item(135, 515, 'Parker Epsilon'),
    item(36, 501, 'Tax Assessor'),
    item(48, 494, 'First Judicial'),
    item(135, 494, 'Blair Sample'),
    item(48, 480, 'Second Judicial'),
    item(135, 480, 'Blair Sample'),
    item(36, 466, 'Tax Collector'),
    item(48, 458, 'First Judicial'),
    item(135, 458, 'Rowan Example'),
    item(48, 444, 'Second Judicial'),
    item(135, 444, 'Rowan Example'),
  ];
  const harrisonRows = msCountyPages(
    [
      { page: harrison72, number: 72 },
      { page: harrison73, number: 73 },
    ],
    'HARRISON COUNTY',
    today,
  );
  expect(harrisonRows.filter((r) => r.officeTitle === 'Supervisors')).toHaveLength(5);
  expect(
    harrisonRows
      .filter((r) => r.officeTitle === 'Supervisors')
      .every((r) => r.sourceUrl === MS_DIRECTORY.url + '#page=73'),
  ).toBe(true);
  expect(harrisonRows.filter((r) => r.officeTitle === 'Constables')).toHaveLength(5);
  expect(harrisonRows.filter((r) => r.officeTitle === 'Justice Court Judges')).toHaveLength(5);
  expect(harrisonRows.filter((r) => r.officeTitle === 'Chancery Clerk')).toHaveLength(1);
  expect(harrisonRows.filter((r) => r.officeTitle === 'Tax Assessor')).toHaveLength(1);
  expect(harrisonRows.filter((r) => r.officeTitle === 'Tax Collector')).toHaveLength(1);

  // Warren Election Commissioners release Districts 2..5 while holding District 1.
  const warrenPage = [
    item(160, 611, 'WARREN COUNTY'),
    item(36, 490, 'Election Commissioners'),
    ...names.flatMap((name, i) => [
      item(48, 480 - i * 15, 'District ' + String(i + 1)),
      item(135, 480 - i * 15, name),
    ]),
  ];
  const warrenRows = msCounty(warrenPage, 'WARREN COUNTY', 120, today);
  expect(warrenRows.map((r) => r.seat)).toEqual([
    'District 2',
    'District 3',
    'District 4',
    'District 5',
  ]);

  // Statutory population cap check (Miss. Code Ann. § 9-11-2): 3 judges in a <= 35,000 county is held.
  expect(msJusticeCourtMaxByPopulation(29_370)).toBe(2);
  expect(msJusticeCourtMaxByPopulation(35_000)).toBe(2);
  expect(msJusticeCourtMaxByPopulation(70_000)).toBe(3);
  expect(msJusticeCourtMaxByPopulation(150_000)).toBe(4);
  expect(msJusticeCourtMaxByPopulation(158_979)).toBe(5);
  expect(msJusticeCourtExceedsPopulationCap(3, 29_370)).toBe(true);
  expect(msJusticeCourtExceedsPopulationCap(4, 158_979)).toBe(false);
  const overCapPage = [
    item(155, 612, 'BOLIVAR COUNTY'),
    item(140, 579, 'Area: 905.7 square miles • Population: 29,370'),
    item(36, 300, 'Justice Court Judges'),
    item(48, 290, 'District 1'),
    item(135, 290, 'Avery Example'),
    item(48, 275, 'District 2'),
    item(135, 275, 'Jordan Sample'),
    item(48, 260, 'District 3'),
    item(135, 260, 'Casey Test'),
  ];
  expect(msCounty(overCapPage, 'BOLIVAR COUNTY', 54, today)).toEqual([]);
});
it('rejects incomplete or duplicate county headings and changes to the dated register', () => {
  const pages = Array.from({ length: 136 }, (_, i) => [
    item(
      150,
      610,
      'SAMPLE ' + String.fromCharCode(65 + Math.floor(i / 26), 65 + (i % 26)) + ' COUNTY',
    ),
  ]);
  pages[3] = [item(40, 68, 'Last updated April 29, 2026')];
  pages[48] = [item(160, 610, 'ADAMS COUNTY')];
  pages[49] = page();
  pages[71] = pages[72] = [item(160, 610, 'HARRISON COUNTY')];
  pages[130] = [item(160, 610, 'YAZOO COUNTY')];
  expect(readMississippiPages(pages, today)).toMatchObject({ kind: 'ok', counts: { holders: 6 } });
  expect(readMississippiPages(pages, '2026-12-31')).toMatchObject({
    kind: 'ok',
    counts: { holders: 6 },
  });
  expect(readMississippiPages(pages, '2027-01-02')).toMatchObject({
    kind: 'ok',
    counts: { holders: 6 },
  });
  expect(readMississippiPages(pages.slice(1), today).kind).toBe('format');
  expect(readMississippiPages(pages, '2028-01-03').kind).toBe('format');
  for (const i of [3, 48, 72, 101, 130]) {
    const changed = pages.slice();
    changed[i] = [item(160, 610, 'ALCORN COUNTY')];
    expect(readMississippiPages(changed, today).kind).toBe('format');
  }
});
function model() {
  const unit = jurisdiction('census:990001', {
    kind: 'county',
    name: 'Alcorn County',
    state: 'MS',
    census_active: true,
    population: 34_740,
  });
  const rows = parse(page())
    .map(directoryHolderOf)
    .filter((r) => r !== null);
  const offices = rows.map((r, i) =>
    office('ms-test-' + String(i), {
      jurisdiction_key: unit.source_key,
      title: unit.name + (r.seat ? ' Board of Supervisors, ' + r.seat : ' Sheriff'),
      office_type_id: r.seat ? 'county-commission' : 'sheriff',
      district_key: r.seat
        ? 'parent_fallback:' + unit.source_key + ':district-' + String(i)
        : 'tiger:county:28003',
      seats: 1,
    }),
  );
  const refs = offices.map((o, i) =>
    officeRef(o.slug, {
      jurisdiction_key: o.jurisdiction_key,
      jurisdiction_kind: 'county',
      template_key: i ? 'board-of-supervisors' : 'sheriff',
      office_type_id: o.office_type_id,
      district_key: o.district_key,
      county_geoid: '28003',
      seats: 1,
    }),
  );
  return {
    rows,
    refs,
    offices: offices.map(bodyOfficeOf),
    units: [unit],
    records: new Map(offices.map((o) => [o.slug, o])),
    today,
    checkedAt,
  };
}
it('checks FIPS, county, template, single seat and district identity together even on cached reads', () => {
  const m = model();
  const holdings = placeDirectoryRows(m).holdings;
  expect(holdings.map((h) => h.officeKey)).toEqual(m.offices.map((o) => o.slug));
  expect(holdings.every((h) => h.termEnd === null && h.since === null)).toBe(true);
  for (const diff of [
    { county_geoid: '28001' },
    { template_key: 'sheriff' },
    { seats: 2 },
    { office_type_id: 'county-clerk' },
    { district_key: 'parent_fallback:census:990001:district-2' },
  ]) {
    const refs = m.refs.map((r, i) => (i === 1 ? { ...r, ...diff } : r));
    expect(placeDirectoryRows({ ...m, refs }).holdings).toHaveLength(1);
  }
  for (const diff of [
    { source_url: MS_DIRECTORY.url + '#page=49' },
    { as_of: '2026-04-30' },
    { term_end: '2028' },
    { quote: 'Other county' },
    { seat: 'District 2' },
    { first: 'Other' },
  ]) {
    const rows = m.rows.map((r, i) => (i === 1 ? { ...r, ...diff } : r));
    expect(placeDirectoryRows({ ...m, rows }).holdings).toHaveLength(1);
  }
  expect(
    placeDirectoryRows({
      ...m,
      rows: m.rows.map((r, i) => (i === 1 ? { ...r, read_on: '2026-12-11' } : r)),
    }).holdings,
  ).toHaveLength(6);
  expect(placeDirectoryRows({ ...m, refs: [] }).holdings).toEqual([]);
  expect(placeDirectoryRows({ ...m, rows: [...m.rows, ...m.rows] }).holdings).toEqual([]);
  expect(placeDirectoryRows({ ...m, today: '2027-01-01' }).holdings).toHaveLength(6);
  const jan2Rows = msCounty(page(), 'ALCORN COUNTY', 50, '2027-01-02')
    .map(directoryHolderOf)
    .filter((r) => r !== null);
  expect(
    placeDirectoryRows({
      ...m,
      rows: jan2Rows,
      today: '2027-01-02',
      checkedAt: '2027-01-02T10:00:00.000Z',
    }).holdings,
  ).toHaveLength(6);
  const jan2028Rows = msCounty(page(), 'ALCORN COUNTY', 50, '2028-01-02')
    .map(directoryHolderOf)
    .filter((r) => r !== null);
  expect(
    placeDirectoryRows({
      ...m,
      rows: jan2028Rows,
      today: '2028-01-02',
      checkedAt: '2028-01-02T10:00:00.000Z',
    }).holdings,
  ).toHaveLength(6);
  expect(
    placeDirectoryRows({
      ...m,
      rows: jan2028Rows,
      today: '2028-01-03',
      checkedAt: '2028-01-03T10:00:00.000Z',
    }).holdings,
  ).toEqual([]);
  // A failed fetch retains prior rows with their original checked_at until term turnover.
  expect(
    placeDirectoryRows({
      ...m,
      outcomes: { [MS_DIRECTORY.key]: 'failed' },
      retainedChecks: { [MS_DIRECTORY.key]: checkedAt },
    }).holdings,
  ).toHaveLength(6);
  const retained = placeDirectoryRows({
    ...m,
    today: '2026-12-28',
    checkedAt: '2026-12-28T10:00:00.000Z',
    outcomes: { [MS_DIRECTORY.key]: 'failed' },
    retainedChecks: { [MS_DIRECTORY.key]: checkedAt },
  }).holdings;
  expect(retained).toHaveLength(6);
  expect(retained.every((h) => h.carried === true && h.proof.checked_at === checkedAt)).toBe(true);
});
it('isolates the terms review to the exact PDF and removes temporary bytes when an edition changes', async () => {
  const { modeRules } = sourceHostRules(await loadSources());
  if (!modeRules) throw Error('No mode rules');
  expect(effectiveMode(MS_DIRECTORY.url, modeRules, {}).mode).toBe('http');
  expect(effectiveMode('https://www.sos.ms.gov/another-page', modeRules, {}).mode).toBe('http');
  expect(msCurrent('2026-04-28')).toBe(false);
  expect(msCurrent('2026-12-31')).toBe(true);
  expect(msCurrent('2027-01-02')).toBe(true);
  expect(msCurrent('2028-01-02')).toBe(true);
  expect(msCurrent('2028-01-03')).toBe(false);
  expect((await readMississippi({ today: '2028-01-03' } as RunContext)).kind).toBe('not_found');
  let removed: string[] = [];
  const ctx = {
    today,
    runId: 'sample',
    bucket: {
      getBytes: () => Promise.resolve(new Uint8Array([1])),
      delete: (keys: string[]) => {
        removed = keys;
        return Promise.resolve();
      },
    },
    fetcher: {
      download: (_: unknown, cacheKey: string) =>
        Promise.resolve({ kind: 'ok', status: 200, finalUrl: MS_DIRECTORY.url, cacheKey }),
    },
  } as unknown as RunContext;
  expect((await readMississippi(ctx)).kind).toBe('format');
  expect(removed).toEqual(['datasets/ms-sos-county-officials/2026/directory.pdf.part-sample']);
});
