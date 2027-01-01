import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../../../lib/fetch/types.ts';
import { expectNoPersonalData } from '../../../testing/filings.ts';
import { createMemoryBucket } from '../../../testing/memory-bucket.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type { AdapterContext } from '../../types.ts';
import {
  MO_COUNTY_FILINGS_SCHEMA,
  MO_COUNTY_FILINGS_SOURCES,
  MO_COUNTY_FILINGS_SOURCE_ID,
  encodeMoCountyFilingsSnapshot,
  fetchMoCountyFilings,
  moCountyFilings,
  parseMoCountyFilings,
} from './adapter.ts';
import type { MoCountyFilingSourceSpec } from './adapter.ts';

function makeContext(
  bucket: ReturnType<typeof createMemoryBucket>,
  fetcher: Fetcher,
): AdapterContext {
  return {
    run: {
      bucket,
      now: new Date('2026-12-31T12:00:00.000Z'),
      today: '2026-12-31',
      fetcher,
      log: { info: () => {}, warn: () => {}, error: () => {} },
    },
    parse: {
      state: 'MO',
      today: '2026-12-31',
      checkedAt: '2026-12-31T12:00:00.000Z',
      jurisdictions: [],
      districts: [],
      offices: [],
      elections: [],
      tracks: [],
      officeholders: [],
    },
    previous: null,
  } as unknown as AdapterContext;
}

describe('mo-county-filings registered adapter', () => {
  it('registers metadata and covers Laclede, Jefferson, and companion MO county lists', () => {
    expect(moCountyFilings.id).toBe(MO_COUNTY_FILINGS_SOURCE_ID);
    expect(moCountyFilings.state).toBe('MO');
    expect(moCountyFilings.class).toBe('fragmented');
    expect(moCountyFilings.coversLocalOffices).toBe(true);
    expect(MO_COUNTY_FILINGS_SOURCES.map((s) => s.key)).toEqual(
      expect.arrayContaining(['laclede', 'jefferson', 'boone', 'daviess']),
    );
    expect(MO_COUNTY_FILINGS_SOURCES.find((s) => s.key === 'jefferson')?.containsPii).toBe(true);
  });

  it('fetches Laclede HTML (past navigation menu) and Jefferson filings in memory, drops home addresses/phones, and emits clean rows', async () => {
    const bucket = createMemoryBucket();
    const lacledeHtml = `
      <html><body>
        <nav><ul>${Array.from({ length: 30 }, (_, i) => `<li>Menu Link ${String(i + 1)}</li>`).join('')}</ul></nav>
        <main>
          <h1>Laclede County Candidate Filings - April 6, 2027 General Municipal Election</h1>
          <p>Updated: 12/30/2026 3:30 PM</p>
          <h2>Lebanon Fire Protection District Board of Directors</h2>
          <ul>
            <li>Alex Example - 12/15/2026</li>
            <li>Jordan Fixture - 12/18/2026</li>
          </ul>
          <h2>Laclede Special Road District 1</h2>
          <ul>
            <li>Casey Sample - 12/22/2026</li>
          </ul>
        </main>
      </body></html>
    `;
    const jeffersonText = [
      'JEFFERSON COUNTY ELECTION AUTHORITY',
      'April 6, 2027 General Municipal Election Candidate Filings',
      'Updated: 12/30/2026 4:00 PM',
      'Jefferson County Health Center Board of Trustees',
      'Morgan Placeholder | 456 Oak Ridge Drive, Hillsboro, MO 63050 | (636) 555-0144 | 12/16/2026 9:15 AM',
      'Taylor Example | 789 State Route MM, Festus, MO 63028 | taylor@example.test | 12/19/2026 1:20 PM',
      'Cedar Hill Fire Protection District Board of Directors',
      'Riley Sample | P.O. Box 902, Cedar Hill, MO 63016 | 12/23/2026 10:05 AM',
    ].join('\n');
    const staleBooneHtml = `
      <html><body>
        <h1>Boone County April 7, 2026 General Municipal Election</h1>
        <h2>Boone Special Road District</h2>
        <p>Stale Candidate - 12/15/2025</p>
      </body></html>
    `;

    const lacledeUrl = 'https://lacledecountyclerk.org/candidate-filings/';
    const jeffersonUrl =
      'https://www.jeffcomo.gov/DocumentCenter/View/23147/April-6-2027-General-Municipal-Election-Candidate-Filings-PDF';
    const booneUrl = 'https://www.boonemo.gov/clerk/elections/candidate-filing.asp';
    const daviessUrl =
      'https://daviesscoelections.com/resources-for-candidates/offices-up-for-election/';

    const testSources: readonly MoCountyFilingSourceSpec[] = [
      {
        key: 'laclede',
        countyName: 'Laclede County',
        url: lacledeUrl,
        format: 'html',
      },
      {
        key: 'jefferson',
        countyName: 'Jefferson County',
        url: jeffersonUrl,
        format: 'html',
        containsPii: true,
      },
      {
        key: 'boone',
        countyName: 'Boone County',
        url: booneUrl,
        format: 'html',
      },
      {
        key: 'daviess',
        countyName: 'Daviess County',
        url: daviessUrl,
        format: 'html',
      },
    ];

    const bodyByUrl = new Map<string, string>([
      [lacledeUrl, lacledeHtml],
      [jeffersonUrl, jeffersonText],
      [booneUrl, staleBooneHtml],
    ]);

    const fetcher: Fetcher = {
      fetch: () => Promise.reject(new Error('unexpected fetch')),
      download: () => Promise.reject(new Error('unexpected download')),
      stream: async (req, consumer) => {
        const body = bodyByUrl.get(req.url);
        if (body === undefined) {
          return { kind: 'error', status: 503, reason: 'http_status' };
        }
        const bytes = new TextEncoder().encode(body);
        await consumer(Readable.from([bytes]), {
          status: 200,
          contentType: 'text/html',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: bytes.byteLength,
        });
        return {
          kind: 'streamed',
          status: 200,
          finalUrl: req.url,
          contentType: 'text/html',
          etag: null,
          lastModified: null,
          bytes: bytes.byteLength,
          aborted: false,
        };
      },
    };

    const ctx = makeContext(bucket, fetcher);
    const snap = await fetchMoCountyFilings(ctx, fetcher, testSources);
    const storedBytes = await bucket.getBytes(snap.bodyKey);
    expect(storedBytes).not.toBeNull();
    if (storedBytes === null) return;
    const storedText = new TextDecoder().decode(storedBytes);

    // Strictly zero personal addresses, ZIPs, phones, or emails persisted to the snapshot.
    for (const pii of [
      '456 Oak Ridge',
      'Hillsboro, MO 63050',
      '555-0144',
      '789 State Route',
      'Festus, MO 63028',
      'taylor@example.test',
      'P.O. Box 902',
      '63016',
    ]) {
      expect(storedText).not.toContain(pii);
    }

    const parsed = parseMoCountyFilings(storedBytes);
    expect(parsed.errors).toBe(0);
    expect(parsed.rows).toHaveLength(6);
    expectNoPersonalData(parsed.rows);
    expect(
      parsed.rows.map((r) => [
        r.row.jurisdiction_text,
        r.row.office_text,
        r.row.name,
        r.row.filed_on,
      ]),
    ).toEqual([
      [
        'Jefferson County',
        'Jefferson County Health Center Board of Trustees',
        'Morgan Placeholder',
        '2026-12-16',
      ],
      [
        'Jefferson County',
        'Jefferson County Health Center Board of Trustees',
        'Taylor Example',
        '2026-12-19',
      ],
      [
        'Jefferson County',
        'Cedar Hill Fire Protection District Board of Directors',
        'Riley Sample',
        '2026-12-23',
      ],
      [
        'Laclede County',
        'Lebanon Fire Protection District Board of Directors',
        'Alex Example',
        '2026-12-15',
      ],
      [
        'Laclede County',
        'Lebanon Fire Protection District Board of Directors',
        'Jordan Fixture',
        '2026-12-18',
      ],
      ['Laclede County', 'Laclede Special Road District 1', 'Casey Sample', '2026-12-22'],
    ]);
  });

  it('rejects raw PDFs/HTML and throws FilingFetchError when every county fails with no prior snapshot', async () => {
    expect(() => parseMoCountyFilings(new TextEncoder().encode('%PDF-1.7 raw'))).toThrow(
      FilingFormatError,
    );
    expect(() => parseMoCountyFilings(new TextEncoder().encode('<html>bad</html>'))).toThrow(
      FilingFormatError,
    );

    const piiSnapshot = encodeMoCountyFilingsSnapshot({
      schema: MO_COUNTY_FILINGS_SCHEMA,
      electionDate: '2027-04-06',
      fetchedAt: '2026-12-31T12:00:00.000Z',
      counties: [
        {
          key: 'jefferson',
          countyName: 'Jefferson County',
          sourceUrl: 'https://www.jeffcomo.gov/DocumentCenter/View/23147',
          outcome: 'ok',
          printedElectionDate: '2027-04-06',
          editionTimestamp: null,
          strippedPiiCount: 1,
          preservedPrior: false,
          rows: [
            {
              name: '123 Main Street',
              office_text: 'Jefferson Fire District',
              filed_on: '2026-12-18',
              election_date: '2027-04-06',
              source_url: 'https://www.jeffcomo.gov/DocumentCenter/View/23147',
            },
          ],
        },
      ],
    });
    const parsedPii = parseMoCountyFilings(piiSnapshot);
    expect(parsedPii.rows).toEqual([]);
    expect(parsedPii.errors).toBe(1);
    expectNoPersonalData(parsedPii.rows);

    const bucket = createMemoryBucket();
    const failingFetcher: Fetcher = {
      fetch: () => Promise.resolve({ kind: 'error', status: 503, reason: 'http_status' }),
      download: () => Promise.resolve({ kind: 'error', status: 503, reason: 'http_status' }),
      stream: () => Promise.resolve({ kind: 'error', status: 503, reason: 'http_status' }),
    };
    const ctx = makeContext(bucket, failingFetcher);
    await expect(
      fetchMoCountyFilings(ctx, failingFetcher, MO_COUNTY_FILINGS_SOURCES.slice(0, 2)),
    ).rejects.toThrow(FilingFetchError);
  });
});
