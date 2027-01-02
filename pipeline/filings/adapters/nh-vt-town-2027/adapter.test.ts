import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../../../lib/fetch/types.ts';
import type { NhVtTownWatchTarget } from '../../../sources/nh-vt-town-candidates.ts';
import { expectNoPersonalData, filingsRunContext, memoryBucket } from '../../../testing/filings.ts';
import { loadTableAdapterConfigs } from '../table/config.ts';
import { parseTable } from '../table/parse.ts';
import {
  NH_TOWN_FILINGS_2027_ELECTION_DATE,
  VT_TOWN_FILINGS_2027_ELECTION_DATE,
  createNhTownFilings2027,
  createVtTownFilings2027,
} from './adapter.ts';

const SYNTHETIC_NH_HTML = `<!doctype html>
<html>
  <body>
    <h1>2027 Town Election Candidates</h1>
    <table>
      <tr><th>Office</th><th>Term</th><th>Openings</th><th>Candidates</th></tr>
      <tr><td>Select Board</td><td>3-Year Term</td><td>Vote for 1</td><td>Alex Sample, Jordan Example</td></tr>
      <tr><td>Select Board</td><td>1-Year Unexpired Term</td><td>Vote for 1</td><td>Casey Fixture</td></tr>
      <tr><td>School Board</td><td>3-Year Term</td><td>Vote for 2</td><td>Morgan Test</td></tr>
    </table>
    <p>Contact: clerk@example.gov | (555) 010-4321 | 100 Town Hall Road</p>
  </body>
</html>`;

const SYNTHETIC_VT_HTML = `<!doctype html>
<html>
  <body>
    <h1>Town Meeting Day Sample Ballot</h1>
    <h2>Selectboard (3 Year Term) - Vote for 1</h2>
    <ul>
      <li>Riley Sample</li>
      <li>Avery Example</li>
    </ul>
    <h2>Town Moderator (1 Year Term) - Elected from the floor</h2>
    <p>Nominated from the floor</p>
    <p>15 Main Street, Hardwick VT — phone (555) 010-7777</p>
  </body>
</html>`;

function mockStreamFetcher(html: string): Fetcher {
  return {
    stream: async (
      req: { url: string },
      consume: (body: Readable) => Promise<'done' | 'abort'>,
    ) => {
      const outcome = await consume(Readable.from([Buffer.from(html, 'utf8')]));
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
}

describe('nh-vt-town-2027 filing adapters', () => {
  it('streams NH town pages, strips PII before snapshotting, and preserves distinct term lengths', async () => {
    const bucket = memoryBucket();
    const targets: readonly NhVtTownWatchTarget[] = [
      {
        state: 'NH',
        registryKey: 'nh-derry-town-clerk',
        townName: 'Derry town',
        url: 'https://derrynh.gov/858/Candidates-for-the-2027-Town-Election',
        kind: 'html',
        filingOpens: '2027-01-20',
        filingCloses: '2027-01-29',
        electionDate: NH_TOWN_FILINGS_2027_ELECTION_DATE,
      },
    ];
    const adapter = createNhTownFilings2027({
      fetcher: mockStreamFetcher(SYNTHETIC_NH_HTML),
      targets,
    });
    const run = filingsRunContext({ bucket, now: '2027-01-22T12:00:00.000Z' });
    const parse = {
      state: 'NH',
      today: '2027-01-22',
      checkedAt: '2027-01-22T12:00:00.000Z',
      jurisdictions: [],
      districts: [],
      offices: [],
      elections: [],
      tracks: [],
      officeholders: [],
    };
    const snapshot = await adapter.fetch({ run, parse, previous: null });
    expect(snapshot).not.toBeNull();
    if (snapshot === null) return;
    const raw = await bucket.getBytes(snapshot.bodyKey);
    expect(raw).not.toBeNull();
    if (raw === null) return;
    const snapshotText = new TextDecoder('utf-8').decode(raw);
    // Zero personal contact PII ever reaches the stored snapshot.
    expect(snapshotText).not.toContain('clerk@example.gov');
    expect(snapshotText).not.toContain('555');
    expect(snapshotText).not.toContain('100 Town Hall Road');

    const parsed = adapter.parse(raw, parse);
    expect(parsed.errors).toBe(0);
    expectNoPersonalData(parsed.rows);
    expect(
      parsed.rows.map((r) => [
        r.row.name,
        r.row.office_text,
        r.row.jurisdiction_text,
        r.row.election_date,
      ]),
    ).toEqual([
      ['Alex Sample', 'Select Board (3-Year Term)', 'Derry town', '2027-03-09'],
      ['Jordan Example', 'Select Board (3-Year Term)', 'Derry town', '2027-03-09'],
      ['Casey Fixture', 'Select Board (1-Year Term)', 'Derry town', '2027-03-09'],
      ['Morgan Test', 'School Board (3-Year Term)', 'Derry town', '2027-03-09'],
    ]);
  });

  it('streams VT town sample ballots, skips floor-vote offices, and strips contact PII', async () => {
    const bucket = memoryBucket();
    const targets: readonly NhVtTownWatchTarget[] = [
      {
        state: 'VT',
        registryKey: 'vt-hardwick-town-clerk',
        townName: 'Hardwick town',
        url: 'https://hardwickvt.gov/government/town-clerk/elections/',
        kind: 'html',
        filingOpens: null,
        filingCloses: '2027-01-25',
        electionDate: VT_TOWN_FILINGS_2027_ELECTION_DATE,
      },
    ];
    const adapter = createVtTownFilings2027({
      fetcher: mockStreamFetcher(SYNTHETIC_VT_HTML),
      targets,
    });
    const run = filingsRunContext({ bucket, now: '2027-01-26T12:00:00.000Z' });
    const parse = {
      state: 'VT',
      today: '2027-01-26',
      checkedAt: '2027-01-26T12:00:00.000Z',
      jurisdictions: [],
      districts: [],
      offices: [],
      elections: [],
      tracks: [],
      officeholders: [],
    };
    const snapshot = await adapter.fetch({ run, parse, previous: null });
    expect(snapshot).not.toBeNull();
    if (snapshot === null) return;
    const raw = await bucket.getBytes(snapshot.bodyKey);
    expect(raw).not.toBeNull();
    if (raw === null) return;
    const parsed = adapter.parse(raw, parse);
    expect(parsed.errors).toBe(0);
    expectNoPersonalData(parsed.rows);
    expect(
      parsed.rows.map((r) => [
        r.row.name,
        r.row.office_text,
        r.row.jurisdiction_text,
        r.row.election_date,
      ]),
    ).toEqual([
      ['Riley Sample', 'Selectboard (3-Year Term)', 'Hardwick town', '2027-03-02'],
      ['Avery Example', 'Selectboard (3-Year Term)', 'Hardwick town', '2027-03-02'],
    ]);
  });

  it('loads and parses the spring 2027 MA and PA county/town table adapters with synthetic rows', async () => {
    const configs = await loadTableAdapterConfigs();
    const natick = configs.find((c) => c.source === 'ma-natick-2027');
    const lynnfield = configs.find((c) => c.source === 'ma-lynnfield-2027');
    const chester = configs.find((c) => c.source === 'ma-chester-2027');
    const lycoming = configs.find((c) => c.source === 'pa-lycoming-2027-primary');

    expect(natick).toBeDefined();
    expect(lynnfield).toBeDefined();
    expect(chester).toBeDefined();
    expect(lycoming).toBeDefined();
    if (natick === undefined || lycoming === undefined) return;

    // Parse synthetic Natick HTML with two tables (openings summary table + candidate register).
    const natickHtml = `<!doctype html><html><body>
      <table>
        <tr><th>Office</th><th># of Positions</th><th>Length of Term</th></tr>
        <tr><td>Select Board</td><td>1</td><td>3 years</td></tr>
      </table>
      <table>
        <thead><tr><th>Name</th><th>Office</th><th>Date Pulled</th><th>Certified</th></tr></thead>
        <tbody>
          <tr><td>Alex Sample</td><td>Select Board</td><td>12/10/2026</td><td>12/31/2026</td></tr>
          <tr><td>Jordan Example</td><td>School Committee</td><td>12/15/2026</td><td></td></tr>
        </tbody>
      </table>
    </body></html>`;
    const parsedNatick = parseTable(natick, new TextEncoder().encode(natickHtml), {
      state: 'MA',
      today: '2027-01-02',
      checkedAt: '2027-01-02T12:00:00.000Z',
      jurisdictions: [],
      districts: [],
      offices: [],
      elections: [],
      tracks: [],
      officeholders: [],
    });
    expect(parsedNatick.errors).toBe(0);
    expect(
      parsedNatick.rows.map((r) => [
        r.row.name,
        r.row.office_text,
        r.row.filed_on,
        r.row.election_date,
        r.row.status,
      ]),
    ).toEqual([
      ['Alex Sample', 'Select Board', '2026-12-10', '2027-03-30', 'filed'],
      ['Jordan Example', 'School Committee', '2026-12-15', '2027-03-30', 'filed'],
    ]);

    // Verify Lycoming PA free-list config matches expected 2027 primary PDFs and dates.
    expect(lycoming.opens_on).toBe('2027-02-16');
    expect(lycoming.election).toEqual({ from: 'fixed', date: '2027-05-18', kind: 'primary' });
    expect(lycoming.link_pattern).toBeDefined();
    if (lycoming.link_pattern !== undefined) {
      expect(new RegExp(lycoming.link_pattern, 'iu').test('2027-Primary-Candidate-List.pdf')).toBe(
        true,
      );
    }
  });
});
