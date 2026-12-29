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
  msCurrent,
  msHeld,
  msName,
  readMississippi,
  readMississippiPages,
} from './ms.ts';
import type { PdfItem } from './va.ts';
const today = '2026-12-20',
  checkedAt = today + 'T10:00:00.000Z';
const item = (x: number, y: number, str: string): PdfItem => ({ x, y, width: 25, str });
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
    changed('Supervisors', 'Constables'),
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
  expect(msHeld('HINDS COUNTY', 'Circuit Clerk')).toBe(false);
  expect(msHeld('WARREN COUNTY', 'Election Commissioners')).toBe(true);
  // Lee County supervisors and all Harrison County offices remain held.
  expect(msHeld('LEE COUNTY', 'Supervisors')).toBe(true);
  expect(msHeld('HARRISON COUNTY', 'Supervisors')).toBe(true);
  expect(msHeld('HARRISON COUNTY', 'Sheriff')).toBe(true);
  expect(
    msCounty(page(), 'LEE COUNTY', 89, today).some((r) => r.officeTitle === 'Supervisors'),
  ).toBe(false);
  expect(msCounty(page(), 'HARRISON COUNTY', 72, today)).toEqual([]);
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
