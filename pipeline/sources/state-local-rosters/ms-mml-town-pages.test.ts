import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  MS_MML_INDEX_URL,
  MS_MML_TOWN_PAGES,
  extractMmlMunicipalityUrls,
  isNextElectionPast,
  mmlMunicipalitySlug,
  mmlMunicipalityUrl,
  parseMmlNextElectionDate,
  parseMsMmlTownPageHtml,
  readMsMmlTownPages,
} from './ms-mml-town-pages.ts';

const INDEX_HTML = `<!doctype html><html><body>
  <a href="/members/municipalities/Starkville">City of Starkville</a>
  <a href="https://www.mmlonline.com/members/municipalities/Bay-St-Louis">Bay St. Louis</a>
  <a href="/members/municipalities/Oldtown">Oldtown</a>
  <a href="/members/municipalities/Vicksburg">Vicksburg</a>
  <a href="/about">About</a>
</body></html>`;

const STARKVILLE_HTML = `<!doctype html><html><body>
  <h1>City of Starkville</h1>
  <table>
    <tr><th>County</th><td>Oktibbeha County</td></tr>
    <tr><th>Next Election Date</th><td>06/2029</td></tr>
    <tr><th>Mailing Address</th><td>110 West Main Street, Starkville, MS 39759</td></tr>
    <tr><th>Phone</th><td>662-555-0100</td></tr>
  </table>
  <h2>Government Contacts</h2>
  <table class="ContactsTable">
    <tr><th>Title</th><th>Name</th><th>Email</th><th>Phone</th></tr>
    <tr><td>Mayor</td><td>Hon. Lynn Spruill</td><td><a href="mailto:mayor@starkville.example">mayor@starkville.example</a></td><td>662-555-0101</td></tr>
    <tr><td>Vice Mayor / Alderman</td><td>Roy Perkins</td><td><a href="mailto:roy@starkville.example">roy@starkville.example</a></td><td>662-555-0102</td></tr>
    <tr><td>Alderman</td><td>Kim Moreland</td><td><a href="mailto:kim@starkville.example">kim@starkville.example</a></td><td>662-555-0103</td></tr>
    <tr><td>Alderman</td><td>Jeffrey Rupp</td><td><a href="mailto:jeff@starkville.example">jeff@starkville.example</a></td><td>662-555-0104</td></tr>
    <tr><td>Alderman</td><td>Mike Brooks</td><td><a href="mailto:mike@starkville.example">mike@starkville.example</a></td><td>662-555-0105</td></tr>
    <tr><td>City Clerk</td><td>Lesa Hardin</td><td><a href="mailto:clerk@starkville.example">clerk@starkville.example</a></td><td>662-555-0106</td></tr>
    <tr><td>Chief of Police</td><td>Mark Ballard</td><td><a href="mailto:police@starkville.example">police@starkville.example</a></td><td>662-555-0107</td></tr>
    <tr><td>City Attorney</td><td>Chris Latimer</td><td><a href="mailto:attorney@starkville.example">attorney@starkville.example</a></td><td>662-555-0108</td></tr>
  </table>
</body></html>`;

const STALE_TOWN_HTML = `<!doctype html><html><body>
  <h1>Town of Oldtown</h1>
  <div>Next Election Date: 06/2025</div>
  <table class="ContactsTable">
    <tr><td>Mayor</td><td>Former Mayor</td></tr>
    <tr><td>Alderman</td><td>Former One</td></tr>
    <tr><td>Alderman</td><td>Former Two</td></tr>
    <tr><td>Alderman</td><td>Former Three</td></tr>
  </table>
</body></html>`;

const VICKSBURG_HTML = `<!doctype html><html><body>
  <h1>City of Vicksburg</h1>
  <div>County: Warren | Next Election: June 2029</div>
  <table id="ctl00_ContactsTable">
    <tr><th>Name</th><th>Position</th></tr>
    <tr><td>George Flaggs Jr.</td><td>Mayor</td></tr>
    <tr><td>Alex Monsour</td><td>Commissioner</td></tr>
    <tr><td>Michael Mayfield</td><td>Commissioner</td></tr>
    <tr><td>Walter Osborne</td><td>City Clerk</td></tr>
  </table>
</body></html>`;

describe('Mississippi Municipal League town pages reader', () => {
  it('builds canonical MML URL slugs and extracts unique municipality links from the index', () => {
    expect(mmlMunicipalitySlug('City of Starkville')).toBe('Starkville');
    expect(mmlMunicipalitySlug('City of Bay St. Louis')).toBe('Bay-St-Louis');
    expect(mmlMunicipalitySlug("D'Iberville")).toBe('DIberville');
    expect(mmlMunicipalityUrl('Bay St. Louis')).toBe(
      'https://www.mmlonline.com/members/municipalities/Bay-St-Louis',
    );
    expect(extractMmlMunicipalityUrls(INDEX_HTML)).toEqual([
      'https://www.mmlonline.com/members/municipalities/Bay-St-Louis',
      'https://www.mmlonline.com/members/municipalities/Oldtown',
      'https://www.mmlonline.com/members/municipalities/Starkville',
      'https://www.mmlonline.com/members/municipalities/Vicksburg',
    ]);
  });

  it('parses Next Election dates and flags past election dates accurately', () => {
    const june2025 = parseMmlNextElectionDate('06/2025');
    expect(june2025).toEqual({ raw: '06/2025', year: 2025, month: 6, day: null, iso: '2025-06' });
    expect(june2025 !== null && isNextElectionPast(june2025, '2026-12-26')).toBe(true);

    const june2029 = parseMmlNextElectionDate('06/2029');
    expect(june2029).toEqual({ raw: '06/2029', year: 2029, month: 6, day: null, iso: '2029-06' });
    expect(june2029 !== null && isNextElectionPast(june2029, '2026-12-26')).toBe(false);

    const exactPast = parseMmlNextElectionDate('06/03/2025');
    expect(exactPast?.iso).toBe('2025-06-03');
    expect(exactPast !== null && isNextElectionPast(exactPast, '2026-12-26')).toBe(true);

    const monthName = parseMmlNextElectionDate('June 5, 2029');
    expect(monthName?.iso).toBe('2029-06-05');
    expect(monthName !== null && isNextElectionPast(monthName, '2026-12-26')).toBe(false);
  });

  it('extracts elected Mayor and board rows, drops clerks/police/staff and all PII, and holds stale Next Election pages', () => {
    const starkville = parseMsMmlTownPageHtml(STARKVILLE_HTML, {
      sourceUrl: 'https://www.mmlonline.com/members/municipalities/Starkville',
      readOn: '2026-12-26',
    });
    expect(starkville).not.toBeNull();
    expect(starkville?.heldStale).toBe(false);
    expect(
      starkville?.rows.map((r) => [
        r.unit.name,
        r.unit.county,
        r.officeTitle,
        r.bodyName,
        r.role,
        r.holder?.full,
        r.electionMonth,
        r.electionYears,
      ]),
    ).toEqual([
      ['Starkville', 'Oktibbeha', 'Mayor', null, null, 'Lynn Spruill', 6, [2029]],
      ['Starkville', 'Oktibbeha', 'Alderman', 'Board of Aldermen', null, 'Jeffrey Rupp', 6, [2029]],
      ['Starkville', 'Oktibbeha', 'Alderman', 'Board of Aldermen', null, 'Kim Moreland', 6, [2029]],
      ['Starkville', 'Oktibbeha', 'Alderman', 'Board of Aldermen', null, 'Mike Brooks', 6, [2029]],
      [
        'Starkville',
        'Oktibbeha',
        'Alderman',
        'Board of Aldermen',
        'Vice Mayor',
        'Roy Perkins',
        6,
        [2029],
      ],
    ]);

    const serialized = JSON.stringify(starkville?.rows);
    expect(serialized).not.toContain('662-555');
    expect(serialized).not.toContain('@starkville.example');
    expect(serialized).not.toContain('110 West Main');
    expect(serialized).not.toContain('Lesa Hardin');
    expect(serialized).not.toContain('Mark Ballard');
    expect(serialized).not.toContain('Chris Latimer');

    // Past Next Election Date (06/2025) MUST hold the entire page and seat nobody.
    const stale = parseMsMmlTownPageHtml(STALE_TOWN_HTML, {
      sourceUrl: 'https://www.mmlonline.com/members/municipalities/Oldtown',
      readOn: '2026-12-26',
    });
    expect(stale?.heldStale).toBe(true);
    expect(stale?.rows).toHaveLength(0);
    expect(stale?.unread).toEqual(['MS Oldtown: held stale Next Election 2025-06']);

    // Supports (Name, Position) header order and commission-form boards (e.g. Vicksburg).
    const vicksburg = parseMsMmlTownPageHtml(VICKSBURG_HTML, {
      sourceUrl: 'https://www.mmlonline.com/members/municipalities/Vicksburg',
      readOn: '2026-12-26',
    });
    expect(vicksburg?.rows.map((r) => [r.officeTitle, r.bodyName, r.holder?.full])).toEqual([
      ['Mayor', null, 'George Flaggs Jr.'],
      ['Commissioner', 'Board of Commissioners', 'Alex Monsour'],
      ['Commissioner', 'Board of Commissioners', 'Michael Mayfield'],
    ]);
    expect(JSON.stringify(vicksburg?.rows)).not.toContain('Walter Osborne');
  });

  it('streams the index and town pages strictly in memory and skips stale pages cleanly', async () => {
    const bucket = createMemoryBucket();
    const pages: Record<string, string> = {
      [MS_MML_INDEX_URL]: INDEX_HTML,
      'https://www.mmlonline.com/members/municipalities/Starkville': STARKVILLE_HTML,
      'https://www.mmlonline.com/members/municipalities/Oldtown': STALE_TOWN_HTML,
      'https://www.mmlonline.com/members/municipalities/Vicksburg': VICKSBURG_HTML,
    };

    const fetcher: Fetcher = {
      ...fakeFetcher(bucket, {}),
      async stream(req, consume) {
        expect(req.transientStream).toBe(true);
        const html = pages[req.url];
        if (html === undefined) {
          return { kind: 'error', status: 404, reason: 'http_status' };
        }
        const bytes = Buffer.from(html, 'utf8');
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
          finalUrl: req.url,
          status: 200,
          bytes: bytes.length,
          aborted: false,
        };
      },
    };

    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-26T12:00:00Z') });
    const res = await readMsMmlTownPages(ctx);
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;

    expect(res.directory).toBe(MS_MML_TOWN_PAGES.key);
    expect(res.rows).toHaveLength(8);
    expect(res.rows.some((r) => r.unit.name === 'Oldtown')).toBe(false);
    expect(res.unreadLines).toContain('MS Oldtown: held stale Next Election 2025-06');
    expect(res.failed).toEqual(['https://www.mmlonline.com/members/municipalities/Bay-St-Louis']);
  });

  it('logs a health alarm when more than 5 percent of pages fail or have fewer than 4 names', async () => {
    const bucket = createMemoryBucket();
    const urls = Array.from(
      { length: 20 },
      (_, idx) => `https://www.mmlonline.com/members/municipalities/Town-${String(idx + 1)}`,
    );
    const warnings: string[] = [];

    const fetcher: Fetcher = {
      ...fakeFetcher(bucket, {}),
      async stream(req, consume) {
        if (req.url.endsWith('/Town-19') || req.url.endsWith('/Town-20')) {
          return { kind: 'error', status: 500, reason: 'http_status' };
        }
        const bytes = Buffer.from(STARKVILLE_HTML, 'utf8');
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
          finalUrl: req.url,
          status: 200,
          bytes: bytes.length,
          aborted: false,
        };
      },
    };

    const baseCtx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-26T12:00:00Z') });
    const ctx = {
      ...baseCtx,
      log: {
        ...baseCtx.log,
        warn: (event: string) => {
          warnings.push(event);
        },
      },
    };
    const res = await readMsMmlTownPages(ctx, { urls });
    expect(res.kind).toBe('ok');
    expect(warnings).toContain('ms_mml.page_health_alarm');
  });
});
