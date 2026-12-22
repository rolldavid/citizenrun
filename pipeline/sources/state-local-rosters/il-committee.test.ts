import { BJurisdictionSchema } from '@citizenrun/shared';
import { describe, it, expect } from 'vitest';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import {
  clerkMapsAgree,
  parseSangamonReport,
  readSangamon,
  SANGAMON_COMMITTEE,
} from './il-committee.ts';
import type { PdfItem } from './va.ts';

const day = '2026-12-20';
const seats = Object.entries({
  Auburn: 5,
  Ball: 5,
  'Buffalo Hart': 1,
  Cartwright: 1,
  Chatham: 5,
  Clearlake: 7,
  Cooper: 1,
  'Cotton Hill': 1,
  Curran: 2,
  Divernon: 2,
  'Fancy Creek': 5,
  Gardner: 4,
  Illiopolis: 1,
  'Island Grove': 1,
  Lanesville: 1,
  Loami: 1,
  Maxwell: 1,
  Mechanicsburg: 3,
  'New Berlin': 1,
  Pawnee: 3,
  Springfield: 5,
  Talkington: 1,
  Williams: 3,
  Capital: 90,
  Rochester: 4,
  Woodside: 12,
}).flatMap(([town, n]) => Array.from({ length: n }, (_, i) => town + ' ' + String(i + 1)));
const item = (str: string, x: number, y: number): PdfItem => ({ str, x, y, width: 5 });
function fixture(
  party: 'Democratic' | 'Republican',
  stamp = '10/22/2026',
  status = 'Appointed 5/18/26',
) {
  const d = party === 'Democratic';
  const pages = Array.from({ length: 5 }, (_, i) => [
    item('2026 - 2028 ' + party + ' Precinct Committeepersons', 300, 580),
    ...'Precinct|First|M.|Last|Address|A/L/B|City|St.|Zip|Start Date'
      .split('|')
      .map((s, j) => item(s, j, 548)),
    item('Updated ' + stamp, 356, 20),
    item(String(i + 1), d ? 768 : 774, 20),
  ]);
  for (const [i, label] of seats.entries()) {
    const y = 535 - (i % 34) * 13;
    const cells = pages[Math.floor(i / 34)];
    if (!cells) throw Error('bad test data');
    const named = i === 0 || label === 'Capital 1';
    cells.push(
      item(label, d ? 20 : 19, y),
      item(named ? 'Alex' : 'VACANT', d ? 113 : 112, y),
      item(status, d ? 668 : 684, y),
    );
    if (named)
      cells.push(item('Example', d ? 227 : 251, y), item('Private field', d ? 316 : 336, y));
  }
  return pages;
}

describe('Sangamon committee reports', () => {
  for (const party of ['Democratic', 'Republican'] as const) {
    it(
      'places a dated ' +
        party +
        ' appointment on one matching office with no contact or inferred dates',
      () => {
        const parsed = parseSangamonReport(fixture(party), party, day);
        expect(parsed?.rows).toHaveLength(1);
        const row = parsed?.rows[0];
        if (!row) throw Error('missing row');
        expect(row).toMatchObject({
          party,
          asOf: '2026-10-22',
          readOn: day,
          termStart: null,
          termEnd: null,
          seat: 'AUBURN 001',
          selection: 'appointed',
        });
        expect(JSON.stringify(row)).not.toContain('Private');
        const saved = directoryHolderOf(row);
        if (!saved) throw Error('missing stored row');
        const unit = BJurisdictionSchema.parse({
          name: row.unit.name,
          kind: 'party',
          state: 'IL',
          source_key: 'party:IL:17167:' + party.toLowerCase(),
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
          slug: 'fixture',
          jurisdictionKey: unit.source_key,
          officeTypeId: 'party-precinct-committee',
          seats: 1,
          label: null,
        };
        const record = {
          title: unit.name + ' Precinct Committeeperson, Precinct AUBURN 001',
          district_key: 'tiger:vtd:17167000ABC',
          placeholder: false,
        };
        const input = {
          units: [unit],
          rows: [saved],
          offices: [office],
          records: new Map([[office.slug, record]]),
          today: day,
          checkedAt: day + 'T15:00:00Z',
        };
        expect(placeDirectoryRows(input).holdings).toMatchObject([
          { officeKey: office.slug, seatLabel: 'AUBURN 001', since: null, termEnd: null },
        ]);
        for (const change of [
          { units: [unit, unit] },
          { offices: [{ ...office, seats: 2 }] },
          { records: new Map([[office.slug, { ...record, placeholder: true }]]) },
          {
            records: new Map([[office.slug, { ...record, district_key: 'tiger:vtd:17165000ABC' }]]),
          },
          { today: '2026-12-28' },
          { rows: [{ ...saved, as_of: '2026-12-21' }] },
          { rows: [{ ...saved, quote: saved.quote.replace('Auburn 1', 'Auburn 2') }] },
          { rows: [{ ...saved, source_url: 'https://example.test' }] },
          { rows: [{ ...saved, unit_name: 'Other County ' + party + ' Party' }] },
        ])
          expect(placeDirectoryRows({ ...input, ...change }).holdings).toEqual([]);
      },
    );
  }
  it('does not convert an election date into tenure or infer appointments from it', () => {
    const pages = fixture('Republican', '12/15/2026', 'Elected 3/17/26');
    expect(parseSangamonReport(pages, 'Republican', day)?.rows[0]).toMatchObject({
      selection: 'elected',
      termStart: null,
      termEnd: null,
    });
    expect(
      parseSangamonReport(
        fixture('Republican', '12/15/2026', 'Elected 3/17/2026'),
        'Republican',
        day,
      )?.rows[0],
    ).toMatchObject({
      selection: 'elected',
      termStart: null,
      termEnd: null,
    });
    expect(
      parseSangamonReport(
        fixture('Republican', '12/15/2026', 'Elected 3/17/2024'),
        'Republican',
        day,
      ),
    ).toBeNull();
    expect(parseSangamonReport(pages, 'Democratic', day)).toBeNull();
    expect(parseSangamonReport(pages.slice(0, 4), 'Republican', day)).toBeNull();
    expect(parseSangamonReport(pages, 'Republican', '2028-01-01')).toBeNull();
  });
  it('rejects incomplete, mixed or duplicate reports and future or invalid dates', () => {
    for (const stamp of ['12/21/2026', '11/31/2026', '1/3/2026'])
      expect(parseSangamonReport(fixture('Democratic', stamp), 'Democratic', day)).toBeNull();
    for (const status of ['Appointed 11/30/26', 'Resigned 8/2/26', 'Unknown', 'Elected 3/17/24'])
      expect(
        parseSangamonReport(fixture('Democratic', '10/22/2026', status), 'Democratic', day),
      ).toBeNull();
    for (const [from, to] of [
      ['Auburn 2', 'Auburn 1'],
      ['Auburn 2', 'Auburn 6'],
      ['Updated 10/22/2026', 'Updated 10/23/2026'],
      ['Last', 'Phone'],
    ]) {
      const pages = fixture('Democratic');
      const target = pages[0]?.findIndex((p) => p.str === from);
      if (!pages[0] || target === undefined || target < 0 || !to) throw Error('missing fixture');
      pages[0][target] = item(to, 20, 522);
      expect(parseSangamonReport(pages, 'Democratic', day)).toBeNull();
    }
  });
  it('checks the complete set against official map links with strict numbering and uniqueness', () => {
    const expected = parseSangamonReport(fixture('Republican'), 'Republican', day)?.seats;
    if (!expected) throw Error('missing fixture');
    const links = seats.map(
      (s) =>
        '<a href="https://sangamondepartments.blob.core.windows.net/dnnfiles/Clerk/Elections/Maps/fixture.pdf">' +
        s +
        '</a>',
    );
    const html = links.join('').replace('Loami 1', 'Loami');
    expect(clerkMapsAgree(Buffer.from(html), expected)).toBe(true);
    expect(clerkMapsAgree(Buffer.from(html.replace('Auburn 1', 'Auburn')), expected)).toBe(false);
    expect(clerkMapsAgree(Buffer.from(html.replace('Auburn 1', 'Auburn 2')), expected)).toBe(false);
  });
  it('exposes only the clerk directory on a refusal and makes no followup requests', async () => {
    const bucket = createMemoryBucket();
    let calls = 0;
    const fetcher = {
      ...fakeFetcher(bucket, {}),
      stream: () => {
        calls++;
        return Promise.resolve({
          kind: 'error' as const,
          status: 403,
          reason: 'http_status' as const,
        });
      },
    };
    const ctx = fixtureContext({ bucket, fetcher, now: new Date(day) });
    expect(await readSangamon(ctx)).toMatchObject({ kind: 'refused', url: SANGAMON_COMMITTEE.url });
    expect(calls).toBe(1);
    expect(bucket.keys()).toEqual([]);
  });
});
