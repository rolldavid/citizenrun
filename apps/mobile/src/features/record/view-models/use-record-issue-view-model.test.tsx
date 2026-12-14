import type {
  PersonDetail,
  PersonQuotePage,
  PersonRecord,
  RecordVoteRow,
  RecordVoteRowPage,
} from '@citizenrun/shared';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resetSessionPresence, setSessionPresence } from '@/lib/session-state';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, RecordedRequest, StubReply, StubRoute } from '@/test/api-stub';
import { queryClientFake } from '@/test/platform/query-client';
import { renderHookWithClient } from '@/test/render-hook';

import {
  DANA,
  HOUSE,
  SENATE,
  TOPIC_A,
  body,
  personDetail,
  quote,
  record,
  topic,
} from './record-fixture-builders';
import type { FixtureTopic } from './record-fixture-builders';
import type { RecordIssueReadyData, RecordIssueViewModel } from './record-issue.types';
import type { ItemFocus } from './shared.types';
import { useRecordIssueViewModel } from './use-record-issue-view-model';
import { dayBefore, voteRow } from './vote-fixture-builders';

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
const REPORTS_PATH = '/v1/record-reports';
const OFFICIAL = 'https://legislature.example.org/votes/301';

const PERSON: PersonDetail = personDetail();

const CURRENT_QUOTE = quote({ topic: CLIMATE });

function climateRecord(bodies = [body({ body: SENATE })]): PersonRecord {
  return record({
    bodies,
    topics: [topic({ topic: CLIMATE, listedCount: 25, largerCount: 1, ownWords: CURRENT_QUOTE })],
  });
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
  input: { record?: PersonRecord; votes?: StubRoute['reply']; more?: readonly StubRoute[] } = {},
): void {
  const quotes: PersonQuotePage = {
    items: [quote({ topic: CLIMATE, current: false })],
    nextCursor: null,
  };
  stub.use([
    { method: 'GET', path: PERSON_PATH, reply: json(200, PERSON) },
    { method: 'GET', path: RECORD_PATH, reply: json(200, input.record ?? climateRecord()) },
    { method: 'GET', path: VOTES_PATH, reply: input.votes ?? votePages },
    { method: 'GET', path: QUOTES_PATH, reply: json(200, quotes) },
    ...(input.more ?? []),
  ]);
}

function gets(path: string): RecordedRequest[] {
  return stub.requests.filter((request) => request.method === 'GET' && request.path === path);
}

function render(
  input: {
    issueId?: string;
    focus?: ItemFocus;
    body?: string | null;
    group?: 'votes' | 'larger' | null;
  } = {},
) {
  return renderHookWithClient(() =>
    useRecordIssueViewModel({
      slug: DANA.slug,
      issueId: input.issueId ?? 'climate',
      focus: input.focus ?? null,
      body: input.body ?? null,
      group: input.group ?? null,
    }),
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
