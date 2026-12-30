import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Fetcher, FetchRequest } from '../../lib/fetch/types.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { NYC_COUNCIL, parseNycCouncil, readNycCouncil } from './nyc-council.ts';

const day = '2026-12-18';

function district(n: number) {
  const suffix = String.fromCharCode(97 + Math.floor(n / 26), 97 + (n % 26));
  const href = 'https://council.nyc.gov/district-' + String(n) + '/';
  return `<tr>
  <td class="sort-district"><a href="${href}"><strong>${String(n)}</strong></a></td>
  <td class="sort-member"><a href="${href}">Alex <strong>Sample${suffix}</strong></a></td>
  <td></td><td>Ignored borough</td><td class="sort-party">${n === 1 ? 'Democrat' : 'Republican'}</td>
  <td>Ignored neighborhood</td><td><a>Ignored contact</a></td></tr>`;
}
const table = `<title>Council Members &amp; Districts - New York City Council</title>
  <h1>Council Members &amp; Districts</h1>
  <table class="full-width"><thead><tr><th>No.</th><th>Member</th><th>Borough</th>
  <th>Party</th><th>Neighborhoods</th><th>Email</th></tr></thead>
  <tbody>${Array.from({ length: 51 }, (_, i) => district(i + 1)).join('')}</tbody></table>`;

describe('New York City Council directory', () => {
  it('keeps only the printed facts for each district, with no inferred term or election', () => {
    const read = parseNycCouncil(table, day);
    if (read.kind !== 'ok') throw Error(read.kind);
    expect(read.counts).toEqual({
      documents: 1,
      rows: 51,
      holders: 51,
      droppedContact: 0,
      unread: 0,
    });
    expect(read.rows[0]).toMatchObject({
      unit: { kind: 'city', state: 'NY', name: 'New York city', county: null },
      officeTitle: 'Council Member',
      seat: 'District 1',
      holder: { full: 'Alex Sampleab' },
      party: 'democratic',
      quote: '1 … Alex Sampleab … Democrat',
      readOn: day,
      asOf: null,
      termStart: null,
      termEnd: null,
      selection: null,
      sourceUrl: NYC_COUNCIL.url,
    });
    expect(read.rows[50]).toMatchObject({ seat: 'District 51', party: 'republican' });
    expect(JSON.stringify(read)).not.toContain('Ignored');
  });

  it('rejects conflicting links, duplicate seats or holders and layout changes', () => {
    for (const html of [
      table.replace('/district-1/', '/district-11/'),
      table.replace('/district-1/">Alex', '/district-2/">Alex'),
      table.replace('council.nyc.gov', 'example.invalid'),
      table.replace(district(2), district(1)),
      table.replace(district(2), district(52)),
      table.replace(district(2), ''),
      table.replace('Sampleac', 'Sampleab'),
      table.replace('Districts -', 'Districts Archive -'),
      table.replace('>Party<', '>Status<'),
      table + '<a>Terms of use</a>',
    ])
      expect(parseNycCouncil(html, day).kind).toBe('format');
    expect(parseNycCouncil(table, '2026-02-30').kind).toBe('format');
  });
  it('does not turn vacancies, contact text or uncertain affiliations into claims', () => {
    const read = parseNycCouncil(
      table
        .replace('Alex <strong>Sampleab</strong>', 'Vacant')
        .replace('Sampleac', 'Sampleac 123')
        .replaceAll('Republican', 'Unverified'),
      day,
    );
    if (read.kind !== 'ok') throw Error(read.kind);
    expect(read.counts.unread).toBe(2);
    expect(read.rows[0]).toMatchObject({
      seat: 'District 3',
      party: null,
      quote: '3 … Alex Samplead',
    });
    expect(JSON.stringify(read)).not.toMatch(/Unverified|Vacant|123/u);
  });

  it('strips leading legislative titles like Deputy Speaker, Majority Leader, and Speaker from member names', () => {
    const html = table
      .replace('Alex <strong>Sampleab</strong>', 'Deputy Speaker Alex <strong>Sampleab</strong>')
      .replace('Alex <strong>Sampleac</strong>', 'Majority Leader Alex <strong>Sampleac</strong>')
      .replace('Alex <strong>Samplead</strong>', 'Speaker Alex <strong>Samplead</strong>');
    const read = parseNycCouncil(html, day);
    if (read.kind !== 'ok') throw Error(read.kind);
    expect(read.rows.slice(0, 3).map((r) => [r.seat, r.holder?.full])).toEqual([
      ['District 1', 'Alex Sampleab'],
      ['District 2', 'Alex Sampleac'],
      ['District 3', 'Alex Samplead'],
    ]);
  });

  it('streams only the official page and never caches it', async () => {
    const bucket = createMemoryBucket();
    const calls: FetchRequest[] = [];
    const bytes = Buffer.from(table);
    const fetcher: Fetcher = {
      ...fakeFetcher(bucket, {}),
      async stream(request, consume) {
        calls.push(request);
        const outcome = await consume(Readable.from([bytes]), {
          contentType: 'text/html; charset=UTF-8',
          status: 200,
          contentLength: bytes.length,
          contentRange: null,
          lastModified: null,
          etag: null,
        });
        return {
          kind: 'streamed',
          finalUrl: request.url,
          status: 200,
          bytes: bytes.length,
          aborted: outcome === 'abort',
        };
      },
    };
    const ctx = fixtureContext({ bucket, fetcher, now: new Date(day) });
    expect((await readNycCouncil(ctx)).kind).toBe('ok');
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ url: NYC_COUNCIL.url, state: 'NY', class: 'adapter' });
    expect(calls[0]?.followRedirect?.('https://example.invalid/')).toBe(false);
    expect(bucket.keys()).toEqual([]);
  });
});
