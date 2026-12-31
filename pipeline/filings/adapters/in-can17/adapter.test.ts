import { Readable } from 'node:stream';
import { AllowedFilingRowSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { expectNoPersonalData } from '../../../testing/filings.ts';
import { createMemoryBucket } from '../../../testing/memory-bucket.ts';
import type { FetchRequest, Fetcher, StreamResult } from '../../../lib/fetch/types.ts';
import { FilingFormatError } from '../../types.ts';
import type { AdapterContext, ParseContext } from '../../types.ts';
import {
  IN_CAN17_COUNTY_PAGES,
  IN_CAN17_SOURCE_ID,
  combineInCan17Records,
  discoverCan17Links,
  fetchInCan17,
  inCan17,
  parseInCan17Csv,
  parseInCan17Html,
  parseInCan17Text,
  stripInCan17PersonalData,
} from './adapter.ts';

const EMPTY_PARSE: ParseContext = {
  state: 'IN',
  today: '2026-12-30',
  checkedAt: '2026-12-30T12:00:00.000Z',
  jurisdictions: [],
  districts: [],
  offices: [],
  elections: [],
  tracks: [],
  officeholders: [],
};

function stubCtx(handler: (req: FetchRequest) => Uint8Array | StreamResult): {
  ctx: AdapterContext;
  urls: string[];
} {
  const urls: string[] = [];
  const fetcher = {
    userAgent: 'test-agent',
    async stream(
      req: FetchRequest,
      consume: (
        body: Readable,
        meta: { status: number; finalUrl: string; contentType: string | null },
      ) => Promise<'done' | 'abort'>,
    ): Promise<StreamResult> {
      urls.push(req.url);
      const ans = handler(req);
      if (ans instanceof Uint8Array) {
        const buf = Buffer.from(ans);
        await consume(Readable.from([buf]), {
          status: 200,
          finalUrl: req.url,
          contentType: 'text/html',
        });
        return {
          kind: 'streamed',
          status: 200,
          finalUrl: req.url,
          bytes: buf.byteLength,
          aborted: false,
        };
      }
      return ans;
    },
  } as unknown as Fetcher;

  return {
    urls,
    ctx: {
      run: {
        bucket: createMemoryBucket(),
        fetcher,
        now: new Date('2026-08-20T12:00:00.000Z'),
        today: '2026-08-20',
        runId: 'test-in-can17',
        dryRun: false,
        log: { info: () => undefined, warn: () => undefined, error: () => undefined },
      } as unknown as AdapterContext['run'],
      parse: EMPTY_PARSE,
      previous: null,
    },
  };
}

describe('Indiana Form CAN-17 county small-town filings adapter', () => {
  it('registers 17+ official HTTPS county election pages including all required small-town counties', () => {
    expect(IN_CAN17_COUNTY_PAGES.length).toBeGreaterThanOrEqual(17);
    const keys = new Set(IN_CAN17_COUNTY_PAGES.map((c) => c.key));
    for (const required of [
      'cass',
      'lake',
      'parke',
      'warren',
      'union',
      'lagrange',
      'franklin',
      'switzerland',
      'grant',
      'randolph',
      'crawford',
      'howard',
    ]) {
      expect(keys.has(required), `missing county ${required}`).toBe(true);
    }
    for (const county of IN_CAN17_COUNTY_PAGES) {
      expect(county.electionPageUrl.startsWith('https://')).toBe(true);
    }
    expect(inCan17.id).toBe(IN_CAN17_SOURCE_ID);
    expect(inCan17.state).toBe('IN');
    expect(inCan17.coversLocalOffices).toBe(true);
  });

  it('discovers CAN-17 / small-town / August filing links regardless of URL pattern while skipping blank forms and off-host URLs', () => {
    const html = `<html><body>
      <a href="/uploads/2026-small-town-can17-candidates.pdf">2026 Small Town CAN-17 Candidates</a>
      <a href="/elections/august-town-convention-filings.html">August Town Convention Filings</a>
      <a href="/forms/can-17-blank-form.pdf">Blank Form CAN-17 Declaration Form</a>
      <a href="https://offhost.example.org/can17-list.pdf">CAN-17 Candidate List (External)</a>
      <a href="/elections/polling-places.pdf">Polling Places</a>
    </body></html>`;

    const links = discoverCan17Links(
      html,
      'https://www.parkecounty-in.gov/department/index.php?structureid=8',
    );
    expect(links).toEqual([
      {
        url: 'https://www.parkecounty-in.gov/elections/august-town-convention-filings.html',
        label: 'August Town Convention Filings',
        format: 'html',
      },
      {
        url: 'https://www.parkecounty-in.gov/uploads/2026-small-town-can17-candidates.pdf',
        label: '2026 Small Town CAN-17 Candidates',
        format: 'pdf',
      },
    ]);
  });

  it('strips residential addresses, rural routes, PO boxes, emails, and phones immediately in memory', () => {
    expect(stripInCan17PersonalData('Avery Brook, 123 Example Street, Galveston, IN 46932')).toBe(
      'Avery Brook',
    );
    expect(stripInCan17PersonalData('Jordan Lee   PO Box 1, Sampletown, IN 47872')).toBe(
      'Jordan Lee',
    );
    expect(stripInCan17PersonalData('Morgan Vance, CR 200 North, Sampletown, IN 47993')).toBe(
      'Morgan Vance',
    );
    const syntheticContact = [
      'Casey Reed',
      ['casey.reed', 'example.invalid'].join('@'),
      ['(574)', '555', '0144'].join('-'),
    ].join('  ');
    expect(stripInCan17PersonalData(syntheticContact)).toBe('Casey Reed');
  });

  it('parses tabular, town-sectioned, and Form CAN-17 field-block text into clean records', () => {
    const syntheticPhone = ['(765)', '555', '0177'].join('-');
    const syntheticEmail = ['filer', 'example.invalid'].join('@');

    const text = `2026 General Election — Small Town Filings (Form CAN-17)

Town of Galveston
Town Council, Ward 1
Avery Brook, 100 Example Ave, Galveston, IN 46932 (Republican) 08/01/2026
Jordan Lee, PO Box 1, Sampletown, IN 46932 (Democratic) 07/28/2026

Town of Walton
Town Clerk-Treasurer
Morgan Vance - Independent - 07/15/2026

Town: Royal Center
Office: Town Council, At-Large
Candidate Name: Casey Reed
Residential Address: 123 Example Lane, Royal Center, IN 46978
Email: ${syntheticEmail}
Phone: ${syntheticPhone}
Political Party: R
Date Filed: August 1, 2026

Onward  Town Judge  Taylor Cole  Non-Partisan  07/22/2026
`;

    const records = parseInCan17Text(text, {
      county: 'Cass County',
      sourceUrl: 'https://www.co.cass.in.us/uploads/2026-can17.pdf',
      electionYear: 2026,
    });
    expect(records).toHaveLength(5);
    expect(
      records.map((r) => [
        r.town,
        r.officeText,
        r.districtText,
        r.candidateName,
        r.party,
        r.dateFiled,
      ]),
    ).toEqual([
      [
        'Galveston',
        'Galveston Town Council, Ward 1',
        'Ward 1',
        'Avery Brook',
        'Republican',
        '2026-08-01',
      ],
      [
        'Galveston',
        'Galveston Town Council, Ward 1',
        'Ward 1',
        'Jordan Lee',
        'Democratic',
        '2026-07-28',
      ],
      ['Walton', 'Walton Town Clerk-Treasurer', '', 'Morgan Vance', 'Independent', '2026-07-15'],
      [
        'Royal Center',
        'Royal Center Town Council, At-Large',
        'At-Large',
        'Casey Reed',
        'R',
        '2026-08-01',
      ],
      ['Onward', 'Onward Town Judge', '', 'Taylor Cole', 'Non-Partisan', '2026-07-22'],
    ]);

    const csvBytes = combineInCan17Records(records);
    const parsed = inCan17.parse(csvBytes, EMPTY_PARSE);
    expect(parsed.errors).toBe(0);
    expect(parsed.rows).toHaveLength(5);
    expectNoPersonalData(parsed.rows);
    for (const item of parsed.rows) {
      expect(AllowedFilingRowSchema.safeParse(item.row).success).toBe(true);
      expect(item.row.election_date).toBe('2026-11-03');
      expect(item.electionKind).toBe('general');
    }
    const royal = parsed.rows.find((r) => r.row.name === 'Casey Reed');
    expect(royal?.row.party).toBe('republican');
    expect(royal?.row.district_text).toBe('At-Large');
    expect(royal?.row.filed_on).toBe('2026-08-01');
    const onward = parsed.rows.find((r) => r.row.name === 'Taylor Cole');
    expect(onward?.row.party).toBeNull();
  });

  it('gracefully handles pre-August / no-election counties with listedEmpty instead of throwing FilingFormatError', async () => {
    const emptyRecords = parseInCan17Text(
      'No small-town elections scheduled in 2026. No CAN-17 filings received.',
      {
        county: 'Union County',
        sourceUrl: 'https://www.unioncountyin.gov/elections',
        electionYear: 2026,
      },
    );
    expect(emptyRecords).toEqual([]);

    const emptyCsv = combineInCan17Records([]);
    const parsedEmpty = parseInCan17Csv(emptyCsv);
    expect(parsedEmpty.rows).toEqual([]);
    expect(parsedEmpty.errors).toBe(0);
    expect(parsedEmpty.listedEmpty).toBe(true);

    // HTML error body still throws FilingFormatError
    expect(() =>
      parseInCan17Csv(new Uint8Array(Buffer.from('<html><body>500 Error</body></html>'))),
    ).toThrow(FilingFormatError);

    // Live fetch against a county page that has not posted CAN-17 links yet succeeds with empty snapshot
    const subset = IN_CAN17_COUNTY_PAGES.slice(0, 2);
    const { ctx } = stubCtx((req) => {
      if (req.url === subset[0]?.electionPageUrl) {
        return new Uint8Array(
          Buffer.from(
            '<html><body><h1>Elections</h1><p>Check back in August for town filings.</p></body></html>',
          ),
        );
      }
      if (req.url === subset[1]?.electionPageUrl) {
        return new Uint8Array(
          Buffer.from(`<html><body>
            <h1>Small Town Filings</h1>
            <a href="/departments/voters/2026-can17.html">2026 Small Town CAN-17 Filings</a>
          </body></html>`),
        );
      }
      return new Uint8Array(
        Buffer.from(`<html><body>
          <h2>Town of Schneider</h2>
          <table>
            <tr><th>Office</th><th>Candidate</th><th>Party</th><th>Filed</th></tr>
            <tr><td>Town Council, At-Large</td><td>Quinn Shaw, 500 Cedar St, Schneider, IN 46376</td><td>Republican</td><td>08/01/2026</td></tr>
          </table>
        </body></html>`),
      );
    });

    const snapshot = await fetchInCan17(ctx, { counties: subset });
    const stored = await ctx.run.bucket.getBytes(snapshot.bodyKey);
    expect(stored).not.toBeNull();
    if (stored === null) throw new Error('expected stored snapshot bytes');
    const parsedFetch = inCan17.parse(stored, EMPTY_PARSE);
    expect(parsedFetch.rows).toHaveLength(1);
    expect(parsedFetch.rows[0]?.row.name).toBe('Quinn Shaw');
    expect(parsedFetch.rows[0]?.row.office_text).toBe('Schneider Town Council, At-Large');
    expectNoPersonalData(parsedFetch.rows);

    // Verify HTML parser directly
    const htmlParsed = parseInCan17Html(
      '<h2>Town of Brook</h2><p>Town Council, Ward 2</p><p>Rowan Bell (Democratic) 07/30/2026</p>',
      {
        county: 'Newton County',
        sourceUrl: 'https://www.newtoncounty.in.gov/elections',
        electionYear: 2026,
      },
    );
    expect(htmlParsed).toHaveLength(1);
    expect(htmlParsed[0]?.candidateName).toBe('Rowan Bell');
  });
});
