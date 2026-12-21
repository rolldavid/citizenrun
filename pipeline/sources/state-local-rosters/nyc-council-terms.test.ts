import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Fetcher, FetchRequest } from '../../lib/fetch/types.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { NYC_COUNCIL_TERMS_URL, readNycCouncilTerms } from './nyc-council-terms.ts';
import { NYC_COUNCIL } from './nyc-council.ts';
import { directoryRow, holderName } from './types.ts';
import type { DirectoryRow } from './types.ts';

const day = '2026-12-18';
const member = directoryRow({
  directory: NYC_COUNCIL.key,
  sourceUrl: NYC_COUNCIL.url,
  unit: { state: 'NY', name: 'New York city', kind: 'city', county: null },
  readOn: day,
  seat: 'District 1',
  officeTitle: 'Council Member',
  holder: holderName('Alex Example'),
  quote: '1 … Alex Example',
});
const term = {
  name: 'Alex Example',
  district: '1',
  council_member_id: '109',
  office_id: '803',
  term_start: '2026-01-01T00:00:00.000',
  term_end: '2029-12-31T00:00:00.000',
};
const other = {
  ...term,
  name: 'Robin Sample',
  district: '2',
  council_member_id: '140',
  office_id: '801',
};

async function run(
  data: unknown,
  rows: readonly DirectoryRow[] = [member],
  contentType = 'application/json; charset=utf-8',
  redirect = false,
) {
  const bucket = createMemoryBucket();
  const calls: FetchRequest[] = [];
  const bytes = Buffer.from(typeof data === 'string' ? data : JSON.stringify(data));
  const fetcher: Fetcher = {
    ...fakeFetcher(bucket, {}),
    async stream(request, consume) {
      calls.push(request);
      const outcome = await consume(Readable.from([bytes]), {
        status: 200,
        contentType,
        contentLength: bytes.length,
        contentRange: null,
        lastModified: null,
        etag: null,
      });
      return {
        kind: 'streamed',
        status: 200,
        finalUrl: redirect ? 'https://example.invalid/' : request.url,
        aborted: outcome === 'abort',
        bytes: bytes.length,
      };
    },
  };
  const ctx = fixtureContext({ bucket, fetcher, now: new Date(day) });
  const terms = await readNycCouncilTerms(ctx, rows);
  expect(bucket.keys()).toEqual([]);
  return { terms, calls };
}

describe('NYC Open Data council term corroboration', () => {
  it('attaches a dated end only to the current exact district and name without inferring first service', async () => {
    const { terms, calls } = await run([term, other]);
    expect(calls).toHaveLength(1);
    const url = new URL(calls[0]?.url ?? '');
    expect(url.origin + url.pathname).toBe(NYC_COUNCIL_TERMS_URL);
    expect(url.searchParams.get('$select')).toBe(
      'name,district,council_member_id,office_id,term_start,term_end',
    );
    expect(url.searchParams.get('$where')).toBe(
      "term_start <= '2026-12-18T00:00:00' and term_end >= '2026-12-18T00:00:00'",
    );
    expect(url.searchParams.get('$limit')).toBe('52');
    expect(calls[0]?.followRedirect?.('https://example.invalid/')).toBe(false);
    expect([...terms]).toEqual([
      [
        'District 1',
        {
          termStart: null,
          termEnd: '2029-12-31',
          quote: 'Alex Example … 1 … 2026-01-01 … 2029-12-31',
          sourceUrl: calls[0]?.url,
        },
      ],
    ]);
  });

  it('refuses foreign, stale and ambiguous directory inputs without querying', async () => {
    for (const rows of [
      [],
      [member, member],
      [member, { ...member, seat: 'District 2' }],
      [{ ...member, readOn: '2026-12-17' }],
      [{ ...member, seat: 'District 01' }],
      [{ ...member, unit: { ...member.unit, state: 'NJ' } }],
      [{ ...member, directory: 'other' }],
      [{ ...member, sourceUrl: 'https://example.invalid/' }],
      [{ ...member, holder: null }],
      [{ ...member, quote: 'fixture@example.test' }],
    ]) {
      const { terms, calls } = await run([term], rows);
      expect(terms.size).toBe(0);
      expect(calls).toHaveLength(0);
    }
  });

  it('holds unmatched seats, changed names and malformed or out-of-window evidence', async () => {
    for (const change of [
      { name: 'Alex J. Example' },
      { district: '2' },
      { district: '52' },
      { district: '01' },
      { office_id: null },
      { term_end: '2026-12-17T00:00:00.000' },
      { term_start: '2027-01-01T00:00:00.000' },
      { term_end: '2029-02-29T00:00:00.000' },
      { term_end: '9999-12-31T00:00:00.000' },
      { term_end: '2029-12-31' },
      { term_start: null },
      { email: 'fixture@example.test' },
    ])
      expect((await run([{ ...term, ...change }])).terms.size).toBe(0);
  });

  it('refuses overlapping records and repeated identifiers, even on another seat', async () => {
    for (const change of [
      { name: term.name },
      { district: term.district },
      { office_id: term.office_id },
      { council_member_id: term.council_member_id },
    ])
      expect((await run([term, { ...other, ...change }])).terms.size).toBe(0);
    expect((await run(Array.from({ length: 52 }, () => term))).terms.size).toBe(0);
  });
  it('rejects redirects, broken payloads and content changes without losing directory evidence', async () => {
    expect((await run([term], [member], 'text/html')).terms.size).toBe(0);
    expect((await run([term], [member], 'application/json', true)).terms.size).toBe(0);
    expect((await run('[broken')).terms.size).toBe(0);
    expect(member.termEnd).toBeNull();
  });
});
