import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../../../lib/fetch/types.ts';
import { expectNoPersonalData, filingsRunContext, memoryBucket } from '../../../testing/filings.ts';
import {
  MO_SPRINGFIELD_2027_ELECTION_DATE,
  MO_SPRINGFIELD_2027_HOME_URL,
  MO_SPRINGFIELD_2027_SOURCE_ID,
  createMoSpringfield2027,
  discoverSpringfieldFilingNewsUrl,
  parseMoSpringfield2027,
} from './adapter.ts';

const SYNTHETIC_HOME_HTML = `<!doctype html>
<html>
  <body>
    <main>
      <a href="/CivicAlerts.aspx?AID=99001">City Council meeting summary</a>
      <a href="/CivicAlerts.aspx?AID=99002">Four candidates file petitions for April 6, 2027 City Council election</a>
      <a href="https://external-site.example/CivicAlerts.aspx?AID=99999">Candidates file for April 6, 2027 City Council</a>
    </main>
  </body>
</html>`;

const SYNTHETIC_ARTICLE_HTML = `<!doctype html>
<html>
  <body>
    <main>
      <h1>Four candidates file petitions for April 6, 2027 City Council election</h1>
      <p>Posted on December 30, 2026</p>
      <p>Zone 1: Alex Sample, Jordan Example</p>
      <p>General Seat A: Casey Fixture</p>
      <p>Mayor: Morgan Test</p>
      <p>Contact city clerk at clerk@example.gov or (555) 010-1234.</p>
    </main>
  </body>
</html>`;

describe('mo-springfield-2027 filing adapter', () => {
  it('discovers the same-host April 6, 2027 City Council filing news URL from the home page', () => {
    expect(discoverSpringfieldFilingNewsUrl(SYNTHETIC_HOME_HTML)).toBe(
      'https://www.springfieldmo.gov/CivicAlerts.aspx?AID=99002',
    );
    expect(
      discoverSpringfieldFilingNewsUrl(
        '<a href="https://other.example/CivicAlerts.aspx?AID=1">Four candidates file petitions for April 6, 2027 City Council election</a>',
      ),
    ).toBeNull();
  });

  it('parses synthetic Springfield council filing snapshots and strips contact PII', () => {
    const envelope = JSON.stringify({
      version: 1,
      sourceUrl: 'https://www.springfieldmo.gov/CivicAlerts.aspx?AID=99002',
      html: SYNTHETIC_ARTICLE_HTML,
    });
    const parsed = parseMoSpringfield2027(new TextEncoder().encode(envelope));
    expect(parsed.errors).toBe(0);
    expectNoPersonalData(parsed.rows);
    expect(
      parsed.rows.map((r) => [
        r.row.name,
        r.row.office_text,
        r.row.district_text,
        r.row.jurisdiction_text,
        r.row.filed_on,
        r.row.election_date,
        r.row.status,
      ]),
    ).toEqual([
      [
        'Alex Sample',
        'Zone 1',
        'Zone 1',
        'Springfield',
        '2026-12-30',
        MO_SPRINGFIELD_2027_ELECTION_DATE,
        'filed',
      ],
      [
        'Jordan Example',
        'Zone 1',
        'Zone 1',
        'Springfield',
        '2026-12-30',
        MO_SPRINGFIELD_2027_ELECTION_DATE,
        'filed',
      ],
      [
        'Casey Fixture',
        'General Seat A',
        'General Seat A',
        'Springfield',
        '2026-12-30',
        MO_SPRINGFIELD_2027_ELECTION_DATE,
        'filed',
      ],
      [
        'Morgan Test',
        'Mayor',
        null,
        'Springfield',
        '2026-12-30',
        MO_SPRINGFIELD_2027_ELECTION_DATE,
        'filed',
      ],
    ]);
  });

  it('streams the home page, follows the discovered news item, and snapshots it cleanly', async () => {
    const bucket = memoryBucket();
    const seenUrls: string[] = [];
    const fetcher = {
      stream: async (
        req: { url: string },
        consume: (body: Readable) => Promise<'done' | 'abort'>,
      ) => {
        seenUrls.push(req.url);
        const bodyText =
          req.url === MO_SPRINGFIELD_2027_HOME_URL ? SYNTHETIC_HOME_HTML : SYNTHETIC_ARTICLE_HTML;
        const outcome = await consume(Readable.from([Buffer.from(bodyText, 'utf8')]));
        return {
          kind: 'streamed' as const,
          finalUrl: req.url,
          status: 200,
          contentType: 'text/html',
          etag: null,
          lastModified: null,
          aborted: outcome === 'abort',
        };
      },
    } as unknown as Fetcher;

    const adapter = createMoSpringfield2027({ fetcher });
    expect(adapter.id).toBe(MO_SPRINGFIELD_2027_SOURCE_ID);

    const run = filingsRunContext({ bucket, now: '2027-01-02T12:00:00.000Z' });
    const parse = {
      state: 'MO',
      today: '2027-01-02',
      checkedAt: '2027-01-02T12:00:00.000Z',
      jurisdictions: [],
      districts: [],
      offices: [],
      elections: [],
      tracks: [],
      officeholders: [],
    };
    const snapshot = await adapter.fetch({ run, parse, previous: null });
    expect(seenUrls).toEqual([
      MO_SPRINGFIELD_2027_HOME_URL,
      'https://www.springfieldmo.gov/CivicAlerts.aspx?AID=99002',
    ]);
    expect(snapshot).not.toBeNull();
    if (snapshot === null) return;
    const raw = await bucket.getBytes(snapshot.bodyKey);
    expect(raw).not.toBeNull();
    if (raw === null) return;
    const parsed = adapter.parse(raw, parse);
    expect(parsed.rows).toHaveLength(4);
    expectNoPersonalData(parsed.rows);
  });
});
