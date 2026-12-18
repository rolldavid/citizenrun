import { Readable } from 'node:stream';
import { BJurisdictionSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { Fetcher, FetchRequest } from '../../lib/fetch/types.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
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
});
