import { looksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { s09Context, scriptFetcher } from '../__fixtures__/s09/zz-s09.ts';
import type { Answer } from '../__fixtures__/s09/zz-s09.ts';
import type { FetchRequest } from '../lib/fetch/types.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { localOption } from './legistar-model.ts';
import {
  ChicagoClerkRequestError,
  chicagoMatterDetailUrl,
  chicagoMatterListUrl,
  parseChicagoMatterDetail,
  parseChicagoMatterList,
  readChicagoClerkVotes,
} from './chicago-clerk.ts';

const JSON_TYPE = 'application/json; charset=utf-8';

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
    expect(s).not.toMatch(/example\.org|312-555|Evergreen/);
  }
}

describe('Chicago City Clerk eLMS alderperson vote reader', () => {
  it('never sends a date filter on /matter and pages newest-first by skip/top', () => {
    const url = new URL(chicagoMatterListUrl({ skip: 0, top: 100 }));
    expect(url.origin).toBe('https://api.chicityclerkelms.chicago.gov');
    expect(url.pathname).toBe('/matter');
    expect(url.searchParams.get('filter')).toBe(
      "actions/any(a: a/votes/any()) and routine eq 'NO'",
    );
    expect(url.searchParams.get('sort')).toBe('introductionDate desc');
    expect(url.searchParams.get('filter')).not.toMatch(/introductionDate|actionDate|ge\s+'?\d{4}/i);
    expect(url.searchParams.get('skip')).toBe('0');
    expect(url.searchParams.get('top')).toBe('100');

    expect(() => chicagoMatterListUrl({ skip: -1 })).toThrow(ChicagoClerkRequestError);
    expect(() => chicagoMatterDetailUrl('../bad')).toThrow(ChicagoClerkRequestError);
  });

  it('pages newest-first, extracts alderperson roll-call votes, stops at known matter ids, and preserves last-good on error', async () => {
    const matterList = {
      data: [
        {
          matterId: 'M-2026-0092',
          recordNumber: 'O2026-0009211',
          title: 'Amendment of Municipal Code Chapter 9-64 regarding transit priority lanes',
          introductionDate: '2026-12-02T00:00:00Z',
          routine: 'NO',
          keyLegislation: 'YES',
          matterCategory: 'Ordinance',
        },
        {
          matterId: 'M-2026-0091',
          recordNumber: 'O2026-0009100',
          title: 'Annual FY2027 municipal appropriation ordinance',
          introductionDate: '2026-11-18T00:00:00Z',
          routine: 'NO',
          keyLegislation: 'YES',
          matterCategory: 'Ordinance',
        },
      ],
    };

    const details: Record<string, unknown> = {
      'M-2026-0092': {
        matterId: 'M-2026-0092',
        recordNumber: 'O2026-0009211',
        title: 'Amendment of Municipal Code Chapter 9-64 regarding transit priority lanes',
        introductionDate: '2026-12-02T00:00:00Z',
        actions: [
          {
            actionId: 'A-9201',
            actionDate: '2026-12-02T00:00:00Z',
            actionByName: 'Committee on Pedestrian and Traffic Safety',
            actionName: 'Recommended Do Pass',
            votes: [
              { personId: '101', personName: 'Daniel La Spata', vote: 'Yea' },
              { personId: '102', personName: 'Carlos Ramirez-Rosa', vote: 'Yea' },
            ],
          },
          {
            actionId: 'A-9202',
            actionDate: '2026-12-09T00:00:00Z',
            actionByName: 'City Council',
            actionName: 'Passed',
            result: 'Passed',
            votes: [
              {
                personId: '101',
                personName: 'Daniel La Spata',
                vote: 'Yea',
                phone: '312-555-0101',
                email: 'ward1@example.org',
              },
              { personId: '102', personName: 'Carlos Ramirez-Rosa', vote: 'Yea' },
              { personId: '103', personName: 'Raymond Lopez', vote: 'Nay' },
              { personId: '104', personName: 'Anthony Napolitano', vote: 'Nay' },
              { personId: '105', personName: 'Emma Mitts', vote: 'Absent' },
              { personId: '106', personName: 'Brendan Reilly', vote: 'Rule 14' },
            ],
          },
        ],
      },
      'M-2026-0091': {
        matterId: 'M-2026-0091',
        recordNumber: 'O2026-0009100',
        title: 'Annual FY2027 municipal appropriation ordinance',
        introductionDate: '2026-11-18T00:00:00Z',
        actions: [
          {
            actionId: 'A-9101',
            actionDate: '2026-11-20T00:00:00Z',
            actionByName: 'City Council',
            actionName: 'Passed',
            result: 'Passed',
            votes: [
              { personId: '101', personName: 'Daniel La Spata', vote: 'Yea' },
              { personId: '103', personName: 'Raymond Lopez', vote: 'Nay' },
            ],
          },
        ],
      },
    };

    const { ctx, fetcher } = harness((url) => {
      if (url.pathname === '/matter') {
        expect(url.searchParams.get('filter')).not.toMatch(/introductionDate|actionDate/i);
        return { body: JSON.stringify(matterList), contentType: JSON_TYPE };
      }
      const id = url.pathname.replace(/^\/matter\//, '');
      const detail = details[id];
      return detail !== undefined
        ? { body: JSON.stringify(detail), contentType: JSON_TYPE }
        : undefined;
    });

    const first = await readChicagoClerkVotes(ctx, { pageSize: 10 });
    expect(first.kind).toBe('ok');
    if (first.kind !== 'ok') return;

    // Committee action is excluded; only City Council floor roll calls are kept.
    expect(first.snapshot.items).toHaveLength(2);
    expect(first.snapshot.votes).toHaveLength(8);
    expect(first.snapshot.sourceItems).toHaveLength(2);
    expect(first.snapshot.sourceVotes).toHaveLength(8);
    expect(first.snapshot.cursor.newestMatterId).toBe('M-2026-0092');
    expect(first.snapshot.cursor.knownMatterIds).toEqual(['M-2026-0091', 'M-2026-0092']);
    for (const v of first.snapshot.votes) {
      expect(localOption(v.value), v.value).not.toBeNull();
    }
    expectNoPersonalData(first.snapshot);

    // Incremental run stops immediately when first matter is already known (no /matter/{id} calls!).
    const callsBefore = fetcher.requests.length;
    const second = await readChicagoClerkVotes(ctx, { pageSize: 10 }, first.snapshot);
    expect(second.kind).toBe('unchanged');
    expect(fetcher.requests.length - callsBefore).toBe(1);

    // HTTP 400 or 503 preserves last-good snapshot cleanly.
    const failing = harness(() => ({ kind: 'error', status: 400, reason: 'http_status' }));
    const failed = await readChicagoClerkVotes(failing.ctx, {}, first.snapshot);
    expect(failed.kind).toBe('failed');
    expect(failed.snapshot).toEqual(first.snapshot);
  });

  it('refuses personal contact data in titles, actions, and voter names', () => {
    const parsedList = parseChicagoMatterList([
      {
        matterId: 'M-999',
        recordNumber: 'O2026-999',
        title: 'Petition from jane@example.org at 742 Evergreen Terrace (312-555-9900)',
        introductionDate: '2026-10-01',
        routine: 'NO',
      },
    ]);
    expect(parsedList[0]?.title).toBeNull();

    const counts = { droppedUnknownVote: 0, droppedPersonalData: 0 };
    const detail = parseChicagoMatterDetail(
      {
        matterId: 'M-999',
        recordNumber: 'O2026-999',
        title: 'Contact jane@example.org at 312-555-9900',
        actions: [
          {
            actionId: 'A-1',
            actionDate: '2026-10-01',
            actionByName: 'City Council',
            actionName: 'Call 312-555-9900',
            votes: [
              { personId: '1', personName: 'jane@example.org', vote: 'Yea' },
              { personId: '2', personName: 'Daniel La Spata', vote: 'Yea' },
              { personId: '3', personName: 'Raymond Lopez', vote: 'Nay' },
            ],
          },
        ],
      },
      'M-999',
      counts,
    );
    expect(counts.droppedPersonalData).toBe(1);
    expect(detail.items[0]?.matterTitle).toBeNull();
    expect(detail.items[0]?.actionName).toBe('Roll Call Vote');
    expect(detail.votes).toHaveLength(2);
    expectNoPersonalData(detail);
    expect(chicagoMatterDetailUrl('M-999')).toBe(
      'https://api.chicityclerkelms.chicago.gov/matter/M-999',
    );
  });
});
