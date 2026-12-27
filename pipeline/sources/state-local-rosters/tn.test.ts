import { describe, expect, it } from 'vitest';
import { BJurisdictionSchema } from '@citizenrun/shared';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  readTennesseeComptroller,
  readTennesseeSheriffs,
  TN_COMPTROLLER,
  TN_SHERIFFS,
  inTennesseeScope,
  parseTennesseeComptroller,
  parseTennesseeSheriffs,
  tennesseeOfficeTitle,
} from './tn.ts';

const day = '2026-12-17';
const counties = Array.from(
  { length: 95 },
  (_, i) => 'Sample' + String.fromCharCode(65 + Math.floor(i / 26), 65 + (i % 26)),
);
function taxData() {
  return {
    success: true,
    data: counties.map((County) => ({
      County,
      TaxYear: '2026',
      AssessorName: 'Alex Sample',
      TrusteeName: 'Lee Fixture',
      TrusteePhone: 'contact field',
    })),
  };
}
function directory(names: string[]) {
  return (
    '<h1>Sheriff Directory</h1><div class="elementor-loop-container">' +
    names
      .map(
        (c) =>
          '<div class="type-sheriff-directory-me"><h3>Pat Sample</h3><h6>' +
          c +
          '</h6><h6>contact field</h6></div>',
      )
      .join('') +
    '</div>'
  );
}

describe('Tennessee county officer directories', () => {
  it('keeps the published county and name as evidence and separates the offices', () => {
    const input = taxData();
    input.data.splice(0, 1, {
      County: 'Mcnairy',
      TaxYear: '2026',
      AssessorName: 'J. Lee Fixture',
      TrusteeName: 'Not Available',
      TrusteePhone: 'contact field',
    });
    input.data.splice(1, 1, {
      County: 'SampleAB',
      TaxYear: '2026',
      AssessorName: 'FAYETTE COUNTY ASSESSOR',
      TrusteeName: 'Pat Sample 123',
      TrusteePhone: 'contact field',
    });
    const read = parseTennesseeComptroller(input, day);
    if (read.kind !== 'ok') throw Error('fixture not parsed');
    expect(read.counts).toEqual({
      documents: 2,
      rows: 187,
      holders: 187,
      unread: 3,
      droppedContact: 0,
    });
    expect(read.rows[0]).toMatchObject({
      unit: { name: 'McNairy County', kind: 'county', state: 'TN' },
      officeTitle: 'Assessor',
      quote: 'Mcnairy J. Lee Fixture',
      sourceUrl: TN_COMPTROLLER.url,
      termStart: null,
      termEnd: null,
      selection: null,
    });
    expect(read.rows[2]?.officeTitle).toBe('Trustee');
    expect(JSON.stringify(read.rows)).not.toContain('contact field');
  });
  it('accepts prior tax year through March 31 and rejects stale years, partial tables, duplicates and failures', () => {
    const input = taxData();
    const janFirst = parseTennesseeComptroller(input, '2027-01-01');
    expect(janFirst.kind).toBe('ok');
    if (janFirst.kind === 'ok') expect(janFirst.counts.holders).toBe(190);
    expect(parseTennesseeComptroller(input, '2027-03-31').kind).toBe('ok');
    expect(parseTennesseeComptroller(input, '2027-04-01').kind).toBe('format');
    expect(
      parseTennesseeComptroller(
        { ...input, data: input.data.map((r) => ({ ...r, TaxYear: '2025' })) },
        '2027-01-01',
      ).kind,
    ).toBe('format');
    expect(parseTennesseeComptroller({ ...input, success: false }, day).kind).toBe('format');
    input.data.pop();
    expect(parseTennesseeComptroller(input, day).kind).toBe('format');
    const first = input.data[0];
    if (!first) throw Error('missing fixture row');
    input.data.push(first);
    expect(parseTennesseeComptroller(input, day).kind).toBe('format');
  });
  it('uses only the two headings of each sheriff card', () => {
    const names = countyLabels();
    names[0] = 'Fentress';
    names[1] = 'Davidson County';
    names[2] = 'Cannon County';
    names[3] = 'Moore County';
    names[4] = 'Trousdale County';
    const read = parseTennesseeSheriffs(directory(names), day);
    if (read.kind !== 'ok') throw Error('fixture not parsed');
    // Only Davidson County remains held on the sheriff list; Cannon, Moore, and Trousdale pass.
    expect(read.counts).toMatchObject({ documents: 1, holders: 94, unread: 1 });
    expect(read.rows[0]).toMatchObject({
      officeTitle: 'Sheriff',
      unit: { name: 'Fentress County' },
      quote: 'Pat Sample Fentress',
      sourceUrl: TN_SHERIFFS.url,
    });
    expect(JSON.stringify(read.rows)).not.toContain('contact field');
  });
  it('rejects duplicate or missing counties and ambiguous headings', () => {
    const html = directory(countyLabels());
    for (const changed of [
      html.replace('SampleAA', 'SampleAB'),
      html.replace('SampleAA County', ''),
      html.replace('<h3>', '<h3>Lee Fixture</h3><h3>'),
      directory(countyLabels().slice(1)),
    ])
      expect(parseTennesseeSheriffs(changed, day).kind).toBe('format');
  });
  it('accepts only the reviewed title and source for a current single county', () => {
    const row = {
      directory: TN_COMPTROLLER.key,
      unit_kind: 'county',
      unit_name: 'Fixture County',
      office_title: 'Trustee',
      source_url: TN_COMPTROLLER.url,
      read_on: day,
    };
    expect(inTennesseeScope(row, day)).toBe(true);
    expect(inTennesseeScope(row, '2026-12-16')).toBe(false);
    expect(inTennesseeScope(row, '2026-12-25')).toBe(false);
    expect(inTennesseeScope({ ...row, read_on: '2026-12-31' }, '2027-01-01')).toBe(true);
    expect(inTennesseeScope({ ...row, read_on: '2026-12-31' }, '2027-01-07')).toBe(true);
    expect(inTennesseeScope({ ...row, read_on: '2026-12-31' }, '2027-01-08')).toBe(false);
    expect(inTennesseeScope({ ...row, read_on: '2026-12-31' }, '2027-04-01')).toBe(false);
    for (const bad of [
      { unit_kind: 'city' },
      { unit_name: 'Crockett County' },
      { office_title: 'Sheriff' },
      { source_url: TN_SHERIFFS.url },
      { directory: TN_SHERIFFS.key },
    ]) {
      expect(inTennesseeScope({ ...row, ...bad }, day)).toBe(false);
    }
    expect(tennesseeOfficeTitle('Fixture County', 'Assessor')).toBe(
      'Fixture County Assessor of Property',
    );
    expect(tennesseeOfficeTitle('Fixture County', 'Trustee')).toBe('Fixture County Trustee');
    expect(tennesseeOfficeTitle('Fixture County', 'Deputy Sheriff')).toBeNull();
    // Released offices from the held list now resolve cleanly.
    expect(tennesseeOfficeTitle('Hancock County', 'Trustee')).toBe('Hancock County Trustee');
    expect(tennesseeOfficeTitle('Polk County', 'Trustee')).toBe('Polk County Trustee');
    expect(tennesseeOfficeTitle('Cannon County', 'Sheriff')).toBe('Cannon County Sheriff');
    expect(tennesseeOfficeTitle('Loudon County', 'Assessor')).toBe(
      'Loudon County Assessor of Property',
    );
    expect(tennesseeOfficeTitle('Loudon County', 'Trustee')).toBe('Loudon County Trustee');
    expect(tennesseeOfficeTitle('Loudon County', 'Sheriff')).toBe('Loudon County Sheriff');
    expect(tennesseeOfficeTitle('Sevier County', 'Sheriff')).toBe('Sevier County Sheriff');
    // Moore and Trousdale map to their consolidated metro office titles (both from county and metro names).
    expect(tennesseeOfficeTitle('Moore County', 'Sheriff')).toBe(
      'Lynchburg, Moore County metropolitan government Sheriff',
    );
    expect(
      tennesseeOfficeTitle('Lynchburg, Moore County metropolitan government', 'Assessor'),
    ).toBe('Lynchburg, Moore County metropolitan government Assessor of Property');
    expect(tennesseeOfficeTitle('Trousdale County', 'Trustee')).toBe(
      'Hartsville/Trousdale County Trustee',
    );
    expect(tennesseeOfficeTitle('Hartsville/Trousdale County', 'Sheriff')).toBe(
      'Hartsville/Trousdale County Sheriff',
    );
    expect(
      inTennesseeScope(
        {
          ...row,
          unit_kind: 'city',
          unit_name: 'Hartsville/Trousdale County',
        },
        day,
      ),
    ).toBe(true);
    // Confirmed conflicts and Davidson County stay held.
    expect(tennesseeOfficeTitle('Macon County', 'Assessor')).toBeNull();
    expect(tennesseeOfficeTitle('Crockett County', 'Trustee')).toBeNull();
    expect(tennesseeOfficeTitle('Davidson County', 'Sheriff')).toBeNull();
  });
});
function countyLabels() {
  return counties.map((c) => c + ' County');
}

describe('Tennessee directory reads', () => {
  const now = new Date('2026-12-17T15:00:00Z');
  const base =
    TN_COMPTROLLER.url.replace(/\.html$/u, '') + '/_jcr_content/content/tn_complex_datatable_';
  const table = base + '1882480954.apidriven.json';
  function page(link: string) {
    const paths = [link, base + '1698624162.apidriven.json'];
    return (
      '<h1>Assessors And Trustees</h1>' +
      paths
        .map(
          (url) =>
            "<div data-config='" + JSON.stringify({ ajax: new URL(url).pathname }) + "'></div>",
        )
        .join('')
    );
  }
  it('reads both office columns from the shared public data and cites the visible page', async () => {
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [TN_COMPTROLLER.url]: { body: page(table), contentType: 'text/html' },
      [table]: { body: JSON.stringify(taxData()), contentType: 'application/json' },
    });
    const result = await readTennesseeComptroller(fixtureContext({ bucket, fetcher, now }));
    expect(fetcher.requests.map((req) => req.url)).toEqual([TN_COMPTROLLER.url, table]);
    expect(result).toMatchObject({ kind: 'ok', counts: { holders: 190, documents: 2 } });
  });
  it('stops when a data link changes or a directory refuses the request', async () => {
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [TN_COMPTROLLER.url]: { body: page(base + 'new.json'), contentType: 'text/html' },
      [TN_SHERIFFS.url]: { kind: 'challenge', status: 403 },
    });
    const ctx = fixtureContext({ bucket, fetcher, now });
    expect((await readTennesseeComptroller(ctx)).kind).toBe('format');
    expect((await readTennesseeSheriffs(ctx)).kind).toBe('refused');
    expect(fetcher.requests.map((req) => req.url)).toEqual([TN_COMPTROLLER.url, TN_SHERIFFS.url]);
  });
});

it('matches a Tennessee trustee only to the exact office and keeps confirmed conflicts held', () => {
  expect(tennesseeOfficeTitle('Crockett County', 'Trustee')).toBeNull();
  expect(tennesseeOfficeTitle('Macon County', 'Assessor')).toBeNull();
  const read = parseTennesseeComptroller(taxData(), day);
  if (read.kind !== 'ok') throw new Error('No directory rows');
  const trustee = read.rows.find((r) => r.officeTitle === 'Trustee');
  if (!trustee) throw new Error('No trustee');
  const row = directoryHolderOf(trustee);
  if (!row) throw new Error('Invalid row');
  const unit = BJurisdictionSchema.parse({
    state: 'TN',
    source_key: 'census:990001',
    name: row.unit_name,
    kind: 'county',
    census_id: '990001',
    parent_key: null,
    population: null,
    website: null,
    timezone: null,
    budget_cents: null,
    budget_year: null,
    census_active: true,
    label_lng: null,
    label_lat: null,
    field_meta: {},
  });
  const office = {
    slug: 'fixture-trustee',
    jurisdictionKey: unit.source_key,
    officeTypeId: 'county-treasurer',
    seats: 1,
    label: null,
  };
  const board = { ...office, slug: 'fixture-board', officeTypeId: 'county-commission' };
  const input = {
    rows: [row],
    units: [unit],
    offices: [office, board],
    today: day,
    checkedAt: day + 'T00:00:00.000Z',
    records: new Map([
      [office.slug, { title: row.unit_name + ' Trustee', placeholder: false }],
      [board.slug, { title: row.unit_name + ' Commission', placeholder: false }],
    ]),
  };
  expect(placeDirectoryRows(input).holdings.map((h) => h.officeKey)).toEqual([office.slug]);
  expect(placeDirectoryRows({ ...input, offices: [board] }).holdings).toHaveLength(0);
  expect(placeDirectoryRows({ ...input, today: '2027-01-01' }).holdings).toHaveLength(0);
});
