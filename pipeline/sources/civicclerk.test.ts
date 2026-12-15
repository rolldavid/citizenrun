import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { s09Context, scriptFetcher } from '../__fixtures__/s09/zz-s09.ts';
import type { Answer } from '../__fixtures__/s09/zz-s09.ts';
import type { FetchRequest } from '../lib/fetch/types.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  CIVICCLERK_TENANTS,
  CivicclerkRequestError,
  civicclerkEvents,
  civicclerkMeeting,
  civicclerkUrl,
  parseCivicclerkMeeting,
} from './civicclerk.ts';
import { digitsId, localOption } from './legistar-model.ts';
import { LocalSourceError } from './legistar.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__', 'civicclerk');
const JSON_TYPE = 'application/json; odata.metadata=minimal; odata.streaming=true; charset=utf-8';
const TENANT = 'stjosephmo';

// The five newest 2025 St. Joseph council meetings with recorded votes each named a private
// individual (a nominee with a home address, an applicant, a party to a contract) in an item's
// title, so the case runs on a made-up reply in the saved reply's shape: its sections, ids,
// numbers, motions, pass flags and vote counts as saved, every name `Fixture Member <n>`, every
// title `Fixture matter <n>`. Item 14790 (a 6-2-1 vote with a description) is added to it, since
// none of the five meetings recorded a name under no or abstain.
async function meetingReply(): Promise<unknown> {
  return JSON.parse(await readFile(join(FIXTURES, 'zz-stjoseph-meeting.json'), 'utf8')) as unknown; // a made-up reply
}

function harness(script: (url: URL, req: FetchRequest) => Answer | undefined) {
  const bucket = createMemoryBucket();
  const fetcher = scriptFetcher(bucket, (req) => script(new URL(req.url), req));
  return { ctx: s09Context(bucket, fetcher), fetcher };
}

function json(body: unknown): Answer {
  return { body: JSON.stringify(body), contentType: JSON_TYPE };
}

/** A made-up event row with the keys the reader reads, in the reply's shape. */
function eventRow(id: number, agendaId: number, start: string): Record<string, unknown> {
  return {
    id,
    eventName: 'Fixture Council Meeting',
    eventDescription: '',
    eventDate: start,
    startDateTime: start,
    agendaId,
    agendaName: null,
    categoryName: 'City Council',
    isPublished: 'Published',
  };
}

describe('CivicClerk', () => {
  it('the tenant table names the St. Joseph tenant by slug', () => {
    expect(CIVICCLERK_TENANTS).toEqual({
      'civicclerk-stjoseph': 'stjosephmo',
      'civicclerk-pendercounty': 'penderconc',
    });
    expect(civicclerkUrl(TENANT, 'Meetings/1172')).toBe(
      'https://stjosephmo.api.civicclerk.com/v1/Meetings/1172',
    );
    for (const tenant of ['', 'StJoseph', 'a.b', 'x/y', 'a'.repeat(64)]) {
      expect(() => civicclerkUrl(tenant, 'Events')).toThrow(CivicclerkRequestError);
    }
  });

  it('a saved St. Joseph meeting gives one item per motion with names under yes, no and abstain', async () => {
    const { items, votes, texts } = parseCivicclerkMeeting(
      await meetingReply(),
      TENANT,
      '2025-10-28',
    );
    const keys = (agendaItem: number, index: number) =>
      digitsId('civicclerk', `${String(agendaItem)}:${String(index)}`);
    expect(items.map((item) => item.itemId)).toEqual([
      keys(14758, 0),
      keys(14758, 1),
      keys(14759, 0),
      keys(14790, 0),
      keys(14776, 0),
    ]);
    expect(items.map((item) => item.actionName)).toEqual([
      'Approve',
      'Approve',
      'Approve',
      'Approve',
      'Remove',
    ]);
    expect(items[0]).toEqual({
      itemId: keys(14758, 0),
      eventId: '1172',
      eventDate: '2025-10-28',
      bodyId: null,
      actionName: 'Approve',
      passed: true,
      resultText: '1',
      matterId: '14758',
      matterFile: '2025-1012',
      matterTitle: 'Fixture matter 4',
      matterVersion: null,
      agendaNumber: '3.',
      eventUrl: null,
      lastModified: null,
    });
    // Two motions on one agenda item share its matter and get different keys.
    expect(items[0]?.matterId).toBe(items[1]?.matterId);
    expect(items[0]?.itemId).not.toBe(items[1]?.itemId);
    for (const item of items) {
      expect(item.itemId).toMatch(/^[0-9]{1,15}$/);
    }

    expect(votes).toHaveLength(45);
    const split = votes.filter((vote) => vote.itemId === keys(14790, 0));
    expect(split.map((vote) => vote.value)).toEqual([
      'Yes',
      'Yes',
      'Yes',
      'Yes',
      'Yes',
      'Yes',
      'No',
      'No',
      'Abstain',
    ]);
    expect(split.map((vote) => localOption(vote.value))).toEqual([
      'yes',
      'yes',
      'yes',
      'yes',
      'yes',
      'yes',
      'no',
      'no',
      'abstain',
    ]);
    expect(split[6]).toEqual({
      itemId: keys(14790, 0),
      personId: null,
      personName: 'Fixture Member 7',
      value: 'No',
    });
    expect(votes.filter((vote) => vote.value === 'Yes')).toHaveLength(42);

    expect(texts).toEqual([
      {
        matterId: '14758',
        version: null,
        text: null,
        sourceUrl: civicclerkUrl(TENANT, 'Meetings/1172'),
      },
      {
        matterId: '14759',
        version: null,
        text: null,
        sourceUrl: civicclerkUrl(TENANT, 'Meetings/1172'),
      },
      {
        matterId: '14790',
        version: null,
        text: 'Fixture text 1',
        sourceUrl: civicclerkUrl(TENANT, 'Meetings/1172'),
      },
      {
        matterId: '14776',
        version: null,
        text: null,
        sourceUrl: civicclerkUrl(TENANT, 'Meetings/1172'),
      },
    ]);
  });

  it('an item without minutesItemVotes gives nothing', async () => {
    const { items } = parseCivicclerkMeeting(await meetingReply(), TENANT, '2025-10-28');
    expect(items.map((item) => item.matterId)).not.toContain('14810');
    const bare = parseCivicclerkMeeting(
      {
        id: 9,
        items: [
          { id: 1, agendaObjectItemName: 'Fixture matter 1', minutesItemVotes: [] },
          { id: 2, agendaObjectItemName: 'Fixture matter 2', minutesItemVotes: null },
          { id: 3, agendaObjectItemName: 'Fixture matter 3' },
        ],
      },
      TENANT,
      '2025-01-06',
    );
    expect(bare).toEqual({ items: [], votes: [], texts: [] });
  });

  it('pass flags are read as written and never guessed', () => {
    const vote = (passFail: unknown) => ({
      id: 9,
      items: [
        {
          id: 1,
          minutesItemVotes: [
            {
              motionName: ' Deny ',
              passFail,
              yesVotes: [' Fixture Member 1 ', ''],
              noVotes: [],
              abstainVotes: null,
            },
          ],
        },
      ],
    });
    const passed = (passFail: unknown) =>
      parseCivicclerkMeeting(vote(passFail), TENANT, '2025-01-06').items[0]?.passed;
    expect(passed('Pass')).toBe(true);
    expect(passed('FAIL')).toBe(false);
    expect(passed(1)).toBe(true);
    expect(passed(0)).toBeNull();
    expect(passed(2)).toBeNull();
    expect(passed(null)).toBeNull();
    const { items, votes } = parseCivicclerkMeeting(vote('Fail'), TENANT, '2025-01-06');
    expect(items[0]).toMatchObject({ actionName: 'Deny', resultText: 'Fail' });
    expect(votes).toEqual([
      { itemId: items[0]?.itemId, personId: null, personName: 'Fixture Member 1', value: 'Yes' },
    ]);
    expect(() => parseCivicclerkMeeting([], TENANT, '2025-01-06')).toThrow(LocalSourceError);
  });

  it('a meeting is read once through the fetcher as api class', async () => {
    const body = await readFile(join(FIXTURES, 'zz-stjoseph-meeting.json'), 'utf8');
    const { ctx, fetcher } = harness(() => ({ body, contentType: JSON_TYPE }));
    const { items } = await civicclerkMeeting(ctx, TENANT, '1172', '2025-10-28');
    expect(items).toHaveLength(5);
    expect(fetcher.requests.map(({ req }) => [req.class, req.url])).toEqual([
      ['api', 'https://stjosephmo.api.civicclerk.com/v1/Meetings/1172'],
    ]);
    await expect(civicclerkMeeting(ctx, TENANT, '11 72', '2025-10-28')).rejects.toBeInstanceOf(
      CivicclerkRequestError,
    );
    const refused = harness(() => ({ kind: 'challenge', status: 403 }));
    await expect(
      civicclerkMeeting(refused.ctx, TENANT, '1172', '2025-10-28'),
    ).rejects.toMatchObject({
      constructor: LocalSourceError,
      reason: 'challenge',
      status: 403,
    });
  });

  it('events follow next links on the tenant host and keep the asked dates', async () => {
    const next = 'https://stjosephmo.api.civicclerk.com/v1/Events?$skip=15';
    const { ctx, fetcher } = harness((url) =>
      url.searchParams.get('$skip') === '15'
        ? json({
            value: [
              eventRow(1266, 1169, '2025-09-02T17:30:00Z'),
              eventRow(1300, 1190, '2026-01-12T17:30:00Z'),
            ],
          })
        : json({
            '@odata.context': 'https://stjosephmo.api.civicclerk.com/v1/$metadata#Events',
            value: [
              eventRow(1252, 0, '2025-08-28T17:30:00Z'),
              eventRow(1265, 1168, '2025-08-18T17:30:00Z'),
            ],
            '@odata.nextLink': next,
          }),
    );
    const events = await civicclerkEvents(ctx, TENANT, {
      from: '2025-08-01',
      before: '2026-01-01',
    });
    expect(events).toEqual([
      { id: '1252', agendaId: null, date: '2025-08-28', bodyName: 'City Council', url: null },
      { id: '1265', agendaId: '1168', date: '2025-08-18', bodyName: 'City Council', url: null },
      { id: '1266', agendaId: '1169', date: '2025-09-02', bodyName: 'City Council', url: null },
    ]);
    const [first, second] = fetcher.requests.map(({ req }) => new URL(req.url));
    expect(first?.searchParams.get('$filter')).toBe(
      'startDateTime ge 2025-08-01T00:00:00Z and startDateTime lt 2026-01-01T00:00:00Z',
    );
    expect(first?.searchParams.get('$orderby')).toBe('startDateTime');
    expect(second?.href).toBe(next);
    expect(fetcher.requests).toHaveLength(2);
  });

  it('next links on another host are not followed', async () => {
    for (const link of [
      'https://elsewhere.example.test/v1/Events?$skip=15',
      'http://stjosephmo.api.civicclerk.com/v1/Events?$skip=15',
      'https://other.api.civicclerk.com/v1/Events?$skip=15',
      'not a url',
    ]) {
      const { ctx, fetcher } = harness(() =>
        json({ value: [eventRow(1265, 1168, '2025-08-18T17:30:00Z')], '@odata.nextLink': link }),
      );
      const events = await civicclerkEvents(ctx, TENANT, { from: '2025-08-01', before: null });
      expect(events).toHaveLength(1);
      expect(fetcher.requests).toHaveLength(1);
    }
  });

  it('a next link that repeats is read once', async () => {
    const self = 'https://stjosephmo.api.civicclerk.com/v1/Events?$skip=15';
    const { ctx, fetcher } = harness(() =>
      json({ value: [eventRow(1265, 1168, '2025-08-18T17:30:00Z')], '@odata.nextLink': self }),
    );
    await civicclerkEvents(ctx, TENANT, { from: '2025-08-01', before: null });
    expect(fetcher.requests).toHaveLength(2);
    for (const { req } of fetcher.requests) {
      expect(req.class).toBe('api');
      expect(req.url).not.toMatch(/token=|key=/i);
    }
  });
});
