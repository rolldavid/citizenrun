import type {
  PersonDetail,
  PersonQuotePage,
  PersonRecord,
  RecordVoteRow,
  RecordVoteRowPage,
} from '@citizenrun/shared';
import {
  getGetMeasureQueryKey,
  getGetPersonRecordQueryKey,
  getListPersonRecordVotesInfiniteQueryKey,
} from '@citizenrun/shared/api';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resetSessionPresence, setSessionPresence } from '@/lib/session-state';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, RecordedRequest, StubReply, StubRoute } from '@/test/api-stub';
import { queryClientFake } from '@/test/platform/query-client';
import { renderHookWithClient } from '@/test/render-hook';

import { usePersonRecordVotesPages } from '../data/votes';

import {
  DANA,
  HOUSE,
  LEE,
  SENATE,
  TOPIC_A,
  body,
  family,
  line,
  personDetail,
  quote,
  record,
  topic,
} from './record-fixture-builders';
import type { FixtureTopic } from './record-fixture-builders';
import type { RecordIssueReadyData, RecordIssueViewModel } from './record-issue.types';
import type { ItemFocus } from './shared.types';
import { useMeasureViewModel } from './use-measure-view-model';
import { useRecordIssueViewModel } from './use-record-issue-view-model';
import { useRecordSection } from './use-record-section';
import { dayBefore, measureDetail, measureLabel, rollCall, voteRow } from './vote-fixture-builders';

vi.mock('expo-constants', () => ({
  default: { expoConfig: { extra: { variant: 'development' } } },
}));

// The routes accept real issue ids only.
const CLIMATE: FixtureTopic = { ...TOPIC_A, issueId: 'climate', name: 'Fixture climate topic' };

const ID = DANA.id;
const PERSON_PATH = `/v1/people/${DANA.slug}`;
const RECORD_PATH = `/v1/people/${ID}/record`;
const VOTES_PATH = `/v1/people/${ID}/record/climate/votes`;
const QUOTES_PATH = `/v1/people/${ID}/quotes`;
const LEE_RECORD_PATH = `/v1/people/${LEE.id}/record`;
const LEE_VOTES_PATH = `${LEE_RECORD_PATH}/climate/votes`;
const REPORTS_PATH = '/v1/record-reports';
const OFFICIAL = 'https://legislature.example.org/votes/301';
const FORM = { reason: 'wrong_value', sourceUrl: OFFICIAL, note: null } as const;
const HELD = json(201, { id: 'r1', held: true, dueAt: '2026-11-23T17:00:00.000Z' });

const PERSON: PersonDetail = personDetail();

const CURRENT_QUOTE = quote({ topic: CLIMATE });

function climateRecord(bodies = [body({ body: SENATE })]): PersonRecord {
  return record({
    bodies,
    topics: [topic({ topic: CLIMATE, listedCount: 25, largerCount: 1, ownWords: CURRENT_QUOTE })],
  });
}

function leeRoutes(votes: StubRoute['reply']): StubRoute[] {
  return [
    {
      method: 'GET',
      path: `/v1/people/${LEE.slug}`,
      reply: json(200, personDetail({ person: LEE })),
    },
    {
      method: 'GET',
      path: LEE_RECORD_PATH,
      reply: json(
        200,
        record({
          person: LEE,
          bodies: [body({ body: SENATE }), body({ body: HOUSE })],
          topics: [topic({ topic: CLIMATE, person: LEE, listedCount: 2, largerCount: 1 })],
        }),
      ),
    },
    { method: 'GET', path: LEE_VOTES_PATH, reply: votes },
  ];
}

/** Rows ZZ n to ZZ n+count-1, newest first unless `shuffle` puts them out of date order. */
function rows(start: number, count: number, group: 'votes' | 'larger' = 'votes'): RecordVoteRow[] {
  return Array.from({ length: count }, (_each, index) =>
    voteRow({ n: start + index, topic: CLIMATE, date: dayBefore(start + index - 300), group }),
  );
}

const PAGE_ONE: RecordVoteRowPage = { items: rows(300, 20), nextCursor: 'cursor-2' };
const PAGE_TWO: RecordVoteRowPage = { items: rows(320, 5), nextCursor: null };
const LARGER: RecordVoteRowPage = { items: rows(400, 1, 'larger'), nextCursor: null };

let stub: ApiStub;

function votePages(request: RecordedRequest): StubReply {
  if (request.query.group === 'larger') return json(200, LARGER);
  return json(200, request.query.cursor === 'cursor-2' ? PAGE_TWO : PAGE_ONE);
}

function answer(
  input: {
    record?: PersonRecord;
    votes?: StubRoute['reply'];
    quotes?: PersonQuotePage;
    more?: readonly StubRoute[];
  } = {},
): void {
  const quotes: PersonQuotePage = {
    items: [quote({ topic: CLIMATE, current: false })],
    nextCursor: null,
  };
  stub.use([
    { method: 'GET', path: PERSON_PATH, reply: json(200, PERSON) },
    { method: 'GET', path: RECORD_PATH, reply: json(200, input.record ?? climateRecord()) },
    { method: 'GET', path: VOTES_PATH, reply: input.votes ?? votePages },
    { method: 'GET', path: QUOTES_PATH, reply: json(200, input.quotes ?? quotes) },
    ...(input.more ?? []),
  ]);
}

function gets(path: string): RecordedRequest[] {
  return stub.requests.filter((request) => request.method === 'GET' && request.path === path);
}

function delayResponse(matches: (url: URL, method: string) => boolean): () => void {
  const fetch = globalThis.fetch;
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const response = await fetch(input, init);
    const url = new URL(input instanceof Request ? input.url : input);
    if (matches(url, init?.method ?? 'GET')) await gate;
    return response;
  });
  return release;
}

function delayReport(): () => void {
  return delayResponse((_, method) => method === 'POST');
}

function render(
  input: {
    slug?: string;
    issueId?: string;
    focus?: ItemFocus;
    body?: string | null;
    group?: 'votes' | 'larger' | null;
  } = {},
) {
  return renderHookWithClient(
    (page: { slug: string; issueId: string }) =>
      useRecordIssueViewModel({
        ...page,
        focus: input.focus ?? null,
        body: input.body ?? null,
        group: input.group ?? null,
      }),
    { initialProps: { slug: input.slug ?? DANA.slug, issueId: input.issueId ?? 'climate' } },
  );
}

function readyOf(vm: RecordIssueViewModel): RecordIssueReadyData {
  if (vm.status !== 'ready') {
    throw new Error(`expected ready, got ${vm.status}`);
  }
  return vm.data;
}

async function settle(): Promise<void> {
  await act(async () => {
    for (let round = 0; round < 10; round += 1) {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 0);
      });
    }
  });
}

/** Renders, then waits until the selected group's first page is in. */
async function renderReady(input: Parameters<typeof render>[0] = {}) {
  const hook = render(input);
  await waitFor(() => {
    expect(readyOf(hook.result.current).votes.items.length).toBeGreaterThan(0);
  });
  return hook;
}

async function pendingVoteReport(type: 'member_vote' | 'measure_label') {
  const hook = await renderReady();
  const current = () => readyOf(hook.result.current);
  const row = current().votes.items[0];
  const target = row?.reportTargets.find((item) => item.targetType === type);
  if (!row || !target) throw new Error('missing vote report target');
  const confirm = delayReport();
  act(() => {
    current().section.report.onOpen({ ...target, subject: row.measure.identifier });
  });
  act(() => {
    current().section.report.onSubmit(FORM);
  });
  await waitFor(() => {
    expect(stub.requests.at(-1)?.body).toEqual({ ...FORM, ...target });
  });
  return { hook, current, confirm };
}

beforeEach(() => {
  stub = installApiStub([]);
  configureTestApiClient();
});

afterEach(() => {
  vi.unstubAllGlobals();
  queryClientFake.reset();
  resetSessionPresence();
});

describe('useRecordIssueViewModel', () => {
  it('an unknown issue is not found without a votes request', async () => {
    answer();
    const hook = render({ issueId: 'transit' });
    await waitFor(() => {
      expect(hook.result.current).toEqual({ status: 'notFound' });
    });
    await settle();
    expect(gets(RECORD_PATH)).toHaveLength(1);
    expect(stub.requests.filter((request) => request.path.endsWith('/votes'))).toEqual([]);
  });

  it('a person whose Record does not show is not found', async () => {
    stub.use([{ method: 'GET', path: PERSON_PATH, reply: json(200, { ...PERSON, record: null }) }]);
    const hook = render();
    await waitFor(() => {
      expect(hook.result.current).toEqual({ status: 'notFound' });
    });
    expect(gets(RECORD_PATH)).toEqual([]);
  });

  it('a 404 from the votes route is not found', async () => {
    answer({ votes: apiError(404, 'not_found') });
    const hook = render();
    await waitFor(() => {
      expect(hook.result.current).toEqual({ status: 'notFound' });
    });
  });

  it('one body sends no bodyKey', async () => {
    answer();
    await renderReady();
    expect(gets(VOTES_PATH)[0]?.query).toEqual({ group: 'votes', limit: '20' });
  });

  it('two bodies send the selected one', async () => {
    answer({
      record: climateRecord([body({ body: SENATE }), body({ body: HOUSE, stage: 'listed' })]),
    });
    const hook = await renderReady({ body: 'zz-house' });
    expect(gets(VOTES_PATH)[0]?.query).toEqual({
      bodyKey: 'zz-house',
      group: 'votes',
      limit: '20',
    });
    expect(readyOf(hook.result.current).bodyKey).toBe('zz-house');
    act(() => {
      readyOf(hook.result.current).onSelectBody('zz-senate');
    });
    await waitFor(() => {
      expect(gets(VOTES_PATH).map((request) => request.query.bodyKey)).toEqual([
        'zz-house',
        'zz-senate',
      ]);
    });
    expect(readyOf(hook.result.current).bodyKey).toBe('zz-senate');
  });

  it('keeps manual choices on refresh and starts a new person at the requested office and group', async () => {
    const senate = voteRow({ topic: CLIMATE, person: LEE });
    const house = voteRow({ topic: CLIMATE, person: LEE, body: HOUSE, group: 'larger' });
    answer({
      record: climateRecord([body({ body: SENATE }), body({ body: HOUSE })]),
      more: leeRoutes(({ query }) =>
        json(200, { items: [query.bodyKey === SENATE.key ? senate : house], nextCursor: null }),
      ),
    });
    const hook = await renderReady({ body: SENATE.key, group: 'votes' });
    const current = () => readyOf(hook.result.current);
    act(() => {
      current().onSelectBody(HOUSE.key);
      current().onSelectGroup('larger');
    });
    await waitFor(() => {
      expect(current().votes.items).toEqual(LARGER.items);
    });
    act(() => {
      current().onRefresh();
    });
    await waitFor(() => {
      expect(hook.client.isFetching()).toBe(0);
    });
    expect(current()).toMatchObject({ bodyKey: HOUSE.key, group: 'larger' });
    hook.rerender({ slug: LEE.slug, issueId: CLIMATE.issueId });
    await waitFor(() => {
      expect(current().votes.items).toHaveLength(1);
    });
    expect(gets(LEE_VOTES_PATH).map(({ query }) => query)).toEqual([
      { bodyKey: SENATE.key, group: 'votes', limit: '20' },
    ]);
    expect(current()).toMatchObject({
      bodyKey: SENATE.key,
      group: 'votes',
      votes: { items: [senate] },
    });
  });

  it('restarts a linked vote lookup on another issue of the same person', async () => {
    const transit = { ...CLIMATE, issueId: 'transit' };
    const target = voteRow({ topic: transit, group: 'larger' });
    const transitPath = `${RECORD_PATH}/transit/votes`;
    answer({
      record: record({
        bodies: [body({ body: SENATE }), body({ body: HOUSE })],
        topics: [CLIMATE, transit].map((issue) => topic({ topic: issue, largerCount: 1 })),
      }),
      votes: json(200, { items: [voteRow({ topic: CLIMATE })], nextCursor: null }),
      more: [
        {
          method: 'GET',
          path: transitPath,
          reply: ({ query }) =>
            json(200, { items: query.group === 'larger' ? [target] : [], nextCursor: null }),
        },
      ],
    });
    const hook = await renderReady({ focus: { param: 'vote', value: target.rollCallKey } });
    const current = () => readyOf(hook.result.current);
    act(() => {
      current().onSelectBody(HOUSE.key);
    });
    hook.rerender({ slug: DANA.slug, issueId: transit.issueId });
    await waitFor(() => {
      expect(current().votes.items).toEqual([target]);
    });
    expect(gets(transitPath).map(({ query }) => [query.bodyKey, query.group])).toEqual([
      [SENATE.key, 'votes'],
      [SENATE.key, 'larger'],
    ]);
  });

  it('votes page 20 at a time', async () => {
    answer();
    const hook = await renderReady();
    expect(gets(VOTES_PATH).map((request) => request.query)).toEqual([
      { group: 'votes', limit: '20' },
    ]);
    expect(readyOf(hook.result.current).votes).toMatchObject({ status: 'ready' });
    expect(readyOf(hook.result.current).votes.items).toHaveLength(20);
    act(() => {
      readyOf(hook.result.current).votes.onEndReached();
    });
    await waitFor(() => {
      expect(readyOf(hook.result.current).votes.status).toBe('end');
    });
    expect(gets(VOTES_PATH).map((request) => request.query.cursor)).toEqual([
      undefined,
      'cursor-2',
    ]);
    expect(readyOf(hook.result.current).votes.items).toHaveLength(25);
  });

  it('the larger group loads only when chosen', async () => {
    answer();
    const hook = await renderReady();
    await settle();
    expect(gets(VOTES_PATH).some((request) => request.query.group === 'larger')).toBe(false);
    act(() => {
      readyOf(hook.result.current).onSelectGroup('larger');
    });
    await waitFor(() => {
      expect(readyOf(hook.result.current).votes.items.map((row) => row.group)).toEqual(['larger']);
    });
    expect(gets(VOTES_PATH).filter((request) => request.query.group === 'larger')).toHaveLength(1);
    expect(readyOf(hook.result.current).group).toBe('larger');
  });

  it("order is the server's", async () => {
    // Rows out of date order stay as given: no client sort.
    const shuffled = [...rows(300, 3)].reverse();
    answer({ votes: json(200, { items: shuffled, nextCursor: null }) });
    const hook = await renderReady();
    expect(readyOf(hook.result.current).votes.items.map((row) => row.rollCallKey)).toEqual(
      shuffled.map((row) => row.rollCallKey),
    );
  });

  it('a focused vote on page two costs two requests', async () => {
    answer();
    const target = PAGE_TWO.items[2];
    if (target === undefined) throw new Error('page two has rows');
    const hook = render({ focus: { param: 'vote', value: target.rollCallKey } });
    await waitFor(() => {
      expect(readyOf(hook.result.current).votes.items).toHaveLength(25);
    });
    await settle();
    expect(gets(VOTES_PATH).map((request) => request.query.cursor)).toEqual([
      undefined,
      'cursor-2',
    ]);
    expect(readyOf(hook.result.current).focus).toEqual({
      param: 'vote',
      value: target.rollCallKey,
    });
    expect(readyOf(hook.result.current).group).toBe('votes');
  });

  it('a focused vote not among votes switches to larger once', async () => {
    answer();
    const target = LARGER.items[0];
    if (target === undefined) throw new Error('the larger group has a row');
    const hook = render({ focus: { param: 'vote', value: target.rollCallKey } });
    await waitFor(() => {
      expect(readyOf(hook.result.current).group).toBe('larger');
    });
    await waitFor(() => {
      expect(readyOf(hook.result.current).votes.items.map((row) => row.rollCallKey)).toEqual([
        target.rollCallKey,
      ]);
    });
    await settle();
    expect(gets(VOTES_PATH).map((request) => [request.query.group, request.query.cursor])).toEqual([
      ['votes', undefined],
      ['votes', 'cursor-2'],
      ['larger', undefined],
    ]);
  });

  it('a focused vote in no group stops at the end of the larger bills', async () => {
    answer();
    const hook = render({ focus: { param: 'vote', value: 'openstates:ocd-vote/missing' } });
    await waitFor(() => {
      expect(readyOf(hook.result.current).group).toBe('larger');
    });
    await settle();
    expect(gets(VOTES_PATH)).toHaveLength(3);
    // The reader goes back to the votes: the focus pages no further and never switches again.
    act(() => {
      readyOf(hook.result.current).onSelectGroup('votes');
    });
    await settle();
    expect(readyOf(hook.result.current).group).toBe('votes');
    expect(gets(VOTES_PATH).filter((request) => request.query.group === 'larger')).toHaveLength(1);
    expect(new Set(gets(VOTES_PATH).map((request) => request.query.cursor ?? 'first'))).toEqual(
      new Set(['first', 'cursor-2']),
    );
  });

  it('a group given by the link is kept', async () => {
    answer();
    const hook = render({
      focus: { param: 'vote', value: 'openstates:ocd-vote/missing' },
      group: 'votes',
    });
    await waitFor(() => {
      expect(readyOf(hook.result.current).votes.status).toBe('end');
    });
    await settle();
    expect(readyOf(hook.result.current).group).toBe('votes');
    expect(gets(VOTES_PATH).some((request) => request.query.group === 'larger')).toBe(false);
  });

  it('an older quote opens the history', async () => {
    answer();
    const hook = await renderReady({ focus: { param: 'quote', value: 'an-older-statement' } });
    await waitFor(() => {
      expect(readyOf(hook.result.current).section.quoteHistory.issueId).toBe('climate');
    });
    await waitFor(() => {
      expect(gets(QUOTES_PATH)).toHaveLength(1);
    });
    expect(gets(QUOTES_PATH)[0]?.query).toEqual({ issueId: 'climate', limit: '20' });
  });

  it('the current quote opens nothing', async () => {
    answer();
    const hook = await renderReady({
      focus: { param: 'quote', value: CURRENT_QUOTE.reportTarget.targetKey },
    });
    await settle();
    expect(readyOf(hook.result.current).section.quoteHistory.issueId).toBeNull();
    expect(gets(QUOTES_PATH)).toEqual([]);
  });

  it.each(['cached', 'pending', 'cancelled'])(
    'applies a quote hold from history to a %s record until a later review',
    async (state) => {
      const held = quote({ topic: CLIMATE, quote: '', underReview: true });
      answer({
        quotes: { items: [held], nextCursor: null },
        more: leeRoutes(json(200, { items: [], nextCursor: null })),
      });
      const hook = await renderReady();
      const current = () => readyOf(hook.result.current);
      expect(current().topic.ownWords).toEqual(CURRENT_QUOTE);
      const release = delayResponse((url) => url.pathname === RECORD_PATH);
      if (state !== 'cached') {
        act(() => {
          current().onRefresh();
        });
        await waitFor(() => {
          expect(gets(RECORD_PATH)).toHaveLength(2);
        });
      }
      act(() => {
        current().section.quoteHistory.onOpen(CLIMATE.issueId);
      });
      await waitFor(() => {
        expect(current().section.quoteHistory.quotes.items).toEqual([held]);
      });
      expect(current().topic.ownWords).toEqual(held);
      if (state === 'cancelled') {
        hook.rerender({ slug: LEE.slug, issueId: CLIMATE.issueId });
        await waitFor(() => {
          expect(current().person.id).toBe(LEE.id);
          expect(current().section.quoteHistory.issueId).toBeNull();
          expect(hook.client.isFetching()).toBe(0);
        });
        act(() => {
          queryClientFake.setOnline(false);
        });
        hook.rerender({ slug: DANA.slug, issueId: CLIMATE.issueId });
      }
      release();
      await waitFor(() => {
        expect(hook.client.isFetching()).toBe(0);
      });
      expect(current().topic.ownWords).toEqual(held);
      act(() => {
        if (state === 'cancelled') queryClientFake.setOnline(true);
        else current().onRefresh();
      });
      await waitFor(() => {
        expect(current().topic.ownWords).toEqual(CURRENT_QUOTE);
      });
    },
  );

  it.each(['cached', 'pending'])(
    'applies a quote hold from a record refresh to %s history, including offline',
    async (state) => {
      const earlier = quote({
        topic: CLIMATE,
        current: false,
        quote: 'Earlier statement.',
        reportTarget: { ...CURRENT_QUOTE.reportTarget, targetKey: 'earlier' },
      });
      const held = quote({ topic: CLIMATE, quote: '', underReview: true });
      answer({ quotes: { items: [CURRENT_QUOTE, earlier], nextCursor: null } });
      const hook = await renderReady();
      const current = () => readyOf(hook.result.current);
      const release = delayResponse((url) => state === 'pending' && url.pathname === QUOTES_PATH);
      act(() => {
        current().section.quoteHistory.onOpen(CLIMATE.issueId);
      });
      await waitFor(() => {
        expect(gets(QUOTES_PATH)).toHaveLength(1);
        expect(current().section.quoteHistory.quotes.items).toEqual(
          state === 'cached' ? [CURRENT_QUOTE, earlier] : [],
        );
      });
      if (state === 'cached')
        act(() => {
          current().section.quoteHistory.onClose();
        });
      answer({
        record: {
          ...climateRecord(),
          topics: [topic({ topic: CLIMATE, ownWords: held })],
        },
      });
      act(() => {
        current().onRefresh();
      });
      await waitFor(() => {
        expect(current().topic.ownWords).toEqual(held);
      });
      release();
      await waitFor(() => {
        expect(hook.client.isFetching()).toBe(0);
      });
      act(() => {
        queryClientFake.setOnline(false);
        current().section.quoteHistory.onOpen(CLIMATE.issueId);
      });
      await waitFor(() => {
        expect(current().section.quoteHistory.quotes.items).toEqual([held, earlier]);
      });
      expect(gets(QUOTES_PATH)).toHaveLength(1);
    },
  );

  it('redacts the exact quote in a pending history and accepts a later reviewed record', async () => {
    setSessionPresence('present');
    const earlier = quote({
      topic: CLIMATE,
      current: false,
      quote: 'An earlier statement.',
      reportTarget: { ...CURRENT_QUOTE.reportTarget, targetKey: 'earlier' },
    });
    answer({
      quotes: { items: [CURRENT_QUOTE, earlier], nextCursor: null },
      more: [{ method: 'POST', path: REPORTS_PATH, reply: HELD }],
    });
    const hook = await renderReady();
    const current = () => readyOf(hook.result.current);
    const release = delayResponse((url) => url.pathname === QUOTES_PATH);
    act(() => {
      current().section.quoteHistory.onOpen(CLIMATE.issueId);
      current().section.report.onOpen({ ...CURRENT_QUOTE.reportTarget, subject: CLIMATE.name });
    });
    await waitFor(() => {
      expect(gets(QUOTES_PATH)).toHaveLength(1);
    });
    act(() => {
      current().section.report.onSubmit({ ...FORM, reason: 'not_theirs' });
    });
    const held = {
      ...CURRENT_QUOTE,
      quote: '',
      line: line('record.under_review'),
      underReview: true,
    };
    await waitFor(() => {
      expect(current().section.report.status).toBe('sent');
      expect(current().topic.ownWords).toEqual(held);
    });
    release();
    await waitFor(() => {
      expect(current().section.quoteHistory.quotes.items).toEqual([held, earlier]);
      expect(hook.client.isFetching()).toBe(0);
    });
    expect(current().topic.ownWords).toEqual(held);
    act(() => {
      current().onRefresh();
    });
    await waitFor(() => {
      expect(current().topic.ownWords).toEqual(CURRENT_QUOTE);
    });
  });

  it('keeps a quote held through a cached history refresh after the reporter changes people', async () => {
    setSessionPresence('present');
    const held = quote({ topic: CLIMATE, quote: '', underReview: true });
    const other = quote({ topic: CLIMATE, person: LEE, quote: 'Another statement.' });
    answer({
      quotes: { items: [CURRENT_QUOTE], nextCursor: null },
      more: [
        ...leeRoutes(json(200, { items: [], nextCursor: null })),
        {
          method: 'GET',
          path: `/v1/people/${LEE.id}/quotes`,
          reply: json(200, { items: [other], nextCursor: null }),
        },
        { method: 'POST', path: REPORTS_PATH, reply: HELD },
      ],
    });
    const reader = await renderReady();
    const history = () => readyOf(reader.result.current).section.quoteHistory;
    act(() => {
      history().onOpen(CLIMATE.issueId);
    });
    await waitFor(() => {
      expect(history().quotes.items).toEqual([CURRENT_QUOTE]);
    });
    const reporter = await renderReady();
    const current = () => readyOf(reporter.result.current);
    const confirm = delayReport();
    act(() => {
      current().section.report.onOpen({ ...CURRENT_QUOTE.reportTarget, subject: CLIMATE.name });
    });
    act(() => {
      current().section.report.onSubmit({ ...FORM, reason: 'not_theirs' });
    });
    await waitFor(() => {
      expect(stub.requests.at(-1)?.method).toBe('POST');
    });
    const release = delayResponse((url) => url.pathname === QUOTES_PATH);
    act(() => {
      history().onClose();
    });
    act(() => {
      history().onOpen(CLIMATE.issueId);
    });
    await waitFor(() => {
      expect(gets(QUOTES_PATH)).toHaveLength(2);
      expect(history().quotes.items).toEqual([CURRENT_QUOTE]);
    });
    reporter.rerender({ slug: LEE.slug, issueId: CLIMATE.issueId });
    await waitFor(() => {
      expect(current().person.id).toBe(LEE.id);
    });
    act(() => {
      current().section.quoteHistory.onOpen(CLIMATE.issueId);
    });
    await waitFor(() => {
      expect(current().section.quoteHistory.quotes.items).toEqual([other]);
    });
    confirm();
    await waitFor(() => {
      expect(history().quotes.items).toEqual([held]);
      expect(readyOf(reader.result.current).topic.ownWords).toEqual(held);
    });
    release();
    await waitFor(() => {
      expect(reader.client.isFetching()).toBe(0);
    });
    expect(history().quotes.items).toEqual([held]);
    expect(current().section.quoteHistory.quotes.items).toEqual([other]);
    expect(current().section.report.target).toBeNull();
  });

  it('a held report refetches the record and the votes', async () => {
    setSessionPresence('present');
    answer({
      votes: json(200, { items: rows(300, 3), nextCursor: null }),
      more: [
        {
          method: 'POST',
          path: REPORTS_PATH,
          reply: json(201, { id: 'r1', held: true, dueAt: '2026-11-23T17:00:00.000Z' }),
        },
      ],
    });
    const hook = await renderReady();
    await settle();
    expect(gets(RECORD_PATH)).toHaveLength(1);
    expect(gets(VOTES_PATH)).toHaveLength(1);
    const row = readyOf(hook.result.current).votes.items[0];
    const voteTarget = row?.reportTargets[0];
    if (voteTarget === undefined) throw new Error('the row has a vote target');
    act(() => {
      readyOf(hook.result.current).section.report.onOpen({ ...voteTarget, subject: 'ZZ 300' });
    });
    act(() => {
      readyOf(hook.result.current).section.report.onSubmit({
        reason: 'wrong_value',
        sourceUrl: OFFICIAL,
        note: null,
      });
    });
    await waitFor(() => {
      expect(readyOf(hook.result.current).section.report.status).toBe('sent');
    });
    await settle();
    expect(gets(RECORD_PATH)).toHaveLength(2);
    expect(gets(VOTES_PATH)).toHaveLength(2);
    // The larger group was never enabled, so it was not asked for.
    expect(gets(VOTES_PATH).every((request) => request.query.group === 'votes')).toBe(true);
  });

  it.each([
    { cached: true, sending: false },
    { cached: false, sending: false },
    { cached: true, sending: true },
    { cached: false, sending: true },
  ])(
    'keeps vote reports with their person (cached=$cached, sending=$sending)',
    async ({ cached, sending }) => {
      setSessionPresence('present');
      const otherRecord = `/v1/people/${LEE.id}/record`;
      const otherVotes = `${otherRecord}/climate/votes`;
      const first = voteRow({ topic: CLIMATE });
      const second = voteRow({ topic: CLIMATE, person: LEE });
      const leeRecord = record({
        person: LEE,
        bodies: [body({ body: SENATE })],
        topics: [topic({ topic: CLIMATE, person: LEE, listedCount: 1 })],
      });
      const target = first.reportTargets[0];
      if (!target) throw new Error('missing vote target');
      answer({
        votes: json(200, { items: [first], nextCursor: null }),
        more: [
          {
            method: 'GET',
            path: `/v1/people/${LEE.slug}`,
            reply: json(200, personDetail({ person: LEE })),
          },
          { method: 'GET', path: otherRecord, reply: json(200, leeRecord) },
          {
            method: 'GET',
            path: otherVotes,
            reply: json(200, { items: [second], nextCursor: null }),
          },
          { method: 'POST', path: REPORTS_PATH, reply: HELD },
        ],
      });
      const hook = renderHookWithClient(
        (slug: string) =>
          useRecordIssueViewModel({
            slug,
            issueId: 'climate',
            body: null,
            group: null,
            focus: null,
          }),
        { initialProps: cached ? LEE.slug : DANA.slug },
      );
      const current = () => readyOf(hook.result.current);
      if (cached) {
        await waitFor(() => {
          expect(current().votes.items).toEqual([second]);
        });
        hook.rerender(DANA.slug);
      }
      await waitFor(() => {
        expect(current().votes.items).toEqual([first]);
      });
      act(() => {
        current().section.report.onOpen({ ...target, subject: first.measure.identifier });
      });
      const draft = current().section.report;
      expect(draft.target?.targetKey).toBe(target.targetKey);
      const release = delayReport();
      if (sending) {
        act(() => {
          draft.onSubmit(FORM);
        });
        await waitFor(() => {
          expect(stub.requests.at(-1)?.method).toBe('POST');
        });
      }
      hook.rerender(LEE.slug);
      await waitFor(() => {
        expect(current().votes.items).toEqual([second]);
        expect(hook.client.isFetching()).toBe(0);
      });
      expect(current().section.report.target).toBeNull();
      act(() => {
        draft.onSubmit(FORM);
        current().section.report.onSubmit(FORM);
        release();
      });
      await waitFor(() => {
        expect(hook.client.isMutating()).toBe(0);
      });
      await settle();
      expect(
        stub.requests.filter(({ method }) => method === 'POST').map(({ body }) => body),
      ).toEqual(sending ? [{ ...FORM, ...target }] : []);
      expect(gets(otherRecord)).toHaveLength(cached ? 2 : 1);
      expect(gets(otherVotes)).toHaveLength(cached ? 2 : 1);
      // A confirmed hold reads the reported person's summary again while the reader is online,
      // though no view shows it now, so its counts never keep the held row.
      expect(gets(RECORD_PATH)).toHaveLength(sending ? 2 : 1);
      expect(gets(VOTES_PATH)).toHaveLength(1);
      expect(current().section.report).toMatchObject({
        target: null,
        status: 'idle',
        result: null,
      });
      expect(current().votes.items).toEqual([second]);
      queryClientFake.setOnline(false);
      hook.rerender(DANA.slug);
      expect(current().votes.items[0]).toMatchObject(
        sending ? { underReview: true, option: null, label: null } : first,
      );
    },
  );

  it.each(['cached', 'pending', 'refreshing'])(
    'protects a %s vote when another member receives a measure hold, then accepts a reviewed page',
    async (state) => {
      const first = voteRow({ topic: CLIMATE, sourceQuote: 'Minutes naming the member' });
      const other = voteRow({ topic: CLIMATE, n: 102 });
      const secondVote = voteRow({ topic: CLIMATE, person: LEE, option: 'no' });
      const held = voteRow({
        topic: CLIMATE,
        person: LEE,
        option: 'no',
        underReview: true,
        label: null,
        counted: null,
      });
      let reviewed = false;
      answer({
        votes: json(200, { items: [first, other], nextCursor: null }),
        more: leeRoutes(() =>
          json(200, { items: [reviewed ? secondVote : held], nextCursor: null }),
        ),
      });
      let delay = state === 'pending';
      const release = delayResponse((url) => delay && url.pathname === VOTES_PATH);
      const hook = render();
      const current = () => readyOf(hook.result.current);
      await waitFor(() => {
        expect(gets(VOTES_PATH)).toHaveLength(1);
        expect(current().votes.items).toEqual(state === 'pending' ? [] : [first, other]);
      });
      const measure = measureDetail({ rollCalls: [rollCall({ sourceQuote: first.sourceQuote })] });
      const key = getGetMeasureQueryKey(measure.slug);
      hook.client.setQueryData(key, measure);
      if (state === 'refreshing') {
        delay = true;
        act(() => {
          current().onRefresh();
        });
        await waitFor(() => {
          expect(gets(VOTES_PATH)).toHaveLength(2);
        });
      }
      const second = state === 'cached' ? hook : render({ slug: LEE.slug });
      if (state === 'cached') second.rerender({ slug: LEE.slug, issueId: CLIMATE.issueId });
      await waitFor(() => {
        expect(readyOf(second.result.current).votes.items).toEqual([held]);
      });
      if (state === 'refreshing') {
        await waitFor(() => {
          expect(current().votes.items[0]).toMatchObject({
            option: 'yes',
            underReview: true,
            label: null,
            sourceQuote: null,
          });
        });
        hook.rerender({ slug: LEE.slug, issueId: CLIMATE.issueId });
      }
      release();
      await waitFor(() => {
        expect(hook.client.isFetching()).toBe(0);
      });
      act(() => {
        queryClientFake.setOnline(false);
      });
      hook.rerender({ slug: DANA.slug, issueId: CLIMATE.issueId });
      expect(current().votes.items).toEqual([
        {
          ...first,
          option: 'yes',
          label: null,
          counted: null,
          sourceQuote: null,
          underReview: true,
          reportTargets: first.reportTargets.slice(0, 1),
        },
        other,
      ]);
      expect(hook.client.getQueryData(key)).toMatchObject({
        labels: [{ underReview: true, quote: null, effect: null }],
        rollCalls: [{ sourceQuote: null }],
      });
      reviewed = true;
      act(() => {
        queryClientFake.setOnline(true);
      });
      await waitFor(() => {
        expect(current().votes.items).toEqual([first, other]);
      });
    },
  );

  function voteSummary(count: number, heldCount: number, bodies = [body({ body: SENATE })]) {
    const claim = family({
      topic: CLIMATE,
      reverses: { for: count, of: count },
      mCounted: count,
      heldCount,
      lines: [
        line('record.all_for', {
          count,
          phrase: CLIMATE.reverse,
          firstYear: 2023,
          lastYear: 2025,
          body: SENATE.name,
        }),
        line('record.too_few'),
      ],
    });
    return record({
      bodies,
      topics: [topic({ topic: CLIMATE, listedCount: 4, families: [claim] })],
    });
  }

  function heldVote(targetType: 'member_vote' | 'measure_label', bodyOf = SENATE): RecordVoteRow {
    return voteRow({
      topic: CLIMATE,
      body: bodyOf,
      option: targetType === 'member_vote' ? null : 'yes',
      underReview: true,
      label: null,
      counted: null,
    });
  }

  it.each(['member_vote', 'measure_label'] as const)(
    'recounts the summary when another office first shows a %s hold',
    async (targetType) => {
      const bodies = [body({ body: SENATE }), body({ body: HOUSE })];
      const held = heldVote(targetType, HOUSE);
      const others = rows(300, 3);
      stub.use([
        { method: 'GET', path: PERSON_PATH, reply: json(200, PERSON) },
        {
          method: 'GET',
          path: RECORD_PATH,
          reply: (_, index) =>
            json(200, index === 0 ? voteSummary(4, 0, bodies) : voteSummary(3, 1, bodies)),
        },
        {
          method: 'GET',
          path: VOTES_PATH,
          reply: ({ query }) =>
            json(200, { items: query.bodyKey === HOUSE.key ? [held] : others, nextCursor: null }),
        },
      ]);
      const hook = await renderReady({ body: SENATE.key });
      const current = () => readyOf(hook.result.current);
      expect(current().topic.families[0]).toMatchObject({ mCounted: 4, heldCount: 0 });
      act(() => {
        current().onSelectBody(HOUSE.key);
      });
      await waitFor(() => {
        expect(current().votes.items).toEqual([held]);
        expect(hook.client.isFetching()).toBe(0);
      });
      await settle();
      expect(current().topic.families[0]).toMatchObject({ mCounted: 3, heldCount: 1 });
      // A hold already counted is not read again on the next page.
      const reads = gets(RECORD_PATH).length;
      act(() => {
        current().onSelectBody(SENATE.key);
      });
      act(() => {
        current().onSelectBody(HOUSE.key);
      });
      await settle();
      expect(gets(RECORD_PATH)).toHaveLength(reads);
    },
  );

  it.each(['member_vote', 'measure_label'] as const)(
    'recounts a summary refreshed before a %s hold when the reporter has moved on',
    async (targetType) => {
      setSessionPresence('present');
      const first = voteRow({ topic: CLIMATE });
      const others = rows(300, 3);
      let held = false;
      stub.use([
        { method: 'GET', path: PERSON_PATH, reply: json(200, PERSON) },
        {
          method: 'GET',
          path: RECORD_PATH,
          reply: () => json(200, held ? voteSummary(3, 1) : voteSummary(4, 0)),
        },
        {
          method: 'GET',
          path: VOTES_PATH,
          reply: json(200, { items: [first, ...others], nextCursor: null }),
        },
        ...leeRoutes(json(200, { items: rows(500, 1), nextCursor: null })),
        { method: 'POST', path: REPORTS_PATH, reply: HELD },
      ]);
      const hook = await renderReady();
      const current = () => readyOf(hook.result.current);
      // Another reader of the same person's Record section.
      const reader = renderHookWithClient(() =>
        useRecordSection({
          personId: ID,
          slug: DANA.slug,
          personName: DANA.name,
          shown: true,
          focus: null,
          isOwner: false,
        }),
      );
      const counts = () => {
        const section = reader.result.current;
        if (section?.status !== 'ready') throw new Error('expected the section');
        return section.data.record.topics[0]?.families[0];
      };
      await waitFor(() => {
        expect(hook.client.isFetching()).toBe(0);
        expect(counts()).toMatchObject({ mCounted: 4, heldCount: 0 });
      });
      const before = gets(RECORD_PATH).length;
      const target = first.reportTargets.find((item) => item.targetType === targetType);
      if (!target) throw new Error('missing vote report target');
      const confirm = delayReport();
      act(() => {
        current().section.report.onOpen({ ...target, subject: first.measure.identifier });
      });
      act(() => {
        current().section.report.onSubmit(FORM);
      });
      await waitFor(() => {
        expect(stub.requests.at(-1)?.method).toBe('POST');
      });
      // The reader's refresh reaches the server before the hold and answers after it.
      const answered = delayResponse(
        (url) => url.pathname === RECORD_PATH && gets(RECORD_PATH).length === before + 1,
      );
      const refresh = hook.client.refetchQueries({
        queryKey: getGetPersonRecordQueryKey(ID),
        exact: true,
      });
      await waitFor(() => {
        expect(gets(RECORD_PATH)).toHaveLength(before + 1);
      });
      held = true;
      hook.rerender({ slug: LEE.slug, issueId: CLIMATE.issueId });
      await waitFor(() => {
        expect(current().person.id).toBe(LEE.id);
        expect(current().votes.items).toHaveLength(1);
      });
      confirm();
      await waitFor(() => {
        expect(hook.client.isMutating()).toBe(0);
      });
      answered();
      await refresh;
      await waitFor(() => {
        expect(hook.client.isFetching()).toBe(0);
      });
      await settle();
      expect(counts()).toMatchObject({ mCounted: 3, heldCount: 1 });
      expect(gets(RECORD_PATH)).toHaveLength(before + 2);
      act(() => {
        queryClientFake.setOnline(false);
      });
      hook.rerender({ slug: DANA.slug, issueId: CLIMATE.issueId });
      expect(current().topic.families[0]).toMatchObject({ mCounted: 3, heldCount: 1 });
      reader.unmount();
    },
  );

  it('restarts a first summary when another member finds a measure hold on a cached vote', async () => {
    const first = voteRow({ topic: CLIMATE });
    const others = rows(300, 3);
    answer({ record: voteSummary(4, 0) });
    const release = delayResponse(
      (url) => url.pathname === RECORD_PATH && gets(RECORD_PATH).length === 1,
    );
    const hook = render();
    await waitFor(() => {
      expect(gets(RECORD_PATH)).toHaveLength(1);
    });
    const key = getListPersonRecordVotesInfiniteQueryKey(ID, 'climate', {
      group: 'votes',
      limit: 20,
    });
    hook.client.setQueryData(key, {
      pages: [{ items: [first, ...others], nextCursor: null }],
      pageParams: [undefined],
    });
    const held = voteRow({ topic: CLIMATE, underReview: true, label: null, counted: null });
    const second = voteRow({
      topic: CLIMATE,
      person: LEE,
      option: 'no',
      underReview: true,
      label: null,
      counted: null,
    });
    answer({
      record: voteSummary(3, 1),
      votes: json(200, { items: [held, ...others], nextCursor: null }),
      more: leeRoutes(json(200, { items: [second], nextCursor: null })),
    });
    await renderReady({ slug: LEE.slug });
    expect(hook.client.getQueryData(key)).toMatchObject({ pages: [{ items: [held, ...others] }] });
    release();
    await waitFor(() => {
      const data = readyOf(hook.result.current);
      expect(data.votes.items).toEqual([held, ...others]);
      expect(data.topic.families[0]).toMatchObject({ mCounted: 3, heldCount: 1 });
    });
  });

  it.each(['member_vote', 'measure_label'] as const)(
    'replaces a delayed summary when a refresh discovers a %s hold',
    async (targetType) => {
      const held = voteRow({
        topic: CLIMATE,
        option: targetType === 'member_vote' ? null : 'yes',
        underReview: true,
        label: null,
        counted: null,
      });
      const others = rows(300, 3);
      stub.use([
        { method: 'GET', path: PERSON_PATH, reply: json(200, PERSON) },
        {
          method: 'GET',
          path: RECORD_PATH,
          reply: (_, index) => json(200, index < 2 ? voteSummary(4, 0) : voteSummary(3, 1)),
        },
        {
          method: 'GET',
          path: VOTES_PATH,
          reply: (_, index) =>
            json(200, {
              items: [index === 0 ? voteRow({ topic: CLIMATE }) : held, ...others],
              nextCursor: null,
            }),
        },
      ]);
      const hook = await renderReady();
      const current = () => readyOf(hook.result.current);
      expect(current().topic.families[0]?.mCounted).toBe(4);
      const release = delayResponse(
        (url) => url.pathname === RECORD_PATH && gets(RECORD_PATH).length === 2,
      );
      act(() => {
        current().onRefresh();
      });
      await waitFor(() => {
        expect(current().votes.items).toEqual([held, ...others]);
      });
      release();
      await waitFor(() => {
        expect(hook.client.isFetching()).toBe(0);
        expect(current().topic.families[0]).toMatchObject({
          mCounted: 3,
          heldCount: 1,
          reverses: { for: 3, of: 3 },
          lines: [
            { template: 'record.all_for', values: { count: 3 } },
            { template: 'record.too_few' },
          ],
        });
      });
      expect(gets(RECORD_PATH)).toHaveLength(3);
    },
  );

  it('applies a hold from the measure page to vote rows that are already visible', async () => {
    const first = voteRow({ topic: CLIMATE, sourceQuote: 'Minutes naming the member' });
    const measure = measureDetail({
      labels: [
        measureLabel({
          topic: CLIMATE,
          underReview: true,
          familyId: null,
          quote: null,
          quoteSource: null,
          effect: null,
        }),
      ],
    });
    answer({
      votes: json(200, { items: [first], nextCursor: null }),
      more: [{ method: 'GET', path: `/v1/measures/${measure.slug}`, reply: json(200, measure) }],
    });
    const hook = await renderReady();
    expect(readyOf(hook.result.current).votes.items).toEqual([first]);
    const page = renderHookWithClient(() =>
      useMeasureViewModel({ slug: measure.slug, focus: null }),
    );
    await waitFor(() => {
      expect(page.result.current.status).toBe('ready');
    });
    await waitFor(() => {
      expect(readyOf(hook.result.current).votes.items).toMatchObject([
        { underReview: true, option: 'yes', label: null, counted: null, sourceQuote: null },
      ]);
    });
  });

  it.each(['shrinks', 'grows'])(
    'applies a member hold across office keys when the roster %s without hiding another member',
    async (change) => {
      const first = voteRow({ topic: CLIMATE, sourceQuote: 'Minutes naming the member' });
      const second = voteRow({ topic: CLIMATE, person: LEE, option: 'no' });
      const held = voteRow({
        topic: CLIMATE,
        underReview: true,
        option: null,
        label: null,
        counted: null,
      });
      const scoped = climateRecord([body({ body: SENATE }), body({ body: HOUSE })]);
      const shrinks = change === 'shrinks';
      const votes = ({ query }: RecordedRequest) =>
        json(200, {
          items: [(query.bodyKey === SENATE.key) === shrinks ? first : held],
          nextCursor: null,
        });
      answer({
        record: shrinks ? scoped : climateRecord(),
        votes,
        more: leeRoutes(json(200, { items: [second], nextCursor: null })),
      });
      const hook = await renderReady();
      const current = () => readyOf(hook.result.current);
      expect(current().votes.items).toEqual([first]);
      const peer = render({ slug: LEE.slug });
      await waitFor(() => {
        expect(readyOf(peer.result.current).votes.items).toEqual([second]);
      });
      // Keep another reader on the original key while the roster changes.
      const reader = renderHookWithClient(() =>
        usePersonRecordVotesPages({
          personId: ID,
          issueId: CLIMATE.issueId,
          group: 'votes',
          bodyKey: shrinks ? SENATE.key : null,
          enabled: true,
        }),
      );
      await waitFor(() => {
        expect(reader.result.current.isFetching).toBe(false);
        expect(reader.result.current.data?.pages[0]?.items).toEqual([first]);
      });
      answer({ record: shrinks ? climateRecord() : scoped, votes });
      const release = delayResponse(
        (url) => url.pathname === VOTES_PATH && url.searchParams.has('bodyKey') === shrinks,
      );
      act(() => {
        current().onRefresh();
      });
      await waitFor(() => {
        expect(current().votes.items).toEqual([held]);
        expect(reader.result.current.isFetching).toBe(true);
        expect(reader.result.current.data?.pages[0]?.items).toEqual([held]);
      });
      release();
      await waitFor(() => {
        expect(current().votes.items).toEqual([held]);
        expect(hook.client.isFetching()).toBe(0);
      });
      const original = getListPersonRecordVotesInfiniteQueryKey(ID, 'climate', {
        ...(shrinks && { bodyKey: SENATE.key }),
        group: 'votes',
        limit: 20,
      });
      expect(hook.client.getQueryData(original)).toMatchObject({ pages: [{ items: [held] }] });
      expect(readyOf(peer.result.current).votes.items).toEqual([second]);
    },
  );

  it('redacts a pending unfiltered first page when the roster shrinks during a vote report', async () => {
    setSessionPresence('present');
    const disputed = voteRow({ topic: CLIMATE, sourceQuote: 'Minutes naming the member' });
    const other = voteRow({ topic: CLIMATE, n: 102 });
    answer({
      record: climateRecord([body({ body: SENATE }), body({ body: HOUSE })]),
      votes: ({ query }) =>
        json(200, { items: [query.bodyKey === HOUSE.key ? other : disputed], nextCursor: null }),
      more: [{ method: 'POST', path: REPORTS_PATH, reply: HELD }],
    });
    const { hook, current, confirm } = await pendingVoteReport('member_vote');
    act(() => {
      current().onSelectBody(HOUSE.key);
    });
    await waitFor(() => {
      expect(current().votes.items).toEqual([other]);
    });
    answer({
      votes: ({ query }) =>
        query.bodyKey === SENATE.key
          ? apiError(500, 'internal')
          : json(200, { items: [disputed, other], nextCursor: null }),
    });
    const release = delayResponse(
      (url) => url.pathname === VOTES_PATH && !url.searchParams.has('bodyKey'),
    );
    act(() => {
      current().onRefresh();
    });
    await waitFor(() => {
      expect(current().bodyKey).toBeNull();
      expect(current().votes.items).toEqual([]);
      expect(gets(VOTES_PATH).at(-1)?.query).toEqual({ group: 'votes', limit: '20' });
    });
    confirm();
    await waitFor(() => {
      expect(gets(VOTES_PATH).at(-1)?.query.bodyKey).toBe(SENATE.key);
    });
    release();
    await waitFor(() => {
      expect(hook.client.isFetching()).toBe(0);
      expect(current().votes.items).toEqual([
        expect.objectContaining({
          underReview: true,
          option: null,
          label: null,
          sourceQuote: null,
        }),
        other,
      ]);
    });
  });

  it.each(['cached', 'pending'])(
    'redacts a shared measure on a second member’s %s topic and keeps both vote options',
    async (state) => {
      setSessionPresence('present');
      const first = voteRow({ topic: CLIMATE });
      const transit = { ...CLIMATE, issueId: 'transit' };
      const second = voteRow({ person: LEE, topic: transit, option: 'no', sourceQuote: 'Minutes' });
      const other = voteRow({ person: LEE, topic: transit, n: 102 });
      const otherRecord = `/v1/people/${LEE.id}/record`;
      const otherVotes = `${otherRecord}/transit/votes`;
      const leeRecord = record({
        person: LEE,
        topics: [topic({ person: LEE, topic: transit, listedCount: 2 })],
      });
      answer({
        votes: json(200, { items: [first], nextCursor: null }),
        more: [
          { method: 'POST', path: REPORTS_PATH, reply: HELD },
          {
            method: 'GET',
            path: `/v1/people/${LEE.slug}`,
            reply: json(200, personDetail({ person: LEE })),
          },
          { method: 'GET', path: otherRecord, reply: json(200, leeRecord) },
          {
            method: 'GET',
            path: otherVotes,
            reply: json(200, { items: [second, other], nextCursor: null }),
          },
        ],
      });
      const { hook, current, confirm } = await pendingVoteReport('measure_label');
      const release = delayResponse((url) => state === 'pending' && url.pathname === otherVotes);
      hook.rerender({ slug: LEE.slug, issueId: transit.issueId });
      await waitFor(() => {
        expect(gets(otherVotes)).toHaveLength(1);
        expect(current().votes.items).toEqual(state === 'pending' ? [] : [second, other]);
      });
      confirm();
      await waitFor(() => {
        expect(hook.client.isMutating()).toBe(0);
      });
      release();
      const held = { underReview: true, label: null, counted: null, sourceQuote: null };
      await waitFor(() => {
        expect(hook.client.isFetching()).toBe(0);
        expect(current().votes.items).toEqual([
          { ...second, ...held, reportTargets: second.reportTargets.slice(0, 1) },
          other,
        ]);
      });
      expect(gets(otherRecord)).toHaveLength(2);
      queryClientFake.setOnline(false);
      hook.rerender({ slug: DANA.slug, issueId: CLIMATE.issueId });
      expect(current().votes.items[0]).toMatchObject({ ...held, option: 'yes' });
    },
  );

  it.each(['member_vote', 'measure_label'] as const)(
    'redacts a confirmed second-page %s in its original office before a failed refresh',
    async (targetType) => {
      setSessionPresence('present');
      const other = voteRow({ n: 402, body: HOUSE, topic: CLIMATE });
      const disputed = voteRow({ n: 320, topic: CLIMATE, sourceQuote: 'A fixture vote' });
      const target = disputed.reportTargets.find((item) => item.targetType === targetType);
      if (!target) throw new Error('missing vote target');
      let failed = false;
      answer({
        record: climateRecord([body({ body: SENATE }), body({ body: HOUSE })]),
        votes: (request) => {
          if (request.query.bodyKey === HOUSE.key)
            return json(200, { items: [other], nextCursor: null });
          if (failed) return apiError(500, 'internal');
          return request.query.cursor === undefined
            ? json(200, PAGE_ONE)
            : json(200, { items: [disputed], nextCursor: null });
        },
        more: [{ method: 'POST', path: REPORTS_PATH, reply: HELD }],
      });
      const hook = await renderReady();
      const current = () => readyOf(hook.result.current);
      const unscoped = getListPersonRecordVotesInfiniteQueryKey(ID, 'climate', {
        group: 'votes',
        limit: 20,
      });
      const snapshot = (row: RecordVoteRow) => ({
        pages: [{ items: [row], nextCursor: null }],
        pageParams: [undefined],
      });
      hook.client.setQueryData(unscoped, snapshot(disputed));
      const measure = measureDetail({
        n: 320,
        rollCalls: [rollCall({ n: 320, sourceQuote: disputed.sourceQuote })],
      });
      const measureKey = getGetMeasureQueryKey(measure.slug);
      hook.client.setQueryData(measureKey, measure);
      act(() => {
        current().votes.onEndReached();
      });
      await waitFor(() => {
        expect(current().votes.items.at(-1)).toEqual(disputed);
      });
      const release = delayReport();
      act(() => {
        current().section.report.onOpen({ ...target, subject: disputed.measure.identifier });
      });
      act(() => {
        current().section.report.onSubmit(FORM);
      });
      await waitFor(() => {
        expect(stub.requests.at(-1)?.body).toEqual({ ...FORM, ...target });
      });
      expect(current().votes.items.at(-1)).toEqual(disputed);
      expect(hook.client.getQueryData(unscoped)).toEqual(snapshot(disputed));
      act(() => {
        current().section.report.onClose();
        current().onSelectBody(HOUSE.key);
      });
      await waitFor(() => {
        expect(current().votes.items).toEqual([other]);
      });
      failed = true;
      release();
      await waitFor(() => {
        expect(gets(RECORD_PATH)).toHaveLength(2);
        expect(hook.client.isFetching()).toBe(0);
      });
      expect(current().votes.items).toEqual([other]);
      expect(gets(VOTES_PATH).map(({ query }) => query.bodyKey)).toEqual([
        SENATE.key,
        SENATE.key,
        HOUSE.key,
        SENATE.key,
      ]);
      act(() => {
        current().onSelectBody(SENATE.key);
      });
      const held = {
        ...disputed,
        option: targetType === 'member_vote' ? null : disputed.option,
        label: null,
        counted: null,
        notCountedReason: null,
        sourceQuote: null,
        underReview: true,
        reportTargets: disputed.reportTargets.slice(0, 1),
      };
      expect(current().votes.items).toEqual([...PAGE_ONE.items, held]);
      expect(hook.client.getQueryData(unscoped)).toEqual(snapshot(held));
      expect(hook.client.getQueryData(measureKey)).toMatchObject({
        labels:
          targetType === 'member_vote'
            ? measure.labels
            : [{ underReview: true, quote: null, effect: null }],
        rollCalls: [{ sourceQuote: null }],
      });
      await waitFor(() => {
        expect(hook.client.isFetching()).toBe(0);
      });
      expect(current().votes.items.at(-1)).toEqual(held);
    },
  );

  it('the person, the record and the links of the ready page', async () => {
    answer();
    const hook = await renderReady();
    const data = readyOf(hook.result.current);
    expect(data.person).toEqual({
      id: ID,
      name: 'Dana Fixture',
      slug: 'dana-fixture',
      href: '/c/dana-fixture',
      recordHref: '/c/dana-fixture/record',
    });
    expect(data.topic.issueId).toBe('climate');
    expect(data.bodies).toEqual([
      { bodyKey: 'zz-senate', name: 'Fixture Senate', stage: 'directed', asOf: '2026-11-01' },
    ]);
    expect(data.bodyKey).toBeNull();
    expect(data.footers).toEqual(climateRecord().footers);
    expect(data.measureHref('zz-2025-zz-101-0a1b2c3d')).toBe('/measures/zz-2025-zz-101-0a1b2c3d');
    expect(data.section.reply).toBeNull();
    expect(data.section.methodHref).toBe('/how-we-count#record');
    expect(data.section.coverageHref).toBe('/how-we-count#coverage');
    expect(data.section.fundingHref({ cycle: 2026, committees: ['fec:C00000001'] })).toBe(
      '/c/dana-fixture/funding?cycle=2026&committees=fec%3AC00000001',
    );
    expect(data.publicPage).toBeNull();
  });
});
