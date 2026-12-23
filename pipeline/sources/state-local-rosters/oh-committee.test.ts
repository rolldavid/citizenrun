import { Readable } from 'node:stream';
import { BJurisdictionSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { Fetcher, FetchRequest } from '../../lib/fetch/types.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { parseCommittee } from './oh-committee-parser.ts';
import { committeeRead, ohioCommitteeSource, readOhioCommittee } from './oh-committee.ts';

const day = '2026-12-18',
  checkedAt = day + 'T12:00:00Z';
function source() {
  const s = ohioCommitteeSource('oh-clark-central-committee');
  if (!s) throw Error('Missing test directory');
  return s;
}
const s = source();
const jurisdiction = BJurisdictionSchema.parse({
  name: 'Clark County Democratic Party',
  kind: 'party',
  state: 'OH',
  source_key: 'party:OH:39023:democratic',
  census_id: null,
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
  slug: 'fixture-office',
  jurisdictionKey: jurisdiction.source_key,
  officeTypeId: 'party-precinct-committee',
  seats: 1,
  label: null,
};
const record = {
  title: jurisdiction.name + ' County Central Committee Member, Precinct EXAMPLE A',
  placeholder: false,
  district_key: 'tiger:vtd:39023001XYZ',
};
function sample() {
  const result = committeeRead(s, day, {
    asOf: '2026-12-17',
    counts: { cards: 1, accepted: 1, unsupported: 0, vacant: 0, invalid: 0, duplicates: 0 },
    rows: [
      {
        party: 'democratic',
        precinct: 'EXAMPLE A',
        name: 'Alex Example',
        termStart: '2026-05-01',
        termEnd: '2028-04-30',
        appointed: true,
        quote: 'EXAMPLE A … Alex Example (D) *Appointed* … Expires: 4/30/2028',
      },
    ],
  });
  if (result.kind !== 'ok' || !result.rows[0]) throw Error('Missing read');
  const saved = directoryHolderOf(result.rows[0]);
  if (!saved) throw Error('No stored holder');
  return {
    units: [jurisdiction],
    offices: [office],
    today: day,
    checkedAt,
    rows: [saved],
    records: new Map([[office.slug, record]]),
  };
}

describe('county committee membership', () => {
  it('attributes a current appointment only to the matching party and precinct and never infers a service start', () => {
    const input = sample();
    const { holdings, facts, candidates } = placeDirectoryRows(input);
    expect(holdings).toHaveLength(1);
    expect(holdings[0]).toMatchObject({
      officeKey: office.slug,
      seatLabel: 'EXAMPLE A',
      since: null,
      termEnd: '2028-04-30',
    });
    expect(facts).toEqual([]);
    expect(candidates).toEqual({});
    for (const change of [
      { title: record.title + ' EAST' },
      { placeholder: true },
      { district_key: 'county_approx:' + jurisdiction.source_key },
      { district_key: 'tiger:vtd:39045001XYZ' },
    ]) {
      expect(
        placeDirectoryRows({
          ...input,
          records: new Map([[office.slug, { ...record, ...change }]]),
        }).holdings,
      ).toEqual([]);
    }
    const [saved] = input.rows;
    if (!saved) throw Error('Missing saved holder');
    for (const change of [
      { source_url: s.url + 'x' },
      { read_on: '2026-12-10' },
      { term_end: day },
      { seat: 'EXAMPLE B' },
      { unit_name: 'Clark County Republican Party' },
    ]) {
      expect(placeDirectoryRows({ ...input, rows: [{ ...saved, ...change }] }).holdings).toEqual(
        [],
      );
    }
    for (const offices of [
      [office, office],
      [{ ...office, seats: 2 }],
      [{ ...office, officeTypeId: 'party-committee' }],
    ])
      expect(placeDirectoryRows({ ...input, offices }).holdings).toEqual([]);
  });
  it('binds the two Delaware County proofs to separate existing precinct office keys', () => {
    const board = ohioCommitteeSource('oh-delaware-central-committee');
    if (!board) throw Error('Missing Delaware County directory');
    expect(board.url).toBe('https://lookup.boe.ohio.gov/vtrapp/delaware/cnm.aspx');
    const card = (member: string) => `<div class="officeWrap">
      <div class="officeHeader"><h2><span>MEMBER OF COUNTY CENTRAL COMMITTEE - EXAMPLE A</span>
      (4 Year Term) Total Seats:1</h2></div>
      <div class="officeData"><div>${member}</div><div></div><div></div>
      <div>Commences: 5/1/2026 Expires: 4/30/2030 Next Election: 3/21/2030</div></div></div>`;
    const html = `<form action="./cnm.aspx" method="post">
      <p>The Elected Official Information was last updated: 12/17/26 09:00:00 PM</p>
      <select name="cmbDistrictCat"><option value="21" selected>CENTRAL COMMITTEE MEMBERS</option></select>
      ${card('Jamie Sample (R)')}${card('Alex Example (D) *Appointed*')}</form>`;
    const result = committeeRead(board, day, parseCommittee(html, day, board.fips));
    if (result.kind !== 'ok') throw Error('Missing report');
    const units = ['Democratic', 'Republican'].map((party) => ({
      ...jurisdiction,
      name: 'Delaware County ' + party + ' Party',
      source_key: 'party:OH:39041:' + party.toLowerCase(),
    }));
    const offices = units.map((u, i) => ({
      ...office,
      jurisdictionKey: u.source_key,
      slug: 'fixture-' + String(i),
    }));
    const records = new Map(
      units.map(
        (u, i) =>
          [
            'fixture-' + String(i),
            {
              ...record,
              district_key: 'tiger:vtd:39041001XYZ',
              title: u.name + ' County Central Committee Member, Precinct EXAMPLE A',
            },
          ] as const,
      ),
    );
    const rows = result.rows.map(directoryHolderOf).filter((row) => row !== null);
    const { holdings } = placeDirectoryRows({
      rows,
      units,
      offices,
      records,
      checkedAt,
      today: day,
    });
    expect(holdings).toMatchObject([
      { officeKey: 'fixture-1', name: 'Jamie Sample', since: '2026-05-01' },
      { officeKey: 'fixture-0', name: 'Alex Example', since: null },
    ]);
  });
  it('sends only the public form to the county and never stores the response', async () => {
    const bucket = createMemoryBucket();
    const requests: FetchRequest[] = [];
    const title = '<title>Elected Officials - Clark , Ohio</title>';
    const form =
      '<form method="post" action="./cnm.aspx"><select name="cmbDistrictCat"><option value="21">CENTRAL COMMITTEE MEMBERS</option></select><input type="radio" name="output" value="rdo_screen"><input type="submit" name="btnsubmit" value="Display Officials">' +
      ['__VIEWSTATE', '__VIEWSTATEGENERATOR', '__EVENTVALIDATION']
        .map((name) => '<input type="hidden" name="' + name + '" value="example">')
        .join('') +
      '</form>';
    const fetcher: Fetcher = {
      ...fakeFetcher(bucket, {}),
      async stream(request, consume) {
        requests.push(request);
        const bytes = Buffer.from(
          request.method === 'POST' ? '<title>Elected Officials - Other</title>' : title + form,
        );
        const done = await consume(Readable.from([bytes]), {
          status: 200,
          contentType: 'text/html',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: bytes.length,
        });
        return {
          kind: 'streamed',
          bytes: bytes.length,
          finalUrl: s.url,
          status: 200,
          aborted: done === 'abort',
        };
      },
    };
    const ctx = fixtureContext({ bucket, fetcher, now: new Date(checkedAt) });
    expect((await readOhioCommittee(ctx, s)).kind).toBe('refused');
    expect(requests.map((r) => [r.method ?? 'GET', r.url])).toEqual([
      ['GET', s.url],
      ['POST', s.url],
    ]);
    expect(requests[1]?.followRedirect?.('https://example.org/')).toBe(false);
    expect(
      new URLSearchParams(new TextDecoder().decode(requests[1]?.body)).get('cmbDistrictCat'),
    ).toBe('21');
    expect((await readOhioCommittee(ctx, { ...s, url: 'https://example.org/' })).kind).toBe(
      'not_found',
    );
    expect(requests).toHaveLength(2);
  });
  it('normalizes multi-word county slugs and trailing commas in page titles', async () => {
    const vanWert = ohioCommitteeSource('oh-van-wert-central-committee');
    const washington = ohioCommitteeSource('oh-washington-central-committee');
    if (!vanWert || !washington) throw Error('Missing batch 3 county directories');
    expect(vanWert.url).toBe('https://lookup.boe.ohio.gov/vtrapp/vanwert/cnm.aspx');
    expect(washington.url).toBe('https://lookup.boe.ohio.gov/vtrapp/washington/cnm.aspx');
    const bucket = createMemoryBucket();
    const form =
      '<form method="post" action="./cnm.aspx"><select name="cmbDistrictCat"><option value="21">CENTRAL COMMITTEE MEMBERS</option></select><input type="radio" name="output" value="rdo_screen"><input type="submit" name="btnsubmit" value="Display Officials">' +
      ['__VIEWSTATE', '__VIEWSTATEGENERATOR', '__EVENTVALIDATION']
        .map((name) => '<input type="hidden" name="' + name + '" value="example">')
        .join('') +
      '</form>';
    const report =
      '<title>Elected Officials - Washington , Ohio,</title>' +
      form.replace('value="21">', 'value="21" selected>') +
      '<p>The Elected Official Information was last updated: 12/17/26 09:00:00 PM</p>' +
      '<div class="officeWrap"><div class="officeHeader"><h2><span>MEMBER OF COUNTY CENTRAL COMMITTEE - DEMOCRAT - EXAMPLE 1A</span> (4 Year Term) Total Seats:1</h2></div>' +
      '<div class="officeData"><div>Alex Example (D)</div><div>Private St</div><div>a@example.test</div><div>Commences: 5/1/2026 Expires: 4/30/2030 Next Election: 3/21/2030</div></div></div>';
    const fetcher: Fetcher = {
      ...fakeFetcher(bucket, {}),
      async stream(request, consume) {
        const bytes = Buffer.from(
          request.method === 'POST'
            ? report
            : '<title>Elected Officials - Washington , Ohio,</title>' + form,
        );
        const done = await consume(Readable.from([bytes]), {
          status: 200,
          contentType: 'text/html',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: bytes.length,
        });
        return {
          kind: 'streamed',
          bytes: bytes.length,
          finalUrl: washington.url,
          status: 200,
          aborted: done === 'abort',
        };
      },
    };
    const ctx = fixtureContext({ bucket, fetcher, now: new Date(checkedAt) });
    const res = await readOhioCommittee(ctx, washington);
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.counts.droppedContact).toBe(0);
    expect(res.rows).toMatchObject([
      {
        seat: 'Example 1A',
        officeTitle: 'County Central Committee Member, Precinct Example 1A',
        party: 'Democratic',
      },
    ]);
  });
});
