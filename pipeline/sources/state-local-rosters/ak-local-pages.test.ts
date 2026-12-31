import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { harness } from '../../crawlers/discover.fixtures.ts';
import {
  AK_LOCAL_COUNCIL_PAGES,
  AK_LOCAL_PAGE_TARGETS,
  findBristolBayResultPdfUrl,
  parseAkLocalBodyHtml,
  parseBristolBaySchoolBoardLines,
  readAkLocalCouncilPages,
} from './ak-local-pages.ts';

const DAY = '2026-12-29';
const NOW = new Date('2026-12-29T16:00:00.000Z');

describe('Alaska local council and school board pages reader', () => {
  it('parses Cold Bay council seats with Seat C vacant and strips contact details', () => {
    const target = AK_LOCAL_PAGE_TARGETS.find((t) => t.id === 'ak-cold-bay-council');
    if (target === undefined) throw new Error('missing Cold Bay target');
    const html = `
      <html><body>
        <h1>Mayor and City Council</h1>
        <table>
          <tr><th>Seat</th><th>Member</th><th>Term Ends</th></tr>
          <tr><td>Seat A</td><td>Alex Harbor (Mayor)</td><td>Oct 2028</td></tr>
          <tr><td>Seat B</td><td>Bailey Cove</td><td>Oct 2027</td></tr>
          <tr><td>Seat C</td><td>Vacant</td><td>Oct 2028</td></tr>
          <tr><td>Seat D</td><td>Casey Inlet — casey@example.org 907-555-0101</td><td>Oct 2029</td></tr>
          <tr><td>Seat E</td><td>Devin Sound</td><td>Oct 2029</td></tr>
          <tr><td>Seat F</td><td>Eli Fjord</td><td>Oct 2027</td></tr>
          <tr><td>Seat G</td><td>Jordan Bay</td><td>Oct 2028</td></tr>
        </table>
      </body></html>
    `;
    const parsed = parseAkLocalBodyHtml(target, html, { sourceUrl: target.url, readOn: DAY });
    expect(parsed.rows.map((r) => [r.seat, r.holder?.full, r.termEnd])).toEqual([
      ['Seat A', 'Alex Harbor', '2028'],
      ['Seat B', 'Bailey Cove', '2027'],
      ['Seat D', 'Casey Inlet', '2029'],
      ['Seat E', 'Devin Sound', '2029'],
      ['Seat F', 'Eli Fjord', '2027'],
      ['Seat G', 'Jordan Bay', '2028'],
    ]);
  });

  it('drops expired 2026 terms and vacant seats on Kwethluk council and Sitka school board', () => {
    const kwethluk = AK_LOCAL_PAGE_TARGETS.find((t) => t.id === 'ak-kwethluk-council');
    const sitka = AK_LOCAL_PAGE_TARGETS.find((t) => t.id === 'ak-sitka-school-board');
    if (!kwethluk || !sitka) throw new Error('missing targets');

    const kwHtml = `
      <div>
        <p>Seat A - Morgan Tundra - 2028</p>
        <p>Seat B - Riley River - 2026</p>
        <p>Seat C - Quinn Delta - 2027</p>
        <p>Seat D - Avery Marsh - 2029</p>
        <p>Seat E - Vacant - 2028</p>
        <p>Seat F - Taylor Creek - 2027</p>
        <p>Seat G - Open Seat - 2029</p>
      </div>
    `;
    const kwParsed = parseAkLocalBodyHtml(kwethluk, kwHtml, {
      sourceUrl: kwethluk.url,
      readOn: DAY,
    });
    expect(kwParsed.rows.map((r) => [r.seat, r.holder?.full, r.termEnd])).toEqual([
      ['Seat A', 'Morgan Tundra', '2028'],
      ['Seat C', 'Quinn Delta', '2027'],
      ['Seat D', 'Avery Marsh', '2029'],
      ['Seat F', 'Taylor Creek', '2027'],
    ]);

    const sitkaHtml = `
      <ul>
        <li>Robin Spruce - Term expires October 2027</li>
        <li>Jamie Cedar - Term expires October 2028</li>
        <li>Pat Alder - Term expires October 2026</li>
        <li>Sam Birch - Term expires October 2026</li>
        <li>Lee Willow - Term expires October 2026</li>
      </ul>
    `;
    const sitkaParsed = parseAkLocalBodyHtml(sitka, sitkaHtml, {
      sourceUrl: sitka.url,
      readOn: DAY,
    });
    expect(sitkaParsed.rows.map((r) => [r.holder?.full, r.termEnd])).toEqual([
      ['Robin Spruce', '2027'],
      ['Jamie Cedar', '2028'],
    ]);
  });

  it('drops non-elected clerks (Ketchikan) and student / Coast Guard reps (Kodiak)', () => {
    const ketchikan = AK_LOCAL_PAGE_TARGETS.find((t) => t.id === 'ak-ketchikan-school-board');
    const kodiak = AK_LOCAL_PAGE_TARGETS.find((t) => t.id === 'ak-kodiak-school-board');
    if (!ketchikan || !kodiak) throw new Error('missing targets');

    const ketHtml = `
      <div>
        <p>Skyler Pine, President - October 2029</p>
        <p>Dakota Hemlock - October 2028</p>
        <p>Rowan Sitka, Board Clerk - October 2029</p>
      </div>
    `;
    const ketParsed = parseAkLocalBodyHtml(ketchikan, ketHtml, {
      sourceUrl: ketchikan.url,
      readOn: DAY,
    });
    expect(ketParsed.rows.map((r) => [r.holder?.full, r.role, r.termEnd])).toEqual([
      ['Skyler Pine', 'President', '2029'],
      ['Dakota Hemlock', null, '2028'],
    ]);

    const kodHtml = `
      <div>
        <p>Harper Bear - Term Ends 2029</p>
        <p>Sage Salmon - Term Ends 2028</p>
        <p>Finley Eagle - Student Representative - 2027</p>
        <p>Drew Harbor - Coast Guard Representative - 2028</p>
      </div>
    `;
    const kodParsed = parseAkLocalBodyHtml(kodiak, kodHtml, {
      sourceUrl: kodiak.url,
      readOn: DAY,
    });
    expect(kodParsed.rows.map((r) => [r.holder?.full, r.termEnd])).toEqual([
      ['Harper Bear', '2029'],
      ['Sage Salmon', '2028'],
    ]);
  });

  it('parses Northwest Arctic seat-header lines and Bristol Bay school board result PDF lines', () => {
    const nw = AK_LOCAL_PAGE_TARGETS.find((t) => t.id === 'ak-nwarctic-school-board');
    if (!nw) throw new Error('missing Northwest Arctic target');
    const nwHtml = `
      <div>
        <h3>Seat A (3 Year Term) 2026-2029</h3>
        <p>Kendall Frost</p>
        <h3>Seat B 2025-2028</h3>
        <p>Reese Glacier</p>
      </div>
    `;
    const nwParsed = parseAkLocalBodyHtml(nw, nwHtml, { sourceUrl: nw.url, readOn: DAY });
    expect(nwParsed.rows.map((r) => [r.seat, r.holder?.full, r.termEnd])).toEqual([
      ['Seat A', 'Kendall Frost', '2029'],
      ['Seat B', 'Reese Glacier', '2028'],
    ]);

    const indexHtml = `
      <a href="/uploads/2026-october-official-election-results.pdf">2026 Official Election Results</a>
    `;
    expect(
      findBristolBayResultPdfUrl(
        indexHtml,
        'https://www.bristolbayboroughak.us/government/election_information.php',
      ),
    ).toBe('https://www.bristolbayboroughak.us/uploads/2026-october-official-election-results.pdf');

    const bbRows = parseBristolBaySchoolBoardLines(
      [
        'Bristol Bay Borough School Board - Seat A',
        'Avery Sockeye 142 61.5%',
        'Morgan King 89 38.5%',
        'Bristol Bay Borough School Board - Seat B',
        'Jordan Chum 175 100.0%',
        'Borough Assembly - Seat C',
        'Casey Pike 210 100.0%',
      ],
      {
        sourceUrl: 'https://www.bristolbayboroughak.us/uploads/2026-results.pdf',
        readOn: DAY,
      },
    );
    expect(bbRows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['Seat A', 'Avery Sockeye'],
      ['Seat B', 'Jordan Chum'],
    ]);
  });

  it('handles closed/blocked hosts gracefully while keeping rows from accessible AK pages', async () => {
    const { ctx } = harness({}, NOW);
    const read = await readAkLocalCouncilPages({
      ...ctx,
      fetcher: {
        ...ctx.fetcher,
        async stream(req, consume) {
          if (req.url.includes('coldbayak.org')) {
            const bytes = Buffer.from(
              '<html><body><p>Seat A - Alex Harbor - 2028</p><p>Seat B - Bailey Cove - 2029</p></body></html>',
            );
            await consume(Readable.from([bytes]), {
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
              status: 200,
              finalUrl: req.url,
              aborted: false,
            };
          }
          return { kind: 'error', status: 403, reason: 'http_status' };
        },
      },
    });
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.directory).toBe(AK_LOCAL_COUNCIL_PAGES.key);
      expect(read.rows).toHaveLength(2);
      expect(read.refused.length).toBeGreaterThan(0);
    }
  });
});
