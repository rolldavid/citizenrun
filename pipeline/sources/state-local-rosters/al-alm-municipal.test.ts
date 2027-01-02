import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  AL_ALM_DIRECTORY_URL,
  AL_ALM_MUNICIPAL,
  AL_ALM_ROSTER_URL,
  AL_MIN_ROSTER_IDS,
  DEFAULT_AL_ALM_MAX_PROFILES,
  extractAlmDirectoryEntries,
  extractAlmRosterIds,
  isAlmSignInPage,
  mergeAlAlmRows,
  parseAlmIndexForm,
  parseAlmProfileRosterHtml,
  readAlAlmMunicipal,
} from './al-alm-municipal.ts';

const INDEX_HTML = `<!doctype html><html><body>
  <form method="post">
    <input type="hidden" name="__VIEWSTATE" value="VS_ALM_1" />
    <input type="hidden" name="__EVENTVALIDATION" value="EV_ALM_1" />
    <select name="ctl00$TemplateBody$PageSize">
      <option value="20" selected="selected">20</option>
      <option value="500">All</option>
    </select>
    <a href="javascript:__doPostBack('ctl00$TemplateBody$ShowAll','')">Show All</a>
    <a href="ORGpublicProfileRoster.aspx?ID=101">Fairhope</a>
  </form>
</body></html>`;

function buildFullIndexHtml(count: number): string {
  const links: string[] = [
    '<a href="ORGpublicProfileRoster.aspx?ID=101">Fairhope</a>',
    '<a href="ORGpublicProfileRoster.aspx?ID=102">Huntsville</a>',
    '<a href="ORGpublicProfileRoster.aspx?ID=103">Smallville</a>',
    '<a href="ORGpublicProfileRoster.aspx?ID=104">Test Company</a>',
    '<a href="ORGpublicProfileRoster.aspx?ID=105">Fredonia</a>',
    '<a href="ORGpublicProfileRoster.aspx?ID=106">Kilpatrick</a>',
  ];
  for (let i = 107; i < 101 + count; i += 1) {
    links.push(`<a href="ORGpublicProfileRoster.aspx?ID=${String(i)}">Town ${String(i)}</a>`);
  }
  return `<!doctype html><html><body>${links.join('\n')}</body></html>`;
}

const FAIRHOPE_HTML = `<!doctype html><html><body>
  <h1>Alabama League of Municipalities</h1>
  <div class="PanelFieldLeft">County</div><div class="PanelFieldValue">Baldwin</div>
  <div>Phone: 251-555-0100 | Email: clerk@fairhope.example | 161 N Section St</div>
  <table>
    <tr><th>Title</th><th>Name</th><th>Phone</th></tr>
    <tr><td>Mayor</td><td>Hon. Sherry Sullivan</td><td>251-555-0101</td></tr>
    <tr><td>Councilmember, Place 1</td><td>Jack Burrell</td><td>251-555-0102</td></tr>
    <tr><td>Council President, Place 2</td><td>Corey Martin</td><td>251-555-0103</td></tr>
    <tr><td>Mayor Pro Tem, Place 3</td><td>Jimmy Conyers</td><td>251-555-0104</td></tr>
    <tr><td>City Clerk</td><td>Lisa Hanks</td><td>251-555-0105</td></tr>
    <tr><td>City Attorney</td><td>Marcus McDowell</td><td>251-555-0106</td></tr>
  </table>
  <h2>Legislators</h2>
  <table>
    <tr><td>Mayor</td><td>Stale Legislator Row</td></tr>
    <tr><td>Senator</td><td>Chris Elliott</td></tr>
  </table>
</body></html>`;

const HUNTSVILLE_HTML = `<!doctype html><html><body>
  <h1>City of Huntsville</h1>
  <table>
    <tr><td>Mayor</td><td>Tommy Battle</td></tr>
    <tr><td>Councilmember</td><td>Devyn Keith</td></tr>
  </table>
</body></html>`;

const GUNTERSVILLE_OVER_CAP_HTML = `<!doctype html><html><body>
  <h1>City of Guntersville</h1>
  <div>County: Marshall County</div>
  <table>
    <tr><td>Mayor</td><td>Alice Walker</td></tr>
    <tr><td>Councilmember</td><td>Bob One</td></tr>
    <tr><td>Councilmember</td><td>Carol Two</td></tr>
    <tr><td>Councilmember</td><td>Dan Three</td></tr>
    <tr><td>Councilmember</td><td>Eve Four</td></tr>
    <tr><td>Councilmember</td><td>Frank Five</td></tr>
    <tr><td>Councilmember</td><td>Grace Six</td></tr>
    <tr><td>Councilmember</td><td>Henry Seven</td></tr>
  </table>
</body></html>`;

const BIRMINGHAM_HTML = `<!doctype html><html><body>
  <h1>City of Birmingham</h1>
  <div>County: Jefferson County</div>
  <table>
    <tr><td>Mayor</td><td>Randall Woodfin</td></tr>
    <tr><td>Councilmember</td><td>Clinton Woods</td></tr>
    <tr><td>Councilmember</td><td>Hunter Williams</td></tr>
    <tr><td>Councilmember</td><td>Valerie Abbott</td></tr>
    <tr><td>Councilmember</td><td>J.T. Moore</td></tr>
    <tr><td>Councilmember</td><td>Darrell O'Quinn</td></tr>
    <tr><td>Councilmember</td><td>Crystal Smitherman</td></tr>
  </table>
</body></html>`;

const SIGN_IN_HTML = `<!doctype html><html><body>
  <h1>Sign In</h1>
  <form><input type="text" name="user" /><input type="password" name="pass" /></form>
</body></html>`;

describe('Alabama League of Municipalities directory reader', () => {
  it('extracts ShowAll postback target, hidden and select fields, and directory entries', () => {
    const form = parseAlmIndexForm(INDEX_HTML);
    expect(form.showAllTarget).toBe('ctl00$TemplateBody$ShowAll');
    expect(form.hiddenFields['__VIEWSTATE']).toBe('VS_ALM_1');
    expect(form.formFields['ctl00$TemplateBody$PageSize']).toBe('20');
    expect(form.rosterIds).toEqual(['101']);
    expect(form.entries).toEqual([{ id: '101', name: 'Fairhope' }]);

    const fullHtml = buildFullIndexHtml(456);
    expect(extractAlmRosterIds(fullHtml)).toHaveLength(456);
    expect(extractAlmDirectoryEntries(fullHtml).slice(0, 2)).toEqual([
      { id: '101', name: 'Fairhope' },
      { id: '102', name: 'Huntsville' },
    ]);
    expect(isAlmSignInPage(SIGN_IN_HTML)).toBe(true);
    expect(isAlmSignInPage(fullHtml)).toBe(false);
  });

  it('prefers list-row town name, reads County label, strips PII, skips excluded towns, and enforces council caps', () => {
    const fairhope = parseAlmProfileRosterHtml(FAIRHOPE_HTML, {
      sourceUrl: `${AL_ALM_ROSTER_URL}?ID=101`,
      readOn: '2026-12-26',
      municipalityName: 'Fairhope',
    });
    expect(fairhope).not.toBeNull();
    expect(
      fairhope?.rows.map((r) => [
        r.unit.name,
        r.unit.county,
        r.officeTitle,
        r.seat,
        r.role,
        r.holder?.full,
      ]),
    ).toEqual([
      ['Fairhope', 'Baldwin', 'Mayor', null, null, 'Sherry Sullivan'],
      ['Fairhope', 'Baldwin', 'Council Member', 'Place 2', 'Council President', 'Corey Martin'],
      ['Fairhope', 'Baldwin', 'Council Member', 'Place 1', null, 'Jack Burrell'],
      ['Fairhope', 'Baldwin', 'Council Member', 'Place 3', 'Mayor Pro Tem', 'Jimmy Conyers'],
    ]);
    const serialized = JSON.stringify(fairhope?.rows);
    expect(serialized).not.toContain('251-555');
    expect(serialized).not.toContain('clerk@fairhope.example');
    expect(serialized).not.toContain('161 N Section St');
    expect(serialized).not.toContain('Lisa Hanks');
    expect(serialized).not.toContain('Marcus McDowell');
    expect(serialized).not.toContain('Stale Legislator');

    for (const skipped of ['Huntsville', 'Test Company', 'Fredonia', 'Kilpatrick']) {
      const skippedRes = parseAlmProfileRosterHtml(HUNTSVILLE_HTML, {
        sourceUrl: `${AL_ALM_ROSTER_URL}?ID=102`,
        readOn: '2026-12-26',
        municipalityName: skipped,
      });
      expect(skippedRes?.rows, skipped).toHaveLength(0);
    }

    // 7 councilmembers in Guntersville exceeds the Ala. Code 11-43-2 cap of 5: mayor stays, council is held.
    const guntersville = parseAlmProfileRosterHtml(GUNTERSVILLE_OVER_CAP_HTML, {
      sourceUrl: `${AL_ALM_ROSTER_URL}?ID=103`,
      readOn: '2026-12-26',
      municipalityName: 'Guntersville',
    });
    expect(guntersville?.rows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['Mayor', 'Alice Walker'],
    ]);
    expect(guntersville?.unread.some((u) => u.includes('held oversized council'))).toBe(true);

    // Birmingham has a verified 9-seat cap, so 6 printed councilmembers are accepted alongside the mayor.
    const birmingham = parseAlmProfileRosterHtml(BIRMINGHAM_HTML, {
      sourceUrl: `${AL_ALM_ROSTER_URL}?ID=200`,
      readOn: '2026-12-26',
      municipalityName: 'Birmingham',
    });
    expect(birmingham?.rows).toHaveLength(7);
  });

  it('streams GET index + POST ShowAll with anonymousSession and select fields across 456 IDs', async () => {
    const bucket = createMemoryBucket();
    const seen: {
      method: string;
      url: string;
      body: string;
      anonymousSession?: true | undefined;
    }[] = [];
    const indexAll456 = buildFullIndexHtml(456);

    const fetcher: Fetcher = {
      ...fakeFetcher(bucket, {}),
      async stream(req, consume) {
        expect(req.transientStream).toBe(true);
        expect(req.anonymousSession).toBe(true);
        const method = req.method ?? 'GET';
        const body = req.body ? Buffer.from(req.body).toString('utf8') : '';
        seen.push({ method, url: req.url, body, anonymousSession: req.anonymousSession });

        let html = '';
        if (req.url === AL_ALM_DIRECTORY_URL && method === 'GET') html = INDEX_HTML;
        else if (req.url === AL_ALM_DIRECTORY_URL && method === 'POST') html = indexAll456;
        else if (req.url.endsWith('ID=101')) html = FAIRHOPE_HTML;
        else if (req.url.endsWith('ID=103')) html = GUNTERSVILLE_OVER_CAP_HTML;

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
    const res = await readAlAlmMunicipal(ctx, { maxProfiles: 2 });
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;

    expect(res.directory).toBe(AL_ALM_MUNICIPAL.key);
    expect(seen[0]?.method).toBe('GET');
    expect(seen[1]?.method).toBe('POST');
    expect(seen[1]?.body).toContain('ShowAll');
    expect(seen[1]?.body).toContain('PageSize=20');
    // Excluded IDs (102 Huntsville, 104 Test Company, 105 Fredonia, 106 Kilpatrick) are never fetched.
    expect(seen.map((s) => s.url)).toEqual([
      AL_ALM_DIRECTORY_URL,
      AL_ALM_DIRECTORY_URL,
      `${AL_ALM_ROSTER_URL}?ID=101`,
      `${AL_ALM_ROSTER_URL}?ID=103`,
    ]);
    expect(res.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Fairhope', 'Mayor', 'Sherry Sullivan'],
      ['Fairhope', 'Council Member', 'Corey Martin'],
      ['Fairhope', 'Council Member', 'Jack Burrell'],
      ['Fairhope', 'Council Member', 'Jimmy Conyers'],
      ['Smallville', 'Mayor', 'Alice Walker'],
    ]);
  });

  it('fails closed when fewer than 400 municipality IDs come back or ShowAll hits a sign-in page', async () => {
    const bucket = createMemoryBucket();
    const only20Html = buildFullIndexHtml(20);
    let postHtml = only20Html;
    const requestedUrls: string[] = [];

    const fetcher: Fetcher = {
      ...fakeFetcher(bucket, {}),
      async stream(req, consume) {
        requestedUrls.push(req.url);
        const method = req.method ?? 'GET';
        const html = method === 'GET' ? INDEX_HTML : postHtml;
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
    expect(AL_MIN_ROSTER_IDS).toBe(400);

    // 20 IDs (< 400) must fail closed without fetching any profile pages.
    const tooFew = await readAlAlmMunicipal(ctx);
    expect(tooFew).toEqual({
      kind: 'format',
      directory: AL_ALM_MUNICIPAL.key,
      url: AL_ALM_DIRECTORY_URL,
    });
    expect(requestedUrls).toEqual([AL_ALM_DIRECTORY_URL, AL_ALM_DIRECTORY_URL]);

    // Sign-in redirect on ShowAll must also fail closed immediately.
    postHtml = SIGN_IN_HTML;
    requestedUrls.length = 0;
    const signIn = await readAlAlmMunicipal(ctx);
    expect(signIn).toEqual({
      kind: 'format',
      directory: AL_ALM_MUNICIPAL.key,
      url: AL_ALM_DIRECTORY_URL,
    });
    expect(requestedUrls).toEqual([AL_ALM_DIRECTORY_URL, AL_ALM_DIRECTORY_URL]);
  });
});

describe('list box of the Alabama directory form', () => {
  it('sends a drop-down default but no value for a list box with nothing chosen', () => {
    const form = parseAlmIndexForm(`<form>
      <select name="Kind"><option value="">(Any)</option><option value="1">One</option></select>
      <select name="Town" size="4" multiple="multiple">
        <option value="Abbeville">Abbeville</option><option value="Adamsville">Adamsville</option>
      </select>
      <select name="Chosen" size="4" multiple="multiple">
        <option value="A">A</option><option value="B" selected="selected">B</option>
      </select></form>`);
    expect(Object.keys(form.formFields)).toEqual(['Kind', 'Chosen']);
    expect(form.formFields['Chosen']).toBe('B');
  });

  it('rotates nightly Alabama profile slices and merges prior rows without dropping unvisited towns', async () => {
    expect(DEFAULT_AL_ALM_MAX_PROFILES).toBe(80);
    const bucket = createMemoryBucket();
    const indexHtml = `<!doctype html><html><body>
      <a href="ORGpublicProfileRoster.aspx?ID=201">Oakwood</a>
      <a href="ORGpublicProfileRoster.aspx?ID=202">Pinehurst</a>
      <a href="ORGpublicProfileRoster.aspx?ID=203">Cedarbrook</a>
    </body></html>`;
    const makeProfile = (city: string, mayor: string) => `<!doctype html><html><body>
      <h1>City of ${city}</h1>
      <table><tr><td>Mayor</td><td>${mayor}</td></tr></table>
    </body></html>`;
    const profiles: Record<string, string> = {
      [`${AL_ALM_ROSTER_URL}?ID=201`]: makeProfile('Oakwood', 'Avery Vance'),
      [`${AL_ALM_ROSTER_URL}?ID=202`]: makeProfile('Pinehurst', 'Elena Brooks'),
      [`${AL_ALM_ROSTER_URL}?ID=203`]: makeProfile('Cedarbrook', 'Nadia Okafor'),
    };
    const fetcher: Fetcher = {
      ...fakeFetcher(bucket, {}),
      async stream(req, consume) {
        const html = req.url === AL_ALM_DIRECTORY_URL ? indexHtml : (profiles[req.url] ?? '');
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

    const night1 = await readAlAlmMunicipal(
      fixtureContext({ bucket, fetcher, now: new Date('2026-12-30T12:00:00Z') }),
      { minRosterIds: 3, maxProfiles: 2, rotateByDay: true },
    );
    expect(night1.kind).toBe('ok');
    if (night1.kind !== 'ok') return;
    expect(night1.rows).toHaveLength(2);

    const night2 = await readAlAlmMunicipal(
      fixtureContext({ bucket, fetcher, now: new Date('2026-12-31T12:00:00Z') }),
      { minRosterIds: 3, maxProfiles: 2, rotateByDay: true, priorRows: night1.rows },
    );
    expect(night2.kind).toBe('ok');
    if (night2.kind !== 'ok') return;
    expect(night2.rows.map((r) => r.holder?.full).sort()).toEqual([
      'Avery Vance',
      'Elena Brooks',
      'Nadia Okafor',
    ]);
    expect(mergeAlAlmRows(night1.rows, [])).toHaveLength(2);
  });
});
