import { looksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { s09Context, scriptFetcher } from '../__fixtures__/s09/zz-s09.ts';
import type { Answer } from '../__fixtures__/s09/zz-s09.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { localOption } from './legistar-model.ts';
import {
  ChicagoElmsRequestError,
  chicagoElmsDetailUrl,
  chicagoElmsListUrl,
  chicagoElmsVoteRows,
  parseChicagoElmsMatterDetail,
  parseChicagoElmsMatterList,
  unwrapChicagoElmsJson,
} from './chicago-elms.ts';

const JSON_TYPE = 'application/json; charset=utf-8';

function harness(script: (url: URL) => Answer | undefined) {
  const bucket = createMemoryBucket();
  const fetcher = scriptFetcher(bucket, (req) => script(new URL(req.url)));
  return { ctx: s09Context(bucket, fetcher), fetcher };
}

describe('Chicago City Council ELMS reader', () => {
  it('builds /matter list and detail URLs without date filters and validates arguments', () => {
    const url = new URL(chicagoElmsListUrl({ skip: 0, top: 50 }));
    expect(url.origin).toBe('https://api.chicityclerkelms.chicago.gov');
    expect(url.pathname).toBe('/matter');
    expect(url.searchParams.get('sort')).toBe('introductionDate desc');
    expect(url.searchParams.get('filter')).toBe('actions/any(a: a/votes/any())');
    expect(url.searchParams.get('top')).toBe('50');
    expect(url.searchParams.get('skip')).toBe('0');

    expect(chicagoElmsDetailUrl('M-2026-0001')).toBe(
      'https://api.chicityclerkelms.chicago.gov/matter/M-2026-0001',
    );
    expect(() => chicagoElmsListUrl({ skip: -1 })).toThrow(ChicagoElmsRequestError);
    expect(() => chicagoElmsDetailUrl('../bad')).toThrow(ChicagoElmsRequestError);
  });

  it('handles both plain objects and double-JSON-encoded string responses', () => {
    const detail = {
      matterId: 'M-2026-1001',
      recordNumber: 'SO2026-0001001',
      title: 'Synthetic Annual Municipal Appropriation Ordinance',
      subStatus: 'Passed as Substitute',
      introductionDate: '2026-12-01T15:45:00+00:00',
      finalActionDate: '2026-12-10T15:45:00+00:00',
      actions: [
        {
          historyId: '92001',
          meetingId: '82001',
          actionDate: '2026-12-10T06:00:00+00:00',
          actionByName: 'City Council',
          actionName: 'Passed',
          votes: [
            { personId: 'P-1', voterName: 'Fixture Member 1', vote: 'Yea' },
            { personId: 'P-2', voterName: 'Fixture Member 2', vote: 'Nay' },
            { personId: 'P-3', voterName: 'Fixture Member 3', vote: 'Rule 14' },
          ],
        },
      ],
    };

    const doubleEncoded = JSON.stringify(detail);
    expect(unwrapChicagoElmsJson(doubleEncoded)).toEqual(detail);
    const fromObject = parseChicagoElmsMatterDetail(detail);
    const fromString = parseChicagoElmsMatterDetail(doubleEncoded);
    expect(fromString).toEqual(fromObject);
    expect(fromString.items).toHaveLength(1);
    expect(fromString.items[0]).toMatchObject({
      itemId: '92001',
      eventId: '82001',
      eventDate: '2026-12-10',
      actionName: 'Passed',
      passed: true,
      matterFile: 'SO2026-0001001',
    });
    expect(fromString.votes.map((v) => [v.personName, v.value])).toEqual([
      ['Fixture Member 1', 'Yea'],
      ['Fixture Member 2', 'Nay'],
      ['Fixture Member 3', 'Not Voting'],
    ]);
    for (const v of fromString.votes) {
      expect(localOption(v.value), v.value).not.toBeNull();
    }
  });

  it('excludes committee votes, drops personal contact info, and filters strictly to [from, before)', async () => {
    const listBody = {
      data: [
        {
          matterId: 'M-2026-2002',
          recordNumber: 'O2026-0002002',
          title: 'Synthetic Transit Priority Corridor Ordinance',
          status: '90-Final',
          subStatus: 'Passed',
          introductionDate: '2026-11-15T00:00:00+00:00',
          finalActionDate: '2026-11-20T00:00:00+00:00',
        },
        {
          matterId: 'M-2025-1999',
          recordNumber: 'O2025-0001999',
          title: 'Synthetic Prior Year Ordinance',
          status: '90-Final',
          subStatus: 'Passed',
          introductionDate: '2025-06-01T00:00:00+00:00',
          finalActionDate: '2025-06-15T00:00:00+00:00',
        },
      ],
    };

    const details: Record<string, unknown> = {
      'M-2026-2002': JSON.stringify({
        matterId: 'M-2026-2002',
        recordNumber: 'O2026-0002002',
        title: 'Synthetic Transit Priority Corridor Ordinance',
        subStatus: 'Passed',
        actions: [
          {
            historyId: '92101',
            actionDate: '2026-11-18T00:00:00+00:00',
            actionByName: 'Committee on Transportation',
            actionName: 'Recommended to Pass',
            votes: [
              { personId: 'P-1', voterName: 'Fixture Member 1', vote: 'Yea' },
              { personId: 'P-2', voterName: 'Fixture Member 2', vote: 'Yea' },
            ],
          },
          {
            historyId: '92102',
            actionDate: '2026-11-20T00:00:00+00:00',
            actionByName: 'City Council',
            actionName: 'Passed',
            votes: [
              { personId: 'P-1', voterName: 'Fixture Member 1', vote: 'Yea' },
              { personId: 'P-2', voterName: 'Fixture Member 2', vote: 'Nay' },
              { personId: 'P-3', voterName: 'member@example.org', vote: 'Yea' },
            ],
          },
        ],
      }),
    };

    const { ctx, fetcher } = harness((url) => {
      if (url.pathname === '/matter') {
        return { body: JSON.stringify(listBody), contentType: JSON_TYPE };
      }
      const id = url.pathname.replace(/^\/matter\//u, '');
      const payload = details[id];
      return payload !== undefined
        ? { body: JSON.stringify(payload), contentType: JSON_TYPE }
        : undefined;
    });

    const res = await chicagoElmsVoteRows(ctx, {
      from: '2026-01-01',
      before: '2026-12-01',
      pageSize: 10,
    });
    expect(res.items).toHaveLength(1);
    expect(res.items[0]?.itemId).toBe('92102');
    expect(res.votes).toHaveLength(2);
    expect(res.texts).toHaveLength(1);
    // The 2025 matter was skipped without fetching its detail endpoint.
    expect(fetcher.requests.map((r) => new URL(r.req.url).pathname)).toEqual([
      '/matter',
      '/matter/M-2026-2002',
    ]);
    for (const v of res.votes) {
      expect(looksPersonal(v.personName)).toBe(false);
    }

    const listFromStr = parseChicagoElmsMatterList(JSON.stringify(listBody));
    expect(listFromStr).toHaveLength(2);
  });
});
