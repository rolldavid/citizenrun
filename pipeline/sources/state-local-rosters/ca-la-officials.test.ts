import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Fetcher, FetchRequest } from '../../lib/fetch/types.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  CA_LA_OFFICIALS,
  LA_CITY_DIRECTORY_URL,
  laCityOfficeTitle,
  parseLaCityDirectory,
  readLaCityOfficials,
} from './ca-la-officials.ts';

const DAY = '2026-12-22';

function directoryHtml(entries: readonly string[]): string {
  const rows = entries
    .map(
      (entry) =>
        `<tr><td class="views-field views-field-title"><a href="https://lacity.gov/directory/entry">${entry}</a></td><td class="views-field views-field-field-email">office@example.gov</td></tr>`,
    )
    .join('');
  return `<!doctype html><html><head><title>City Directory</title></head><body><table><tbody>${rows}</tbody></table></body></html>`;
}

describe('City of Los Angeles officials directory adapter', () => {
  it('parses sitting citywide and council officials while skipping vacant seats and departments', () => {
    const html = directoryHtml([
      'Mayor - Jordan Vega',
      'City Attorney - Simone Clark',
      'City Controller - Devon Cho',
      'Councilmember District 1 - Elena Morales',
      'Councilmember District 4 - Vacant',
      'Councilmember District 15 - Arthur Hayes',
      '311 Call Center',
      'Building & Safety',
    ]);
    const result = parseLaCityDirectory(html, DAY);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.rows).toHaveLength(5);
    expect(result.counts.unread).toBe(1);
    expect(
      result.rows.map((r) => ({
        office: r.officeTitle,
        seat: r.seat,
        holder: r.holder?.full,
        exact: laCityOfficeTitle(r.unit.name, r.officeTitle ?? '', r.seat),
      })),
    ).toEqual([
      {
        office: 'Mayor',
        seat: null,
        holder: 'Jordan Vega',
        exact: 'Mayor of Los Angeles',
      },
      {
        office: 'City Attorney',
        seat: null,
        holder: 'Simone Clark',
        exact: 'Los Angeles City Attorney',
      },
      {
        office: 'City Controller',
        seat: null,
        holder: 'Devon Cho',
        exact: 'Los Angeles City Controller',
      },
      {
        office: 'City Council Member',
        seat: 'District 1',
        holder: 'Elena Morales',
        exact: 'Los Angeles City Council Member, District 1',
      },
      {
        office: 'City Council Member',
        seat: 'District 15',
        holder: 'Arthur Hayes',
        exact: 'Los Angeles City Council Member, District 15',
      },
    ]);
    expect(JSON.stringify(result)).not.toContain('example.gov');
  });

  it('rejects duplicate districts or duplicate holders', () => {
    const dupSeat = directoryHtml([
      'Councilmember District 2 - Elena Morales',
      'Councilmember District 2 - Arthur Hayes',
    ]);
    expect(parseLaCityDirectory(dupSeat, DAY).kind).toBe('format');

    const dupPerson = directoryHtml(['Mayor - Jordan Vega', 'City Controller - Jordan Vega']);
    expect(parseLaCityDirectory(dupPerson, DAY).kind).toBe('format');
  });

  it('streams the directory without caching', async () => {
    const html = directoryHtml(['Mayor - Jordan Vega', 'Councilmember District 1 - Elena Morales']);
    const bucket = createMemoryBucket();
    const calls: FetchRequest[] = [];
    const bytes = Buffer.from(html);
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
    const ctx = fixtureContext({ bucket, fetcher, now: new Date(DAY) });
    const result = await readLaCityOfficials(ctx);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(LA_CITY_DIRECTORY_URL);
    expect(bucket.keys()).toEqual([]);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.directory).toBe(CA_LA_OFFICIALS.key);
    expect(result.rows).toHaveLength(2);
  });
});
