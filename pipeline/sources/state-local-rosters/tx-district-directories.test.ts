import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { fakeFetcher } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  TX_DISTRICT_DIRECTORIES,
  parseTxDirectoryBoardHtml,
  parseTxDistrictDirectoryPages,
  readTxDistrictDirectories,
  txDistrictDirectoryApiUrl,
} from './tx-district-directories.ts';
import type { WpPageItem } from './tx-district-directories.ts';
import { rowCarriesContact } from './types.ts';

const READ_ON = '2026-12-26';

describe('Texas shared special-district WordPress directories', () => {
  it('builds incremental WordPress page feed URLs with modified_after', () => {
    const url = txDistrictDirectoryApiUrl('districtdirectory.org', 2, '2026-12-20T00:00:00');
    expect(url).toContain('https://districtdirectory.org/wp-json/wp/v2/pages?');
    expect(url).toContain('per_page=100');
    expect(url).toContain('page=2');
    expect(url).toContain('modified_after=2026-12-20T00%3A00%3A00');
  });

  it('parses names with nicknames, strips term text/staff/ex officio, drops ended terms & Vacant, and aligns terms cleanly', () => {
    const html = `
      <h2>Board of Directors</h2>
      <p>President: Jordan "Jordy" Alvarez (Term ends: May 2028)</p>
      <p>Vice President: Morgan Reid (Term ends: May 2030)</p>
      <p>Secretary: Vacant (Term ends: May 2028)</p>
      <p>Assistant Secretary: Avery Brooks (Term ends: May 2025)</p>
      <p>Director: Casey Lane (Term ends: November 2028)</p>
      <p>Sam Manager</p>
      <p>General Manager</p>
      <p>Ex Officio</p>
      <p>Pat Observer (Term ends: May 2030)</p>
      <p>Contact: board@example.org 512-555-0199</p>
    `;

    const board = parseTxDirectoryBoardHtml(html);
    expect(board).not.toBeNull();
    expect(board?.temporary).toBe(false);
    expect(board?.board.map((m) => [m.name, m.role, m.term])).toEqual([
      ['Jordan "Jordy" Alvarez', 'President', '2028-05'],
      ['Morgan Reid', 'Vice President', '2030-05'],
      ['VACANT', 'Secretary', '2028-05'],
      ['Avery Brooks', 'Assistant Secretary', '2025-05'],
      ['Casey Lane', 'Director', '2028-11'],
    ]);

    const pages: WpPageItem[] = [
      {
        link: 'https://districtdirectory.org/denton-county-mud-7/',
        modified: '2026-11-18T12:00:00',
        title: { rendered: 'Denton County MUD No. 7' },
        content: { rendered: html },
      },
      // Temporary board MUST be skipped (appointed).
      {
        link: 'https://districtdirectory.org/temp-mud-1/',
        modified: '2026-11-18T12:00:00',
        title: { rendered: 'Harris County MUD No. 999' },
        content: {
          rendered:
            '<h2>Temporary Board of Directors</h2><p>President: Drew Kim (Term ends: May 2028)</p>',
        },
      },
      // County conflict between URL slug and title MUST be skipped.
      {
        link: 'https://districtdirectory.org/harris-county-mud-5/',
        modified: '2026-11-18T12:00:00',
        title: { rendered: 'Fort Bend County MUD No. 5' },
        content: {
          rendered:
            '<h2>Board of Directors</h2><p>President: Taylor Moss (Term ends: May 2028)</p>',
        },
      },
      // Template page MUST be skipped.
      {
        link: 'https://districtdirectory.org/template-page/',
        modified: '2026-11-18T12:00:00',
        title: { rendered: 'District Template' },
        content: {
          rendered:
            '<h2>Board of Directors</h2><p>President: Sample Person (Term ends: May 2028)</p>',
        },
      },
    ];

    const parsed = parseTxDistrictDirectoryPages(pages, { readOn: READ_ON });
    expect(parsed.skippedTemporary).toBe(1);
    expect(parsed.skippedCountyConflict).toBe(1);
    expect(parsed.skippedEnded).toBe(1);
    // Only the 3 active non-vacant directors remain; May 2028 -> 2028-05-06, Nov 2028 -> 2028-11-07.
    expect(parsed.rows.map((r) => [r.holder?.full, r.termEnd, r.asOf, r.unit.county])).toEqual([
      ['Casey Lane', '2028-11-07', '2026-11-18', 'Denton County'],
      ['Jordan "Jordy" Alvarez', '2028-05-06', '2026-11-18', 'Denton County'],
      ['Morgan Reid', '2030-05-04', '2026-11-18', 'Denton County'],
    ]);
    expect(parsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(JSON.stringify(parsed)).not.toMatch(
      /512-555-0199|board@example\.org|Pat Observer|Sam Manager/i,
    );
  });

  it('streams pages through the fetcher and stops after partial last page', async () => {
    const requested: string[] = [];
    const payload: WpPageItem[] = [
      {
        link: 'https://districtdirectory.org/williamson-county-mud-10/',
        modified: '2026-12-10T08:00:00',
        title: { rendered: 'Williamson County MUD No. 10' },
        content: {
          rendered:
            '<h3>Board of Directors</h3><p>President: Riley Wilson (Term Expires: May 2028)</p>',
        },
      },
    ];
    const fetcher: Fetcher = {
      ...fakeFetcher(createMemoryBucket(), {}),
      async stream(req, consume) {
        requested.push(req.url);
        const bytes = Buffer.from(JSON.stringify(payload), 'utf8');
        await consume(Readable.from([bytes]), {
          status: 200,
          contentType: 'application/json',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: bytes.length,
        });
        return {
          kind: 'streamed',
          bytes: bytes.length,
          finalUrl: req.url,
          status: 200,
          aborted: false,
        };
      },
    };

    const read = await readTxDistrictDirectories(
      { fetcher, today: READ_ON },
      { hosts: ['districtdirectory.org'] },
    );
    expect(requested).toHaveLength(1);
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.directory).toBe(TX_DISTRICT_DIRECTORIES.key);
      expect(read.rows).toHaveLength(1);
      expect(read.rows[0]?.holder?.full).toBe('Riley Wilson');
      expect(read.rows[0]?.termEnd).toBe('2028-05-06');
    }
  });

  it('drops parsed term end dates more than 6 years in the future (such as a 2038 typo) while keeping the director', () => {
    const pages: WpPageItem[] = [
      {
        link: 'https://districtdirectory.org/harris-county-mud-88/',
        modified: '2026-12-20T12:00:00',
        title: { rendered: 'Harris County MUD No. 88' },
        content: {
          rendered: `
            <h2>Board of Directors</h2>
            <p>President: Jordan Alvarez (Term ends: May 2038)</p>
            <p>Secretary: Morgan Reid (Term ends: May 2030)</p>
          `,
        },
      },
    ];
    const parsed = parseTxDistrictDirectoryPages(pages, { readOn: READ_ON });
    expect(parsed.rows.map((r) => [r.holder?.full, r.termEnd])).toEqual([
      ['Jordan Alvarez', null],
      ['Morgan Reid', '2030-05-04'],
    ]);
  });
});
