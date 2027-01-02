import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  DEFAULT_MS_MML_MAX_PAGES,
  MS_MML_INDEX_URL,
  MS_MML_MEMBERS_URL,
  MS_MML_SEED_TOWN_URL,
  MS_MML_TOWN_PAGES,
  buildMmlUrlsFromUnits,
  extractMmlMunicipalityUrls,
  extractMmlSelectMunicipalityUrls,
  isNextElectionPast,
  mergeMsMmlRows,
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
    expect(mmlMunicipalitySlug("D'Iberville city")).toBe('DIberville');
    expect(mmlMunicipalitySlug("D'Lo town")).toBe('DLo');
    expect(mmlMunicipalitySlug('Yazoo City city')).toBe('Yazoo-City');
    expect(mmlMunicipalitySlug('Yazoo City')).toBe('Yazoo-City');
    expect(mmlMunicipalitySlug('French Camp village')).toBe('French-Camp');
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

  it('falls back to the seed town select dropdown when the index returns 500 and /members/ has no links', async () => {
    const bucket = createMemoryBucket();
    const amoryHtml = `<!doctype html><html><body>
      <select id="ddlMunicipality">
        <option value="">Select a Municipality</option>
        <option value="Amory">Amory</option>
        <option value="D'Iberville">D'Iberville</option>
        <option value="D'Lo">D'Lo</option>
      </select>
      <h1>City of Amory</h1>
      <div>County: Monroe | Next Election Date: 06/2029</div>
      <table class="ContactsTable">
        <tr><th>Title</th><th>Name</th></tr>
        <tr><td>Mayor</td><td>Alex Sample</td></tr>
        <tr><td>Alderman Ward 1</td><td>Morgan Example</td></tr>
        <tr><td>Alderman Ward 2</td><td>Jordan Fixture</td></tr>
        <tr><td>City Clerk</td><td>Ignored Staff</td></tr>
      </table>
    </body></html>`;
    const dibervilleHtml = `<!doctype html><html><body>
      <h1>City of D'Iberville</h1>
      <div>County: Harrison | Next Election Date: 06/2029</div>
      <table class="ContactsTable">
        <tr><th>Title</th><th>Name</th></tr>
        <tr><td>Mayor</td><td>Casey Placeholder</td></tr>
        <tr><td>Council Member Ward 1</td><td>Taylor Synthetic</td></tr>
      </table>
    </body></html>`;
    const dloHtml = `<!doctype html><html><body>
      <h1>Town of D'Lo</h1>
      <div>County: Simpson | Next Election Date: 06/2029</div>
      <table class="ContactsTable">
        <tr><th>Title</th><th>Name</th></tr>
        <tr><td>Mayor</td><td>Riley Mock</td></tr>
        <tr><td>Alderman</td><td>Quinn Demo</td></tr>
      </table>
    </body></html>`;

    expect(extractMmlSelectMunicipalityUrls(amoryHtml)).toEqual([
      'https://www.mmlonline.com/members/municipalities/Amory',
      'https://www.mmlonline.com/members/municipalities/DIberville',
      'https://www.mmlonline.com/members/municipalities/DLo',
    ]);

    const requested: string[] = [];
    const pages: Record<string, string> = {
      [MS_MML_MEMBERS_URL]: '<!doctype html><html><body><p>Member Services</p></body></html>',
      [MS_MML_SEED_TOWN_URL]: amoryHtml,
      'https://www.mmlonline.com/members/municipalities/DIberville': dibervilleHtml,
      'https://www.mmlonline.com/members/municipalities/DLo': dloHtml,
    };

    const fetcher: Fetcher = {
      ...fakeFetcher(bucket, {}),
      async stream(req, consume) {
        requested.push(req.url);
        if (req.url === MS_MML_INDEX_URL) {
          return { kind: 'error', status: 500, reason: 'http_status' };
        }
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

    // Amory was fetched once as the seed page and reused without a duplicate HTTP request.
    expect(requested.filter((u) => u === MS_MML_SEED_TOWN_URL)).toHaveLength(1);
    expect(res.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Amory', 'Mayor', 'Alex Sample'],
      ['Amory', 'Alderman', 'Jordan Fixture'],
      ['Amory', 'Alderman', 'Morgan Example'],
      ["D'Iberville", 'Mayor', 'Casey Placeholder'],
      ["D'Iberville", 'Council Member', 'Taylor Synthetic'],
      ["D'Lo", 'Mayor', 'Riley Mock'],
      ["D'Lo", 'Alderman', 'Quinn Demo'],
    ]);
  });

  it('falls back to MS city units via mmlMunicipalityUrl when index, /members/, and seed dropdown all fail', async () => {
    const bucket = createMemoryBucket();
    const units = [
      { state: 'MS', kind: 'city' as const, name: "D'Iberville city" },
      { state: 'MS', kind: 'city' as const, name: 'Yazoo City city' },
      { state: 'MS', kind: 'county' as const, name: 'Harrison County' },
      { state: 'AL', kind: 'city' as const, name: 'Mobile city' },
    ];
    expect(buildMmlUrlsFromUnits(units)).toEqual([
      'https://www.mmlonline.com/members/municipalities/DIberville',
      'https://www.mmlonline.com/members/municipalities/Yazoo-City',
    ]);

    const pages: Record<string, string> = {
      'https://www.mmlonline.com/members/municipalities/DIberville': `<!doctype html><html><body>
        <h1>City of D'Iberville</h1>
        <div>Next Election Date: 06/2029</div>
        <table class="ContactsTable">
          <tr><td>Mayor</td><td>Avery Sample</td></tr>
          <tr><td>Council Member</td><td>Blake Example</td></tr>
        </table>
      </body></html>`,
      'https://www.mmlonline.com/members/municipalities/Yazoo-City': `<!doctype html><html><body>
        <h1>City of Yazoo City</h1>
        <div>Next Election Date: 06/2029</div>
        <table class="ContactsTable">
          <tr><td>Mayor</td><td>Drew Fixture</td></tr>
          <tr><td>Alderman</td><td>Robin Placeholder</td></tr>
        </table>
      </body></html>`,
    };

    const fetcher: Fetcher = {
      ...fakeFetcher(bucket, {}),
      async stream(req, consume) {
        if (
          req.url === MS_MML_INDEX_URL ||
          req.url === MS_MML_MEMBERS_URL ||
          req.url === MS_MML_SEED_TOWN_URL
        ) {
          return { kind: 'error', status: 500, reason: 'http_status' };
        }
        const html = pages[req.url];
        if (html === undefined) return { kind: 'error', status: 404, reason: 'http_status' };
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
    const res = await readMsMmlTownPages(ctx, { units });
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ["D'Iberville", 'Mayor', 'Avery Sample'],
      ["D'Iberville", 'Council Member', 'Blake Example'],
      ['Yazoo City', 'Mayor', 'Drew Fixture'],
      ['Yazoo City', 'Alderman', 'Robin Placeholder'],
    ]);
  });

  it('stops immediately on 403 or 429 from the index page without attempting fallbacks', async () => {
    for (const status of [403, 429] as const) {
      const bucket = createMemoryBucket();
      const requested: string[] = [];
      const fetcher: Fetcher = {
        ...fakeFetcher(bucket, {}),
        stream(req) {
          requested.push(req.url);
          return Promise.resolve({ kind: 'error', status, reason: 'http_status' });
        },
      };
      const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-26T12:00:00Z') });
      const res = await readMsMmlTownPages(ctx, {
        units: [{ state: 'MS', kind: 'city', name: 'Amory city' }],
      });
      expect(res.kind, String(status)).toBe('refused');
      expect(requested, String(status)).toEqual([MS_MML_INDEX_URL]);
    }
  });

  it('rotates nightly Mississippi MML slices and merges prior rows without dropping unvisited towns', async () => {
    expect(DEFAULT_MS_MML_MAX_PAGES).toBe(60);
    const bucket = createMemoryBucket();
    const cedarUrl = 'https://www.mmlonline.com/members/municipalities/Cedarville';
    const oakUrl = 'https://www.mmlonline.com/members/municipalities/Oakwood';
    const pineUrl = 'https://www.mmlonline.com/members/municipalities/Pinehurst';
    const urls = [cedarUrl, oakUrl, pineUrl];
    const makeTown = (name: string, mayor: string) => `<!doctype html><html><body>
      <h1>City of ${name}</h1>
      <div>Next Election Date: 06/2029</div>
      <table class="ContactsTable"><tr><td>Mayor</td><td>${mayor}</td></tr></table>
    </body></html>`;
    const pages: Record<string, string> = {
      [cedarUrl]: makeTown('Cedarville', 'Avery Vance'),
      [oakUrl]: makeTown('Oakwood', 'Elena Brooks'),
      [pineUrl]: makeTown('Pinehurst', 'Nadia Okafor'),
    };
    const fetcher: Fetcher = {
      ...fakeFetcher(bucket, {}),
      async stream(req, consume) {
        const html = pages[req.url] ?? '';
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

    const night1 = await readMsMmlTownPages(
      fixtureContext({ bucket, fetcher, now: new Date('2026-12-30T12:00:00Z') }),
      { urls, maxPages: 2, rotateByDay: true },
    );
    expect(night1.kind).toBe('ok');
    if (night1.kind !== 'ok') return;
    expect(night1.rows).toHaveLength(2);

    const night2 = await readMsMmlTownPages(
      fixtureContext({ bucket, fetcher, now: new Date('2026-12-31T12:00:00Z') }),
      { urls, maxPages: 2, rotateByDay: true, priorRows: night1.rows },
    );
    expect(night2.kind).toBe('ok');
    if (night2.kind !== 'ok') return;
    expect(night2.rows.map((r) => r.holder?.full).sort()).toEqual([
      'Avery Vance',
      'Elena Brooks',
      'Nadia Okafor',
    ]);
    expect(mergeMsMmlRows(night1.rows, [])).toHaveLength(2);
  });
});
