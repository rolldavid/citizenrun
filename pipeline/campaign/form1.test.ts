import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { FecCommittee } from '../filings/adapters/fec/committees.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { repoRoot } from '../lib/paths.ts';
import { loadFecMapping } from '../sources/fec-raw/mapping.ts';
import { RSS_ALL_URL } from '../sources/fec/rss.ts';
import { filingsRunContext, memoryBucket } from '../testing/filings.ts';
import { fakeFetcher } from './__fixtures__/zz-fake-fetcher.ts';
import { candidateState, form1Links, readForm1Website } from './form1.ts';
import type { Form1IndexRow } from './form1.ts';

const MAPPING = loadFecMapping(repoRoot());
const FIXTURES = join(repoRoot(), 'pipeline', 'sources', 'fec-raw', '__fixtures__');
// A redacted Form 1 amendment: its addresses, names and phones are the fixture's replacements.
const FORM1 = readFileSync(join(FIXTURES, 'C00441949_1892580.redacted.fec'));
const NOT_FORM1 = readFileSync(join(FIXTURES, 'C00000935_2040810.redacted.fec'));
const COMMITTEE = 'C00441949';
const FILE_NUMBER = 1892580;
const NOW = '2026-12-09T04:00:00.000Z';

function rss(items: readonly { committee: string; fileNumber: number; form: string }[]): string {
  const item = (i: (typeof items)[number]) => `
    <item>
      <title>New filing by FIXTURE COMMITTEE</title>
      <link>http://docquery.fec.gov/dcdev/posted/${String(i.fileNumber)}.fec</link>
      <description>&lt;p&gt;Fixture&lt;/p&gt;*********CommitteeId: ${i.committee} | FilingId: ${String(i.fileNumber)} | FormType: ${i.form} | CoverageFrom:  | CoverageThrough:  | ReportType: *********</description>
      <pubDate>Mon, 07 Dec 2026 19:51:23 GMT</pubDate>
      <dc:date>2026-12-07T19:51:23Z</dc:date>
    </item>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss xmlns:dc="http://purl.org/dc/elements/1.1/" version="2.0"><channel><title>Fixture feed</title>${items.map(item).join('')}
</channel></rss>`;
}

const COMMITTEES: readonly FecCommittee[] = [
  {
    committee_id: COMMITTEE,
    candidate_id: 'H6VA99001',
    designation: 'P',
    committee_type: 'H',
    first_seen_at: NOW,
  },
  {
    committee_id: 'C99999901',
    candidate_id: 'H6TX99001',
    designation: 'P',
    committee_type: 'H',
    first_seen_at: NOW,
  },
];

function setup(feed: string) {
  const bucket = memoryBucket();
  const fetcher = fakeFetcher(bucket, {
    [RSS_ALL_URL]: { status: 200, body: feed, contentType: 'application/rss+xml' },
  });
  const ctx = { ...filingsRunContext({ bucket, now: NOW }), fetcher };
  return { bucket, fetcher, ctx };
}

describe('readForm1Website', () => {
  it('gives the fixture Form 1 its committee and website, and nothing of its addresses', () => {
    const read = readForm1Website(FORM1, MAPPING);
    expect(read).toEqual({ kind: 'ok', committeeId: COMMITTEE, website: 'www.jstreetpac.org' });
    const text = JSON.stringify(read);
    for (const absent of ['Fixture St', 'Testville', '00000', 'Person', 'Treasurer', 'Bank']) {
      expect(text).not.toContain(absent);
    }
  });

  it('gives no website for a filing that is not a Form 1', () => {
    expect(readForm1Website(NOT_FORM1, MAPPING)).toEqual({ kind: 'error', reason: 'not_form1' });
    expect(readForm1Website(new Uint8Array(), MAPPING)).toEqual({
      kind: 'error',
      reason: 'malformed_line',
    });
  });

  it('reads the state of a candidate id', () => {
    expect(candidateState('H8TX07181')).toBe('TX');
    expect(candidateState('S8PA00403')).toBe('PA');
  });
});

describe('form1Links', () => {
  it("reads the feed's newest Form 1 of the state's committees, keys it to the member, and deletes the posted file", async () => {
    const { bucket, fetcher, ctx } = setup(
      rss([{ committee: COMMITTEE, fileNumber: FILE_NUMBER, form: 'F1A' }]),
    );
    const raw = bucketKeys.rawFecFiling(COMMITTEE, FILE_NUMBER);
    await bucket.putBytes(raw, FORM1, 'application/octet-stream');
    const result = await form1Links(ctx, {
      state: 'VA',
      mapping: MAPPING,
      committees: COMMITTEES,
      personKeys: new Map([['H6VA99001', 'bioguide:Z999901']]),
      filingKeys: new Map(),
      index: new Map(),
    });
    expect(result.links).toEqual([
      {
        subjectKey: 'bioguide:Z999901',
        kind: 'website',
        url: 'https://www.jstreetpac.org/',
        sourceKind: 'fec_form1',
        sourceUrl: 'https://docquery.fec.gov/dcdev/posted/1892580.fec',
        quote: 'www.jstreetpac.org',
        checkedAt: NOW,
      },
    ]);
    expect(result.index).toEqual([
      {
        committee_id: COMMITTEE,
        file_number: FILE_NUMBER,
        filed_on: expect.any(String) as string,
        website_url: 'https://www.jstreetpac.org/',
        website_text: 'www.jstreetpac.org',
        read_at: NOW,
      },
    ]);
    expect(result.counts).toMatchObject({ committees: 1, read: 1, with_website: 1 });
    expect(await bucket.getBytes(raw)).toBeNull();
    expect(fetcher.requests.map((r) => r.url)).toEqual([RSS_ALL_URL]);
  });

  it('keeps an indexed Form 1 without reading it again, and falls back to the FEC filing key', async () => {
    const { fetcher, ctx } = setup(rss([]));
    const indexed: Form1IndexRow = {
      committee_id: COMMITTEE,
      file_number: FILE_NUMBER,
      filed_on: null,
      website_url: 'https://www.jstreetpac.org/',
      website_text: 'www.jstreetpac.org',
      read_at: '2026-12-01T04:00:00.000Z',
    };
    const key = 'VA|fec|2026-06-16|H|VA|99|FIXTURE, CANDIDATE';
    const result = await form1Links(ctx, {
      state: 'VA',
      mapping: MAPPING,
      committees: COMMITTEES,
      personKeys: new Map(),
      filingKeys: new Map([['H6VA99001', key]]),
      index: new Map([[COMMITTEE, indexed]]),
    });
    expect(result.links.map((l) => [l.subjectKey, l.checkedAt])).toEqual([
      [`filing:${key}`, '2026-12-01T04:00:00.000Z'],
    ]);
    expect(result.index).toEqual([indexed]);
    expect(fetcher.requests.map((r) => r.url)).toEqual([RSS_ALL_URL]);
  });

  it('counts a committee with no known Form 1 and one with no subject, and gives no link for them', async () => {
    const { bucket, ctx } = setup(
      rss([{ committee: COMMITTEE, fileNumber: FILE_NUMBER, form: 'F1N' }]),
    );
    await bucket.putBytes(
      bucketKeys.rawFecFiling(COMMITTEE, FILE_NUMBER),
      FORM1,
      'application/octet-stream',
    );
    const va = await form1Links(ctx, {
      state: 'VA',
      mapping: MAPPING,
      committees: COMMITTEES,
      personKeys: new Map(),
      filingKeys: new Map(),
      index: new Map(),
    });
    expect(va.links).toEqual([]);
    expect(va.counts).toMatchObject({ read: 1, with_website: 1, no_subject: 1 });
    const tx = await form1Links(ctx, {
      state: 'TX',
      mapping: MAPPING,
      committees: COMMITTEES,
      personKeys: new Map(),
      filingKeys: new Map(),
      index: new Map(),
    });
    expect(tx.links).toEqual([]);
    expect(tx.counts).toMatchObject({ committees: 1, no_filing_known: 1 });
  });
});
