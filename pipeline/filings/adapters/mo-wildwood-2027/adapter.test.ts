import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../../../lib/fetch/types.ts';
import { expectNoPersonalData, filingsRunContext, memoryBucket } from '../../../testing/filings.ts';
import {
  MO_WILDWOOD_2027_ELECTION_DATE,
  MO_WILDWOOD_2027_SOURCE_ID,
  MO_WILDWOOD_2027_URL,
  createMoWildwood2027,
  parseMoWildwood2027,
} from './adapter.ts';

const SYNTHETIC_WILDWOOD_HTML = `<!doctype html>
<html>
  <head><title>Municipal Elections and Voting</title></head>
  <body>
    <main>
      <h1>2027 Municipal Election - April 6, 2027</h1>
      <p>Candidates who have filed for the April 6, 2027 Municipal Election (as of December 30, 2026)</p>
      <h2>WARD ONE</h2>
      <p>Alex Sample *</p>
      <p>Jordan Example</p>
      <p>123 Main Street, Wildwood, MO 63040</p>
      <h2>WARD TWO</h2>
      <p>No candidates filed</p>
      <h2>WARD FIVE</h2>
      <p>Casey Fixture *</p>
      <p>contact@example.com</p>
      <h2>WARD EIGHT</h2>
      <p>Morgan Test</p>
      <p>(555) 010-9876</p>
      <p>* Denotes Incumbent</p>
    </main>
  </body>
</html>`;

describe('mo-wildwood-2027 filing adapter', () => {
  it('parses synthetic ward candidates, drops contact PII, and emits allow-listed rows', () => {
    const result = parseMoWildwood2027(new TextEncoder().encode(SYNTHETIC_WILDWOOD_HTML));
    expect(result.errors).toBe(0);
    expectNoPersonalData(result.rows);
    expect(result.statusLabels).toEqual(['filed']);
    expect(
      result.rows.map((r) => [
        r.row.name,
        r.row.office_text,
        r.row.district_text,
        r.row.jurisdiction_text,
        r.row.election_date,
        r.row.status,
        r.electionKind,
      ]),
    ).toEqual([
      [
        'Alex Sample',
        'City Council Ward 1',
        'Ward 1',
        'Wildwood',
        MO_WILDWOOD_2027_ELECTION_DATE,
        'filed',
        'general',
      ],
      [
        'Jordan Example',
        'City Council Ward 1',
        'Ward 1',
        'Wildwood',
        MO_WILDWOOD_2027_ELECTION_DATE,
        'filed',
        'general',
      ],
      [
        'Casey Fixture',
        'City Council Ward 5',
        'Ward 5',
        'Wildwood',
        MO_WILDWOOD_2027_ELECTION_DATE,
        'filed',
        'general',
      ],
      [
        'Morgan Test',
        'City Council Ward 8',
        'Ward 8',
        'Wildwood',
        MO_WILDWOOD_2027_ELECTION_DATE,
        'filed',
        'general',
      ],
    ]);
  });

  it('streams and snapshots the Wildwood page cleanly', async () => {
    const bucket = memoryBucket();
    const fetcher = {
      stream: async (
        _req: { url: string },
        consume: (body: Readable) => Promise<'done' | 'abort'>,
      ) => {
        const bytes = Buffer.from(SYNTHETIC_WILDWOOD_HTML, 'utf8');
        const outcome = await consume(Readable.from([bytes]));
        return {
          kind: 'streamed' as const,
          finalUrl: MO_WILDWOOD_2027_URL,
          status: 200,
          contentType: 'text/html',
          etag: null,
          lastModified: null,
          aborted: outcome === 'abort',
        };
      },
    } as unknown as Fetcher;

    const adapter = createMoWildwood2027({ fetcher });
    expect(adapter.id).toBe(MO_WILDWOOD_2027_SOURCE_ID);
    expect(adapter.state).toBe('MO');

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
