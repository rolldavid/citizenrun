import { looksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { s09Context, scriptFetcher } from '../__fixtures__/s09/zz-s09.ts';
import type { Answer } from '../__fixtures__/s09/zz-s09.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { localOption } from './legistar-model.ts';
import {
  MONTGOMERY_MD_RESOURCE_URL,
  MontgomeryMdRequestError,
  montgomeryMdPageUrl,
  montgomeryMdVoteRows,
  parseMontgomeryMdRows,
} from './montgomery-md-votes.ts';

const JSON_TYPE = 'application/json; charset=utf-8';

function harness(script: (url: URL) => Answer | undefined) {
  const bucket = createMemoryBucket();
  const fetcher = scriptFetcher(bucket, (req) => script(new URL(req.url)));
  return { ctx: s09Context(bucket, fetcher), fetcher };
}

describe('Montgomery County MD County Council Socrata reader', () => {
  it('builds SoQL page URLs and validates caller arguments', () => {
    const url = new URL(
      montgomeryMdPageUrl({
        from: '2026-01-01',
        before: '2027-01-01',
        offset: 0,
        limit: 50,
      }),
    );
    expect(url.origin + url.pathname).toBe(MONTGOMERY_MD_RESOURCE_URL);
    expect(url.searchParams.get('$where')).toBe(
      "action_date >= '2026-01-01T00:00:00' AND action_date < '2027-01-01T00:00:00'",
    );
    expect(url.searchParams.get('$order')).toBe('action_date DESC, bill_no ASC');
    expect(url.searchParams.get('$limit')).toBe('50');
    expect(url.searchParams.get('$offset')).toBe('0');

    expect(() => montgomeryMdPageUrl({ from: '2026-1-1', before: null, offset: 0 })).toThrow(
      MontgomeryMdRequestError,
    );
    expect(() => montgomeryMdPageUrl({ from: '2026-01-01', before: null, offset: -1 })).toThrow(
      MontgomeryMdRequestError,
    );
  });

  it('parses comma-separated yeas/nays/absent/abstain lists and enacted_bill URLs', () => {
    const parsed = parseMontgomeryMdRows([
      {
        item_id: '93001',
        bill_no: '50-26E',
        title: 'Synthetic County Administration - Non-merit Appointments',
        status: 'Enacted',
        action_date: '2026-12-01T00:00:00.000',
        final_vote: '3 Yeas -1 Nays',
        yeas: 'M.Rivers, C.Mercer, T.Hale',
        nays: 'A.Quinn',
        absent: 'J.Blake',
        abstain: 'E.Sutton',
        enacted_bill: {
          url: 'https://apps.montgomerycountymd.gov/CCLLIMS/downloadFilePage.aspx?synthetic_50_26E.pdf',
        },
      },
      {
        bill_no: '51-26',
        title: 'Synthetic Unvoted Placeholder Bill',
        status: 'Action',
        action_date: '2026-12-02T00:00:00.000',
        final_vote: '0 Yeas -0 Nays',
        yeas: 'Blank',
      },
    ]);

    expect(parsed.items).toHaveLength(1);
    expect(parsed.items[0]).toMatchObject({
      itemId: '93001',
      eventDate: '2026-12-01',
      actionName: 'Enacted',
      passed: true,
      resultText: '3 Yeas -1 Nays',
      matterFile: '50-26E',
      eventUrl:
        'https://apps.montgomerycountymd.gov/CCLLIMS/downloadFilePage.aspx?synthetic_50_26E.pdf',
    });
    expect(parsed.votes.map((v) => [v.personName, v.value])).toEqual([
      ['M. Rivers', 'Yea'],
      ['C. Mercer', 'Yea'],
      ['T. Hale', 'Yea'],
      ['A. Quinn', 'Nay'],
      ['J. Blake', 'Absent'],
      ['E. Sutton', 'Abstain'],
    ]);
    for (const v of parsed.votes) {
      expect(localOption(v.value), v.value).not.toBeNull();
      expect(looksPersonal(v.personName)).toBe(false);
    }
    expect(parsed.texts).toHaveLength(1);
  });

  it('pages Socrata rows, strips personal contact values, and enforces [from, before)', async () => {
    const page1 = [
      {
        bill_no: '40-26',
        title: 'Synthetic County Transit Improvement Bill',
        status: 'Enacted',
        action_date: '2026-11-15T00:00:00.000',
        final_vote: '2 Yeas -1 Nays',
        yeas: 'M.Rivers, C.Mercer, member@example.org',
        nays: 'T.Hale',
      },
      {
        bill_no: '39-26',
        title: 'Synthetic Out of Window Bill',
        status: 'Enacted',
        action_date: '2025-11-15T00:00:00.000',
        final_vote: '2 Yeas -0 Nays',
        yeas: 'M.Rivers, C.Mercer',
      },
    ];
    const page2 = [
      {
        bill_no: '38-26',
        title: 'Synthetic Housing Preservation Bill',
        status: 'Failed',
        action_date: '2026-10-10T00:00:00.000',
        final_vote: '1 Yeas -2 Nays',
        yeas: 'M.Rivers',
        nays: 'C.Mercer, T.Hale',
      },
    ];

    const { ctx, fetcher } = harness((url) => {
      const offset = url.searchParams.get('$offset');
      if (offset === '0') return { body: JSON.stringify(page1), contentType: JSON_TYPE };
      if (offset === '2') return { body: JSON.stringify(page2), contentType: JSON_TYPE };
      return { body: '[]', contentType: JSON_TYPE };
    });

    const res = await montgomeryMdVoteRows(ctx, {
      from: '2026-01-01',
      before: '2027-01-01',
      pageSize: 2,
    });
    expect(fetcher.requests).toHaveLength(2);
    expect(res.items.map((i) => i.matterFile)).toEqual(['40-26', '38-26']);
    expect(res.items[1]?.passed).toBe(false);
    expect(res.votes).toHaveLength(6);
    for (const v of res.votes) {
      expect(looksPersonal(v.personName)).toBe(false);
    }
  });
});
