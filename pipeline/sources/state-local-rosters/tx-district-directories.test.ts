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

  it('parses Name of Office and NAME, TERM OF OFFICE FOR EACH BOARD MEMBER layouts (Riceland MUD 2 & 3 style) with all-caps names and tables', () => {
    const ricelandMud2Html = `
      <h3>Name of Office for Each Board Member</h3>
      <p>Position No. 1: AVERY HOLLOW — President (May 2024 – May 2028)</p>
      <p>Position No. 2: JORDAN BROOK — Vice President (May 2024 – May 2028)</p>
      <p>Position No. 3: CASEY VALE, JR. — Secretary (May 2026 – May 2030)</p>
      <p>Position No. 4: MORGAN PINE III — Assistant Vice President (May 2026 – May 2030)</p>
      <p>Position No. 5: TAYLOR REED — Assistant Secretary (Nov. 2028)</p>
      <h3>OFFICIAL CONTACT INFORMATION FOR EACH BOARD MEMBER</h3>
      <p>Avery Hollow — 100 Civic Plaza, Suite 400, Anytown, TX 77001 — 555-010-1234 — board@example.invalid</p>
    `;

    const ricelandMud3Html = `
      <h2>NAME, TERM OF OFFICE FOR EACH BOARD MEMBER</h2>
      <table>
        <thead>
          <tr><th>Director</th><th>Office</th><th>Term of Office</th></tr>
        </thead>
        <tbody>
          <tr><td>AVERY HOLLOW</td><td>President</td><td>May 2024 – May 2028</td></tr>
          <tr><td>JORDAN BROOK</td><td>Vice President</td><td>May 2024 – May 2028</td></tr>
          <tr><td>CASEY VALE</td><td>Secretary</td><td>May 2026 – May 2030</td></tr>
          <tr><td>MORGAN PINE</td><td>Assistant Secretary</td><td>May 2026 – May 2030</td></tr>
          <tr><td>TAYLOR REED</td><td>Director</td><td>May 2026 – May 2030</td></tr>
        </tbody>
      </table>
      <h2>OFFICIAL CONTACT INFORMATION FOR EACH BOARD MEMBER</h2>
      <p>District Attorney: Quinn Counsel, LLP — 555-010-9999 — counsel@example.invalid</p>
    `;

    const mud2Board = parseTxDirectoryBoardHtml(ricelandMud2Html);
    expect(mud2Board).not.toBeNull();
    expect(mud2Board?.board).toHaveLength(5);
    expect(mud2Board?.board.map((m) => [m.name, m.role, m.term])).toEqual([
      ['Avery Hollow', 'President', '2028-05'],
      ['Jordan Brook', 'Vice President', '2028-05'],
      ['Casey Vale, Jr.', 'Secretary', '2030-05'],
      ['Morgan Pine III', 'Assistant Vice President', '2030-05'],
      ['Taylor Reed', 'Assistant Secretary', '2028-11'],
    ]);

    const mud3Board = parseTxDirectoryBoardHtml(ricelandMud3Html);
    expect(mud3Board).not.toBeNull();
    expect(mud3Board?.board).toHaveLength(5);
    expect(mud3Board?.board.map((m) => [m.name, m.role, m.term])).toEqual([
      ['Avery Hollow', 'President', '2028-05'],
      ['Jordan Brook', 'Vice President', '2028-05'],
      ['Casey Vale', 'Secretary', '2030-05'],
      ['Morgan Pine', 'Assistant Secretary', '2030-05'],
      ['Taylor Reed', 'Director', '2030-05'],
    ]);

    const pages: WpPageItem[] = [
      {
        link: 'https://districtdirectory.org/riceland-mud-2/',
        modified: '2026-12-15T10:00:00',
        title: { rendered: 'Riceland Municipal Utility District No. 2' },
        content: { rendered: ricelandMud2Html },
      },
      {
        link: 'https://districtdirectory.org/riceland-mud-3/',
        modified: '2026-12-15T10:00:00',
        title: { rendered: 'Riceland Municipal Utility District No. 3' },
        content: { rendered: ricelandMud3Html },
      },
    ];

    const parsed = parseTxDistrictDirectoryPages(pages, { readOn: READ_ON });
    expect(parsed.rows).toHaveLength(10);
    expect(parsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(JSON.stringify(parsed)).not.toMatch(
      /555-010|example\.invalid|100 Civic Plaza|Quinn Counsel/i,
    );
  });

  it('never matches OFFICIAL CONTACT INFORMATION FOR EACH BOARD MEMBER blocks', () => {
    const contactOnlyHtml = `
      <h2>OFFICIAL CONTACT INFORMATION FOR EACH BOARD MEMBER</h2>
      <p>Avery Hollow — President — 100 Main Street, Suite 200 — 555-010-2222 — avery@example.invalid</p>
      <p>Jordan Brook — Vice President — 200 Oak Avenue — 555-010-3333 — jordan@example.invalid</p>
      <h3>Official Contact Information for Each Board Member:</h3>
      <p>Casey Vale — Secretary — P.O. Box 1234 — 555-010-4444</p>
      <h3>Name and Official Contact Information for Each Board Member</h3>
      <p>Morgan Pine — Director — 555-010-5555</p>
    `;

    expect(parseTxDirectoryBoardHtml(contactOnlyHtml)).toBeNull();

    const parsed = parseTxDistrictDirectoryPages(
      [
        {
          link: 'https://districtdirectory.org/chambers-county-mud-99/',
          modified: '2026-12-15T10:00:00',
          title: { rendered: 'Chambers County MUD No. 99' },
          content: { rendered: contactOnlyHtml },
        },
      ],
      { readOn: READ_ON },
    );
    expect(parsed.rows).toEqual([]);
  });

  it('stops cleanly and reports refused when the host refuses requests', async () => {
    const fetcher: Fetcher = {
      ...fakeFetcher(createMemoryBucket(), {}),
      stream(req) {
        return Promise.resolve({
          kind: 'challenge' as const,
          status: 403,
          finalUrl: req.url,
          reason: 'bot_challenge',
        });
      },
    };
    const read = await readTxDistrictDirectories(
      { fetcher, today: READ_ON },
      { hosts: ['districtdirectory.org'] },
    );
    expect(read.kind).toBe('refused');
  });
});
