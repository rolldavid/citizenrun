import { Readable } from 'node:stream';
import { AllowedFilingRowSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../../../lib/fetch/types.ts';
import { expectNoPersonalData, filingsRunContext, memoryBucket } from '../../../testing/filings.ts';
import { FilingFormatError } from '../../types.ts';
import type { ParseContext } from '../../types.ts';
import {
  SD_SOS_COLUMNS,
  SD_SOS_DEFAULT_API_URL,
  SD_SOS_SOURCE_ID,
  SD_WHO_FILED_URL,
  createSdSos,
  parseSdDate,
  parseSdSos,
} from './adapter.ts';

const PARSE_CTX: ParseContext = {
  state: 'SD',
  today: '2026-12-30',
  checkedAt: '2026-12-30T12:00:00.000Z',
  jurisdictions: [],
  districts: [],
  offices: [],
  elections: [],
  tracks: [],
  officeholders: [],
};

const SAMPLE_CSV = [
  SD_SOS_COLUMNS.join(','),
  'Alex Rivera,State Senator,Democratic,District 15,11/7/2028,1',
  'Jordan Chen,Governor,Republican,Statewide,2028-11-07,2',
  'Morgan Patel,State Representative,Non-Partisan,District 8,6/6/2028,1',
].join('\n');

const SAMPLE_JSON = JSON.stringify({
  candidates: [
    {
      Name: 'Alex Rivera',
      Contest: 'State Senator',
      PoliticalPartyPreference: 'Democratic',
      District: 'District 15',
      ElectionDate: '2028-11-07',
      BallotOrder: '1',
      MailingAddress: '123 Fixture St, Pierre, SD 57501',
      Email: 'alex@example.test',
      Phone: '555-0100',
    },
    {
      Name: 'Jordan Chen',
      Contest: 'Governor',
      PoliticalPartyPreference: 'Republican',
      District: 'Statewide',
      ElectionDate: '2028-11-07',
      BallotOrder: '2',
      Email: 'jordan@example.test',
    },
  ],
});

const SAMPLE_HTML = `
<html><body>
  <table>
    <thead>
      <tr><th>Name</th><th>Contest</th><th>Political Party Preference</th><th>District</th><th>Election Date</th><th>Ballot Order</th><th>Email</th></tr>
    </thead>
    <tbody>
      <tr><td>Alex Rivera</td><td>State Senator</td><td>Democratic</td><td>District 15</td><td>11/7/2028</td><td>1</td><td>alex@example.test</td></tr>
      <tr><td>Casey Lopez</td><td>Secretary of State</td><td>Independent</td><td>Statewide</td><td>11/7/2028</td><td>2</td><td>casey@example.test</td></tr>
    </tbody>
  </table>
</body></html>
`;

function fakeFetcher(payload: string): Fetcher {
  const stream: Fetcher['stream'] = async (req, consume) => {
    const body = Readable.from([Buffer.from(payload, 'utf8')]);
    const action = await consume(body, {
      status: 200,
      contentType: 'application/json',
      contentRange: null,
      contentLength: null,
      etag: null,
      lastModified: null,
    });
    return {
      kind: 'streamed',
      status: 200,
      finalUrl: req.url,
      aborted: action === 'abort',
      bytes: Buffer.byteLength(payload, 'utf8'),
      etag: null,
      lastModified: null,
    };
  };
  return { stream } as unknown as Fetcher;
}

describe('the South Dakota SOS candidate list adapter', () => {
  it('parses official who-filed CSV exports, handles empty lists, and validates dates', () => {
    expect(parseSdDate('11/7/2028')).toBe('2028-11-07');
    expect(parseSdDate('2028-06-06T00:00:00')).toBe('2028-06-06');
    expect(parseSdDate('2/30/2028')).toBeNull();

    const parsed = parseSdSos(new TextEncoder().encode(SAMPLE_CSV), PARSE_CTX);
    expect(parsed.errors).toBe(0);
    expect(parsed.rows).toHaveLength(3);
    for (const filing of parsed.rows) {
      expect(AllowedFilingRowSchema.parse(filing.row)).toEqual(filing.row);
      expect(filing.row.status).toBe('filed');
      expect(filing.row.source_url).toBe(SD_WHO_FILED_URL);
    }
    expectNoPersonalData(parsed.rows);

    const byName = new Map(parsed.rows.map((item) => [item.row.name, item]));
    expect(byName.get('Alex Rivera')).toMatchObject({
      electionKind: 'general',
      row: {
        office_text: 'State Senator, District 15',
        district_text: 'District 15',
        party: 'democratic',
        election_date: '2028-11-07',
      },
    });
    expect(byName.get('Jordan Chen')?.row).toMatchObject({
      office_text: 'Governor',
      district_text: null,
      party: 'republican',
    });
    expect(byName.get('Morgan Patel')).toMatchObject({
      electionKind: 'primary',
      row: {
        party: null,
        election_date: '2028-06-06',
      },
    });

    const headerOnly = parseSdSos(
      new TextEncoder().encode(`${SD_SOS_COLUMNS.join(',')}\n`),
      PARSE_CTX,
    );
    expect(headerOnly).toMatchObject({ rows: [], errors: 0, listedEmpty: true });
  });

  it('parses public HTML tables and JSON payloads while dropping any contact PII fields', () => {
    const htmlParsed = parseSdSos(new TextEncoder().encode(SAMPLE_HTML), PARSE_CTX);
    expect(htmlParsed.errors).toBe(0);
    expect(htmlParsed.rows).toHaveLength(2);
    expectNoPersonalData(htmlParsed.rows);

    const jsonParsed = parseSdSos(new TextEncoder().encode(SAMPLE_JSON), PARSE_CTX);
    expect(jsonParsed.errors).toBe(0);
    expect(jsonParsed.rows).toHaveLength(2);
    expectNoPersonalData(jsonParsed.rows);
  });

  it('fetches public JSON in memory, strips PII before writing normalized CSV, and skips unchanged snapshots', async () => {
    const bucket = memoryBucket();
    const run = filingsRunContext({ bucket, now: '2026-12-30T12:00:00.000Z' });
    const adapter = createSdSos({
      fetcher: fakeFetcher(SAMPLE_JSON),
      endpointUrl: SD_SOS_DEFAULT_API_URL,
    });

    const first = await adapter.fetch({ run, parse: PARSE_CTX, previous: null });
    expect(first).not.toBeNull();
    expect(adapter.id).toBe(SD_SOS_SOURCE_ID);

    const stored = await bucket.getBytes(first?.bodyKey ?? '');
    expect(stored).not.toBeNull();
    const storedText = Buffer.from(stored ?? new Uint8Array()).toString('utf8');
    for (const marker of [
      '123 Fixture St',
      'alex@example.test',
      'jordan@example.test',
      '555-0100',
    ]) {
      expect(storedText).not.toContain(marker);
    }

    const parsed = adapter.parse(stored ?? new Uint8Array(), PARSE_CTX);
    expect(parsed.errors).toBe(0);
    expect(parsed.rows).toHaveLength(2);
    expectNoPersonalData(parsed.rows);

    const repeat = await adapter.fetch({
      run,
      parse: PARSE_CTX,
      previous: first === null ? null : { ...first, rawKey: first.bodyKey },
    });
    expect(repeat).toBeNull();
  });

  it('counts rows containing personal contact strings as errors and rejects invalid bodies', () => {
    const poisoned = [
      SD_SOS_COLUMNS.join(','),
      'person@example.test,Governor,Democratic,Statewide,11/7/2028,1',
    ].join('\n');
    const result = parseSdSos(new TextEncoder().encode(poisoned), PARSE_CTX);
    expect(result.rows).toHaveLength(0);
    expect(result.errors).toBe(1);

    expect(() =>
      parseSdSos(new TextEncoder().encode('<html><body>No table here</body></html>'), PARSE_CTX),
    ).toThrow(FilingFormatError);
  });

  it('fetches official CSV via the honest browser session when no direct endpoint override is passed', async () => {
    const bucket = memoryBucket();
    const run = filingsRunContext({ bucket, now: '2026-12-31T12:00:00.000Z' });
    let closed = 0;
    const adapter = createSdSos({
      openSession: () =>
        Promise.resolve({
          exportAfterChoices: () =>
            Promise.resolve({
              bytes: new TextEncoder().encode(SAMPLE_CSV),
              finalUrl: SD_WHO_FILED_URL,
              status: 200,
              suggestedName: 'candidates.csv',
            }),
          close: () => {
            closed += 1;
            return Promise.resolve();
          },
        }),
    });
    const snap = await adapter.fetch({ run, parse: PARSE_CTX, previous: null });
    expect(snap).not.toBeNull();
    expect(closed).toBe(1);
    const stored = await bucket.getBytes(snap?.bodyKey ?? '');
    const parsed = adapter.parse(stored ?? new Uint8Array(), PARSE_CTX);
    expect(parsed.errors).toBe(0);
    expect(parsed.rows).toHaveLength(3);
  });
});
