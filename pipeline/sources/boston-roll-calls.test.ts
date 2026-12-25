import { looksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { s09Context, scriptFetcher } from '../__fixtures__/s09/zz-s09.ts';
import type { Answer } from '../__fixtures__/s09/zz-s09.ts';
import type { FetchRequest } from '../lib/fetch/types.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { localOption } from './legistar-model.ts';
import {
  BOSTON_ROLL_CALLS_URL,
  BostonRollCallRequestError,
  bostonRollCallsPageUrl,
  normalizeBostonVote,
  parseBostonCsv,
  parseBostonDate,
  parseBostonRollCallsHtml,
  readBostonRollCalls,
} from './boston-roll-calls.ts';

const HTML = 'text/html; charset=utf-8';
const CSV = 'text/csv; charset=utf-8';

function harness(script: (url: URL, req: FetchRequest) => Answer | undefined) {
  const bucket = createMemoryBucket();
  const fetcher = scriptFetcher(bucket, (req) => script(new URL(req.url), req));
  return { ctx: s09Context(bucket, fetcher), fetcher };
}

function strings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(strings);
  if (value !== null && typeof value === 'object') return Object.values(value).flatMap(strings);
  return [];
}

function expectNoPersonalData(value: unknown): void {
  for (const s of strings(value)) {
    expect(looksPersonal(s), s).toBe(false);
    expect(s).not.toMatch(/example\.org|617-555|Evergreen/);
  }
}

const BOSTON_PAGE_0 = `<!DOCTYPE html><html><body><main>
  <div class="views-row roll-call-vote">
    <span class="docket-number">2026-1482</span>
    <time datetime="2026-12-09">December 9, 2026</time>
    <h2 class="roll-call-title">Order for FY27 supplemental library operating appropriation</h2>
    <div class="vote-result">Passed</div>
    <table><tbody>
      <tr><td>Ruthzee Louijeune</td><td>Y</td></tr>
      <tr><td>Gabriela Coletta Zapata</td><td>Yes</td></tr>
      <tr><td>Ed Flynn</td><td>N</td></tr>
      <tr><td>Erin Murphy</td><td>Present</td></tr>
      <tr><td>Sharon Durkan</td><td>NP</td></tr>
    </tbody></table>
  </div>
  <nav><ul class="pager"><li class="pager__item--next"><a rel="next" href="?page=1">Next</a></li></ul></nav>
</main></body></html>`;

const BOSTON_PAGE_1 = `<!DOCTYPE html><html><body><main>
  <div class="views-row roll-call-vote">
    <span class="docket-number">2024-0811</span>
    <time datetime="2024-07-17">July 17, 2024</time>
    <h2 class="roll-call-title">Ordinance amending neighborhood parking zones</h2>
    <div class="vote-result">Passed</div>
    <table><tbody>
      <tr><td>Ruthzee Louijeune</td><td>Yes</td></tr>
      <tr><td>Ed Flynn</td><td>No</td></tr>
      <tr><td>Gabriela Coletta Zapata</td><td>Yes</td></tr>
    </tbody></table>
  </div>
</main></body></html>`;

const BOSTON_HISTORICAL_CSV = [
  'date,docket,subject,result,councilor,vote',
  '2024-07-17,2024-0811,Ordinance amending neighborhood parking zones,Passed,Ruthzee Louijeune,Y',
  '2024-07-17,2024-0811,Ordinance amending neighborhood parking zones,Passed,Ed Flynn,N',
  '2024-07-17,2024-0811,Ordinance amending neighborhood parking zones,Passed,Gabriela Coletta Zapata,Y',
  '2023-05-10,2023-0512,Order approving harbor seawall grant,Adopted,Ruthzee Louijeune,Y',
  '2023-05-10,2023-0512,Order approving harbor seawall grant,Adopted,Ed Flynn,Y',
].join('\n');

const RESOLUTIONS_2016_2020_CSV = [
  'date,resolution_id,title,result,Maya Lin,Carlos Vega,Elena Novak',
  '2018-04-02,RES-2018-041,Resolution supporting regional commuter rail electrification,Adopted,Yes,Yes,No',
  '2018-04-02,RES-2018-041,Resolution supporting regional commuter rail electrification,Adopted,Yes,Yes,No',
  '2019-11-18,RES-2019-214,Resolution adopting green building standards,Adopted,Yes,Absent,Yes',
].join('\n');

describe('Boston City Council roll-call votes reader', () => {
  it('parses dates, vote codes, and page URLs cleanly', () => {
    expect(bostonRollCallsPageUrl(0)).toBe(BOSTON_ROLL_CALLS_URL);
    expect(bostonRollCallsPageUrl(2)).toBe(`${BOSTON_ROLL_CALLS_URL}?page=2`);
    expect(() => bostonRollCallsPageUrl(-1)).toThrow(BostonRollCallRequestError);

    expect(parseBostonDate('December 9, 2026')).toBe('2026-12-09');
    expect(parseBostonDate('07/17/2024')).toBe('2024-07-17');
    expect(parseBostonDate('2026-12-09T14:00:00Z')).toBe('2026-12-09');

    expect(normalizeBostonVote('Y')).toBe('Yea');
    expect(normalizeBostonVote('N')).toBe('Nay');
    expect(normalizeBostonVote('P')).toBe('Present');
    expect(normalizeBostonVote('NP')).toBe('Absent');
    expect(normalizeBostonVote('InvalidCode')).toBeNull();
  });

  it('combines current HTML pages, historical CSV through July 2024, and deduplicated 2016-2020 resolutions', async () => {
    const histUrl = 'https://data.boston.gov/dataset/roll-call-votes.csv';
    const resUrl = 'https://data.boston.gov/dataset/resolutions-2016-2020.csv';

    const { ctx, fetcher } = harness((url) => {
      if (url.href === BOSTON_ROLL_CALLS_URL) return { body: BOSTON_PAGE_0, contentType: HTML };
      if (url.href === `${BOSTON_ROLL_CALLS_URL}?page=1`)
        return { body: BOSTON_PAGE_1, contentType: HTML };
      if (url.href === histUrl) return { body: BOSTON_HISTORICAL_CSV, contentType: CSV };
      if (url.href === resUrl) return { body: RESOLUTIONS_2016_2020_CSV, contentType: CSV };
      return undefined;
    });

    const first = await readBostonRollCalls(ctx, {
      maxPages: 5,
      historicalCsvUrl: histUrl,
      resolutionsCsvUrl: resUrl,
    });
    expect(first.kind).toBe('ok');
    if (first.kind !== 'ok') return;

    // 5 unique items total (2026-1482, 2024-0811 deduplicated across HTML+CSV, 2023-0512, RES-2018-041 deduplicated, RES-2019-214).
    expect(first.snapshot.items).toHaveLength(5);
    expect(first.snapshot.votes).toHaveLength(5 + 3 + 2 + 3 + 3);
    expect(first.snapshot.sourceItems).toHaveLength(5);
    expect(first.snapshot.sourceVotes).toHaveLength(16);
    expect(first.snapshot.counts.resolutionsDeduplicated).toBe(1);
    expect(first.snapshot.cursor.newestVoteDate).toBe('2026-12-09');
    for (const v of first.snapshot.votes) {
      expect(localOption(v.value), v.value).not.toBeNull();
    }
    expectNoPersonalData(first.snapshot);

    // Second run stops immediately at page 0 when 2026-1482 is already known -> unchanged!
    const callsBefore = fetcher.requests.length;
    const second = await readBostonRollCalls(ctx, { maxPages: 5 }, first.snapshot);
    expect(second.kind).toBe('unchanged');
    expect(fetcher.requests.length - callsBefore).toBe(1);

    // Server error preserves last-good snapshot cleanly.
    const failing = harness(() => ({ kind: 'error', status: 503, reason: 'http_status' }));
    const failed = await readBostonRollCalls(failing.ctx, { maxPages: 2 }, first.snapshot);
    expect(failed.kind).toBe('failed');
    expect(failed.snapshot).toEqual(first.snapshot);
  });

  it('refuses personal contact data in HTML and CSV inputs', () => {
    const poisonedHtml = `<html><body><main>
      <div class="views-row roll-call-vote">
        <span class="docket-number">2026-9999</span>
        <time datetime="2026-11-01">November 1, 2026</time>
        <h2 class="roll-call-title">Resident resident@example.org at 742 Evergreen Terrace (617-555-0199)</h2>
        <table><tbody>
          <tr><td>resident@example.org</td><td>Yes</td></tr>
          <tr><td>Ruthzee Louijeune</td><td>Yes</td></tr>
          <tr><td>Ed Flynn</td><td>No</td></tr>
        </tbody></table>
      </div>
    </main></body></html>`;
    const counts = { droppedUnknownVote: 0, droppedPersonalData: 0 };
    const parsedHtml = parseBostonRollCallsHtml(poisonedHtml, BOSTON_ROLL_CALLS_URL, counts);
    expect(counts.droppedPersonalData).toBe(1);
    expect(parsedHtml.records).toHaveLength(1);
    expect(parsedHtml.records[0]?.title).toBeNull();
    expect(parsedHtml.records[0]?.votes).toEqual([
      { memberName: 'Ruthzee Louijeune', value: 'Yea' },
      { memberName: 'Ed Flynn', value: 'Nay' },
    ]);
    expectNoPersonalData(parsedHtml);

    const csvCounts = {
      csvRowsRead: 0,
      resolutionsDeduplicated: 0,
      droppedUnknownVote: 0,
      droppedPersonalData: 0,
    };
    const poisonedCsv = [
      'date,docket,subject,councilor,vote',
      '2026-11-01,2026-9998,Call 617-555-0199 for resident@example.org,617-555-0199,Y',
      '2026-11-01,2026-9998,Call 617-555-0199 for resident@example.org,Ruthzee Louijeune,Y',
      '2026-11-01,2026-9998,Call 617-555-0199 for resident@example.org,Ed Flynn,N',
    ].join('\n');
    const parsedCsv = parseBostonCsv(poisonedCsv, 'https://data.boston.gov/test.csv', csvCounts);
    expect(csvCounts.droppedPersonalData).toBe(1);
    expect(parsedCsv[0]?.title).toBeNull();
    expect(parsedCsv[0]?.votes).toHaveLength(2);
    expectNoPersonalData(parsedCsv);
  });
});
