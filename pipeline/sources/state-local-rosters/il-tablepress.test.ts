import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { tableTowns, townshipTables } from './il-tablepress.ts';
import { illinoisTownships, readIllinoisTownships } from './il-townships.ts';

const names = [
  'Robin Fixture',
  'Terry Sample',
  'Toni Test',
  'Casey Fake',
  'Avery Example',
  'Taylor Sample',
  'Jordan Fixture',
];
const titles = [
  'Supervisor',
  'Clerk',
  'Highway Commissioner',
  'Trustee',
  'Trustee',
  'Trustee',
  'Trustee',
];
function page(jasper: boolean) {
  const towns = jasper ? tableTowns.Jasper : tableTowns.Clinton;
  const table = (town: string, i: number) => {
    const cols = jasper
      ? ['Position', 'Name', 'Elected', 'Term', i ? 'Expires' : 'Expire']
      : ['Office', 'Name', 'Address', 'Phone/Term'];
    const rows = titles.map((title, j) => [
      title,
      names[j],
      ...(jasper ? ['2025', '4', '2029'] : ['private', 'private<br>2029']),
    ]);
    if (!jasper) {
      rows.push(['Assessor', 'Sample Official', 'private', '2029']);
      if (town === 'Carlyle')
        for (let j = 0; j < 3; j++)
          rows.push(['Other Trustee', 'Unused Person', 'private', 'private']);
    }
    return (
      (jasper ? '<p>' + town + ' Township</p>' : '<div>') +
      '<table class="tablepress" id="tablepress-' +
      String(jasper ? (i ? 12 + i : 11) : 25 + i) +
      '"><tr><th>' +
      cols.join('</th><th>') +
      '</th></tr>' +
      rows.map((r) => '<tr><td>' + r.join('</td><td>') + '</td></tr>').join('') +
      '</table>' +
      (jasper ? '' : '</div>')
    );
  };
  const tables = towns.map(table);
  if (jasper)
    return (
      '<h1>Government Bodies</h1><div class="accordion-item"><h2>Township</h2>' +
      tables.join('') +
      '</div>'
    );
  return (
    '<h1>Townships</h1>' +
    [0, 6]
      .map((start, i) => {
        const end = i ? 15 : 6;
        return (
          '<ul><li>' +
          towns.slice(start, end).join('</li><li>') +
          '</li></ul><div class="panes">' +
          tables.slice(start, end).join('') +
          '</div>'
        );
      })
      .join('')
  );
}
const clinton = page(false),
  jasper = page(true);

describe('Illinois township registers using TablePress', () => {
  it('binds both the county and named township to the reviewed table and term', () => {
    const first = townshipTables(clinton, 'Clinton');
    const second = townshipTables(jasper, 'Jasper');
    expect(first?.entries).toHaveLength(105);
    expect(second?.entries).toHaveLength(77);
    for (const record of [first, second]) {
      expect(record?.entries.filter((r) => r.town === 'Wade')).toHaveLength(7);
      expect(JSON.stringify(record)).not.toMatch(/private|Unused|Assessor/);
    }
    expect(townshipTables(jasper, 'Clinton')).toBeNull();
    expect(townshipTables(clinton, 'Jasper')).toBeNull();
  });
  it('refuses changed IDs, missing tabs, reorders, municipal sections and wrong columns', () => {
    for (const h of [
      clinton.replace('Breese', 'Wade'),
      clinton.replace('tablepress-25', 'tablepress-26'),
      clinton.replace('Phone/Term', 'Phone'),
      clinton.replace('Trustee', 'Commissioner'),
      clinton.replace('<li>Lake</li>', ''),
    ])
      expect(townshipTables(h, 'Clinton')).toBeNull();
    for (const h of [
      jasper.replace('Fox Township', 'Grove Township'),
      jasper.replace('Elected', 'Appointed'),
      jasper.replace('<h2>Township', '<h2>Village'),
      jasper.replace('tablepress-13', 'tablepress-14'),
    ])
      expect(townshipTables(h, 'Jasper')).toBeNull();
  });
  it('excludes embedded numbers and conflicting dates, and holds a whole incomplete board', () => {
    for (const term of [
      'private-2029',
      'private<br>2025',
      '2027<br>2029',
      'private<br>2029<br>retired',
    ])
      expect(
        townshipTables(clinton.replace('private<br>2029', term), 'Clinton')?.entries,
      ).toHaveLength(104);
    for (const h of [
      jasper.replace('2025', 'Appointed 2026'),
      jasper.replace('>4<', '>2<'),
      jasper.replace('2029', '2030'),
    ])
      expect(townshipTables(h, 'Jasper')?.entries).toHaveLength(76);
    expect(
      townshipTables(
        jasper.replace('Casey Fake</td><td>2025', 'Casey Fake</td><td>Appointed 2026'),
        'Jasper',
      )?.entries,
    ).toHaveLength(73);
  });
  it('streams without caching, declines expired terms and keeps no invented service date or unfilled group', async () => {
    const bucket = createMemoryBucket();
    const fetcher: Fetcher = {
      ...fakeFetcher(bucket, {}),
      async stream(req, consume) {
        expect(req.transientStream).toBe(true);
        expect(req.followRedirect?.(req.url)).toBe(false);
        const bytes = Buffer.from(
          (req.url === illinoisTownships[2].url ? clinton : jasper).replace(
            'Casey Fake',
            'Vacant Seat',
          ),
        );
        await consume(Readable.from([bytes]), {
          status: 200,
          contentType: 'text/html',
          contentRange: null,
          contentLength: bytes.length,
          etag: null,
          lastModified: null,
        });
        return {
          kind: 'streamed',
          status: 200,
          aborted: false,
          finalUrl: req.url,
          bytes: bytes.length,
        };
      },
    };
    for (const s of illinoisTownships.slice(2)) {
      const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-21T12:00:00Z') });
      const result = await readIllinoisTownships(ctx, s);
      if (result.kind !== 'ok') throw Error(result.kind);
      expect(result.rows).toHaveLength(s.fips === '17027' ? 101 : 73);
      expect(
        result.rows.every(
          (r) =>
            r.sourceUrl === s.url &&
            r.termStart === null &&
            r.termEnd === '2029' &&
            r.unit.county === s.county,
        ),
      ).toBe(true);
      expect(JSON.stringify(result)).not.toMatch(/private|Vacant Seat/);
      expect((await readIllinoisTownships({ ...ctx, today: '2029-01-01' }, s)).kind).toBe(
        'not_found',
      );
    }
    expect(bucket.keys()).toEqual([]);
  });
});
