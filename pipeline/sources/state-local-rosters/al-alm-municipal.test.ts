import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  AL_ALM_DIRECTORY_URL,
  AL_ALM_MUNICIPAL,
  AL_ALM_ROSTER_URL,
  extractAlmRosterIds,
  parseAlmIndexForm,
  parseAlmProfileRosterHtml,
  readAlAlmMunicipal,
} from './al-alm-municipal.ts';

const INDEX_HTML = `<!doctype html><html><body>
  <form method="post">
    <input type="hidden" name="__VIEWSTATE" value="VS_ALM_1" />
    <input type="hidden" name="__EVENTVALIDATION" value="EV_ALM_1" />
    <a href="javascript:__doPostBack('ctl00$TemplateBody$ShowAll','')">Show All</a>
    <a href="ORGpublicProfileRoster.aspx?ID=101">Fairhope</a>
  </form>
</body></html>`;

const INDEX_ALL_HTML = `<!doctype html><html><body>
  <a href="ORGpublicProfileRoster.aspx?ID=101">Fairhope</a>
  <a href="ORGpublicProfileRoster.aspx?ID=102">Huntsville</a>
  <a href="ORGpublicProfileRoster.aspx?ID=103">Oversized Town</a>
</body></html>`;

const FAIRHOPE_HTML = `<!doctype html><html><body>
  <h1>City of Fairhope</h1>
  <div>County: Baldwin County | Phone: 251-555-0100 | Email: clerk@fairhope.example</div>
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

const OVERSIZED_HTML = `<!doctype html><html><body>
  <h1>Town of Smallville</h1>
  <table>
    <tr><td>Mayor</td><td>Alice Walker</td></tr>
    <tr><td>Councilmember</td><td>Bob One</td></tr>
    <tr><td>Councilmember</td><td>Carol Two</td></tr>
    <tr><td>Councilmember</td><td>Dan Three</td></tr>
    <tr><td>Councilmember</td><td>Eve Four</td></tr>
    <tr><td>Councilmember</td><td>Frank Five</td></tr>
    <tr><td>Councilmember</td><td>Grace Six</td></tr>
  </table>
</body></html>`;

describe('Alabama League of Municipalities directory reader', () => {
  it('extracts ShowAll postback target and numeric roster IDs', () => {
    const form = parseAlmIndexForm(INDEX_HTML);
    expect(form.showAllTarget).toBe('ctl00$TemplateBody$ShowAll');
    expect(form.rosterIds).toEqual(['101']);
    expect(extractAlmRosterIds(INDEX_ALL_HTML)).toEqual(['101', '102', '103']);
  });

  it('keeps only Mayor and Councilmember, stops before Legislators, strips PII, skips Huntsville, and holds 6-member small town councils', () => {
    const fairhope = parseAlmProfileRosterHtml(FAIRHOPE_HTML, {
      sourceUrl: `${AL_ALM_ROSTER_URL}?ID=101`,
      readOn: '2026-12-24',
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
    expect(serialized).not.toContain('Lisa Hanks');
    expect(serialized).not.toContain('Marcus McDowell');
    expect(serialized).not.toContain('Stale Legislator');

    const huntsville = parseAlmProfileRosterHtml(HUNTSVILLE_HTML, {
      sourceUrl: `${AL_ALM_ROSTER_URL}?ID=102`,
      readOn: '2026-12-24',
    });
    expect(huntsville?.rows).toHaveLength(0);

    // 6 councilmembers in a small town exceeds the Ala. Code 11-43-2 cap of 5: mayor stays, council is held.
    const oversized = parseAlmProfileRosterHtml(OVERSIZED_HTML, {
      sourceUrl: `${AL_ALM_ROSTER_URL}?ID=103`,
      readOn: '2026-12-24',
    });
    expect(oversized?.rows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['Mayor', 'Alice Walker'],
    ]);
    expect(oversized?.unread.some((u) => u.includes('held oversized council'))).toBe(true);
  });

  it('streams GET index, POST ShowAll, and per-municipality roster pages with transientStream: true', async () => {
    const bucket = createMemoryBucket();
    const seen: { method: string; url: string; body: string }[] = [];
    const fetcher: Fetcher = {
      ...fakeFetcher(bucket, {}),
      async stream(req, consume) {
        expect(req.transientStream).toBe(true);
        const method = req.method ?? 'GET';
        const body = req.body ? Buffer.from(req.body).toString('utf8') : '';
        seen.push({ method, url: req.url, body });

        let html = '';
        if (req.url === AL_ALM_DIRECTORY_URL && method === 'GET') html = INDEX_HTML;
        else if (req.url === AL_ALM_DIRECTORY_URL && method === 'POST') html = INDEX_ALL_HTML;
        else if (req.url.endsWith('ID=101')) html = FAIRHOPE_HTML;
        else if (req.url.endsWith('ID=102')) html = HUNTSVILLE_HTML;
        else if (req.url.endsWith('ID=103')) html = OVERSIZED_HTML;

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

    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-24T12:00:00Z') });
    const res = await readAlAlmMunicipal(ctx);
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;

    expect(res.directory).toBe(AL_ALM_MUNICIPAL.key);
    expect(seen[0]?.method).toBe('GET');
    expect(seen[1]?.method).toBe('POST');
    expect(seen[1]?.body).toContain('ShowAll');
    expect(res.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Fairhope', 'Mayor', 'Sherry Sullivan'],
      ['Fairhope', 'Council Member', 'Corey Martin'],
      ['Fairhope', 'Council Member', 'Jack Burrell'],
      ['Fairhope', 'Council Member', 'Jimmy Conyers'],
      ['Smallville', 'Mayor', 'Alice Walker'],
    ]);
  });
});
