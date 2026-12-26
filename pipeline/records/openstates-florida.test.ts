import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { FetchRequest, FetchResult } from '../lib/fetch/types.ts';
import { floridaVersionEvidence } from './openstates-florida.ts';
import { textChangedOn } from './versions.ts';

const hash = 'a'.repeat(64);
function bill(n = '801') {
  const key = 'openstates:ocd-bill/' + n;
  const url = 'https://flsenate.gov/Session/Bill/2025/' + n + '/ByCategory';
  return {
    key,
    measure: {
      scope: 'FL',
      source_key: key,
      session: '2025',
      identifier: 'HB ' + n,
      source_url: url,
      summary_sha256: hash,
      body_key: 'fl-house',
      measure_type: 'bill' as const,
    },
    version: {
      source_key: key + '@t0123456789ab',
      measure_key: key,
      version_code: 't0123456789ab',
      text_basis: 'abstract' as const,
      text_sha256: hash,
      version_date: null,
      dated_versions: [],
      source_url: null,
    },
    raw: {
      sources: [url],
      versions: ['Filed', 'c1', 'er'].map((c) => ({ date: '', note: 'H ' + n + ' ' + c })),
    },
    vote: {
      body_key: 'fl-senate',
      session: '2025',
      kind: 'passage' as const,
      contest: 'contested' as const,
      vote_date: '2025-05-01',
      measure_key: key,
      tally_only: false,
    },
  };
}
function page(n: string) {
  const base = '/Session/Bill/2025/' + n + '/BillText/';
  const link = (code: string) => '<a href="' + base + code + '/PDF">PDF</a>';
  const item = (code: string, caption: string, day: string) =>
    '<li id="' +
    code +
    '"><p class="item_head">' +
    caption +
    ' <span class="posted">Posted ' +
    day +
    ' at 2:50 PM</span></p>' +
    link(code) +
    '<a href="' +
    base +
    code +
    '/PDF#page=2">p. 2</a></li>';
  return (
    '<title>House Bill ' +
    n +
    ' (2025) - The Florida Senate</title><div id="snapshot">' +
    link('er') +
    '</div><ul class="item_list"><li id="bill-history"></li>' +
    item('er', 'CS/HB ' + n + ', Enrolled (Current Bill Version)', '5/1/2025') +
    item('c1', 'CS/HB ' + n + ', Committee Substitute 1', '3/3/2025') +
    item('Filed', 'HB ' + n + ', Original Filed Version', '12/12/2024') +
    '</ul>'
  );
}
type Subject = ReturnType<typeof bill>;
async function probe(rows: Subject[], change = (html: string) => html, mode = 'ok') {
  const counts: Record<string, number> = {};
  const reads: FetchRequest[] = [];
  const waits: number[] = [];
  let bytes = Buffer.alloc(0);
  const read = (r: FetchRequest): FetchResult => {
    reads.push(r);
    if (mode === 'denied') return { kind: 'disallowed', reason: 'blocked_host' };
    bytes = Buffer.from(change(page(r.url.split('/').at(-2) ?? '')));
    return {
      kind: 'ok',
      status: 200,
      contentType: 'text/html; charset=utf-8',
      finalUrl: mode === 'redirect' ? 'https://invalid.test' : r.url,
      cacheKey: 'page',
      sha256: mode === 'changed' ? hash : createHash('sha256').update(bytes).digest('hex'),
      bytes: bytes.length,
      etag: null,
      lastModified: null,
    };
  };
  const result = await floridaVersionEvidence(
    {
      today: '2026-12-21',
      bucket: { getBytes: () => Promise.resolve(bytes) },
      fetcher: { fetch: (req) => Promise.resolve(read(req)) },
    },
    {
      counts,
      measures: rows.map((r) => r.measure),
      versions: new Map(rows.map((r) => [r.key, r.version])),
      rolls: rows.map((r) => r.vote),
      bills: new Map(rows.map((r) => [r.key.slice('openstates:'.length), r.raw])),
    },
    {
      now: () => 0,
      sleep: (ms) => {
        waits.push(ms);
        return Promise.resolve();
      },
    },
  );
  return { reads, result, counts, waits };
}
describe('Florida legislative bill posting dates', () => {
  it('reconciles every note, caption and PDF and keeps the existing text-change boundary', async () => {
    const row = bill();
    const { reads, result, counts, waits } = await probe([row, bill('803')]);
    expect(waits).toEqual([10000]);
    expect(reads[0]?.followRedirect?.('https://www.flsenate.gov/')).toBe(false);
    const m = result.get(row.key);
    expect(m?.url).toBe('https://www.flsenate.gov/Session/Bill/2025/801/ByVersion');
    expect(m?.dates).toEqual([
      { date: '2024-12-12', note: 'H 801 Filed' },
      { date: '2025-03-03', note: 'H 801 c1' },
      { date: '2025-05-01', note: 'H 801 er (Enrolled)' },
    ]);
    expect(textChangedOn(m?.dates ?? [])).toBe('2025-03-03');
    expect(counts).toMatchObject({ fl_version_reads: 2, fl_version_bills: 2, fl_version_dates: 6 });
    expect(row.version.version_date).toBeNull();
  });
  it('accepts 2027 regular session bills without hardcoding 2025-2026', async () => {
    const row = bill('801');
    row.measure.session = '2027';
    row.measure.source_url = 'https://flsenate.gov/Session/Bill/2027/801/ByCategory';
    row.raw.sources = [row.measure.source_url];
    row.vote.session = '2027';
    row.vote.vote_date = '2027-04-20';
    const counts: Record<string, number> = {};
    const html2027 = page('801')
      .replaceAll('(2025)', '(2027)')
      .replaceAll('/2025/', '/2027/')
      .replace('12/12/2024', '12/12/2026')
      .replace('3/3/2025', '3/3/2027')
      .replace('5/1/2025', '5/1/2027');
    const bytes = Buffer.from(html2027);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const result = await floridaVersionEvidence(
      {
        today: '2027-06-01',
        bucket: { getBytes: () => Promise.resolve(bytes) },
        fetcher: {
          fetch: (req) =>
            Promise.resolve({
              kind: 'ok' as const,
              status: 200,
              finalUrl: req.url,
              contentType: 'text/html; charset=utf-8',
              cacheKey: 'cache',
              sha256,
              bytes: bytes.length,
              etag: null,
              lastModified: null,
            }),
        },
      },
      {
        counts,
        measures: [row.measure],
        versions: new Map([[row.key, row.version]]),
        bills: new Map([[row.key.slice('openstates:'.length), row.raw]]),
        rolls: [row.vote],
      },
      { now: () => 0, sleep: () => Promise.resolve() },
    );
    expect(result.get(row.key)?.url).toBe(
      'https://www.flsenate.gov/Session/Bill/2027/801/ByVersion',
    );
    expect(result.get(row.key)?.dates).toHaveLength(3);
  });
  it('rejects missing, revised, mismatched, duplicate and simultaneous documents', async () => {
    for (const [from, to] of [
      ['Enrolled', 'Engrossed'],
      ['Original Filed Version', 'Revised'],
      ['3/3/2025', '2/29/2025'],
      ['3/3/2025', '5/1/2025'],
      ['3/3/2025', '12/12/2024'],
      ['5/1/2025', '4/30/2025'],
      ['id="c1"', 'id="e1"'],
      ['House Bill', 'Senate Bill'],
      ['CS/HB 801', 'CS/HB 811'],
      ['Filed/PDF"', 'Filed/PDF#page=2"'],
      ['/er/PDF', '/c1/PDF'],
      ['/c1/PDF', '/c2/PDF'],
      ['</ul>', '<li id="e1"></li></ul>'],
      ['/er/PDF#page', '/e1/PDF#page'],
    ] as const) {
      const { result, counts } = await probe([bill()], (s) => s.replace(from, to));
      expect(result.size).toBe(0);
      expect(counts['fl_version_hold_chronology']).toBe(1);
    }
  });
  it('never goes to the host without matching candidate, vote, note and source identity', async () => {
    const wrong = bill();
    wrong.measure.body_key = 'fl-senate';
    const special = bill();
    special.measure.session = '2025B';
    const other = bill();
    other.raw.sources.push('https://other.test/');
    const noVote = bill();
    noVote.vote.tally_only = true;
    const abstract = bill();
    abstract.measure.summary_sha256 = 'b'.repeat(64);
    const altered = bill();
    altered.version.source_key += '0';
    const revised = bill();
    revised.raw.versions.push({ note: 'H 801 e1', date: '' });
    const partial = bill();
    partial.raw.versions.push({ note: 'H 801 c2', date: '2025-04-01' });
    const ambiguous = bill();
    ambiguous.raw.versions.push({ note: 'H 801 c1', date: '' });
    for (const row of [
      wrong,
      special,
      other,
      noVote,
      abstract,
      altered,
      revised,
      partial,
      ambiguous,
    ]) {
      expect((await probe([row])).reads).toHaveLength(0);
    }
    expect((await probe([bill(), bill()])).counts['fl_version_duplicate']).toBe(1);
  });
  it('stops on refusal, wrong final URL or corrupt page hash', async () => {
    for (const mode of ['denied', 'redirect']) {
      const { reads, result } = await probe([bill(), bill('803')], undefined, mode);
      expect(reads).toHaveLength(1);
      expect(result.size).toBe(0);
    }
    await expect(probe([bill()], undefined, 'changed')).rejects.toThrow('Unverified Florida');
  });
});
