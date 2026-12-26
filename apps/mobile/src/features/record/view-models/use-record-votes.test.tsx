import type { PersonVoteRowPage, PersonDetail } from '@citizenrun/shared';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resetSessionPresence } from '@/lib/session-state';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, RecordedRequest, StubReply } from '@/test/api-stub';
import { queryClientFake } from '@/test/platform/query-client';
import { renderHookWithClient } from '@/test/render-hook';

import { DANA, personDetail } from './record-fixture-builders';
import { SENATOR_VOTES } from './record-vote-rows.fixtures';
import type { RecordVotesReadyData, RecordVotesViewModel } from './record-votes.types';
import { useRecordVotes } from './use-record-votes';

vi.mock('expo-constants', () => ({
  default: { expoConfig: { extra: { variant: 'development' } } },
}));

const PERSON_PATH = `/v1/people/${DANA.slug}`;
const VOTES_PATH = `/v1/people/${DANA.id}/record/votes`;
const PERSON: PersonDetail = personDetail({ person: DANA });

// Newest first as sent; the second page is older still.
const PAGE_ONE: PersonVoteRowPage = { items: SENATOR_VOTES.slice(0, 3), nextCursor: 'cursor-2' };
const PAGE_TWO: PersonVoteRowPage = { items: SENATOR_VOTES.slice(3), nextCursor: null };

let stub: ApiStub;

function pages(request: RecordedRequest): StubReply {
  return json(200, request.query.cursor === 'cursor-2' ? PAGE_TWO : PAGE_ONE);
}

function answer(person: StubReply = json(200, PERSON), votes: StubReply | typeof pages = pages) {
  stub.use([
    { method: 'GET', path: PERSON_PATH, reply: person },
    { method: 'GET', path: VOTES_PATH, reply: votes },
  ]);
}

function render(vote: string | null = null) {
  return renderHookWithClient(() => useRecordVotes({ slug: DANA.slug, vote }));
}

function readyOf(vm: RecordVotesViewModel): RecordVotesReadyData {
  if (vm.status !== 'ready') {
    throw new Error(`expected ready, got ${vm.status}`);
  }
  return vm.data;
}

function gets(path: string): RecordedRequest[] {
  return stub.requests.filter((request) => request.method === 'GET' && request.path === path);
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

describe('useRecordVotes', () => {
  it('pages 20 at a time, in the order sent', async () => {
    answer();
    const hook = render();
    expect(hook.result.current).toEqual({ status: 'loading' });
    await waitFor(() => {
      expect(hook.result.current.status).toBe('ready');
    });
    const first = readyOf(hook.result.current);
    expect(first.person).toEqual({
      name: DANA.name,
      slug: DANA.slug,
      href: `/c/${DANA.slug}`,
      recordHref: `/c/${DANA.slug}/record`,
    });
    expect(first.votes.items).toEqual(PAGE_ONE.items);
    expect(first.votes.status).toBe('ready');
    expect(gets(VOTES_PATH)[0]?.query).toEqual({ limit: '20' });
    act(() => {
      first.votes.onEndReached();
    });
    await waitFor(() => {
      expect(readyOf(hook.result.current).votes.status).toBe('end');
    });
    expect(readyOf(hook.result.current).votes.items).toEqual([
      ...PAGE_ONE.items,
      ...PAGE_TWO.items,
    ]);
    expect(gets(VOTES_PATH)[1]?.query).toEqual({ limit: '20', cursor: 'cursor-2' });
  });

  it('asks for the list at the vote the address names, and says so when the list holds it', async () => {
    const vote = PAGE_ONE.items[0]?.rollCallKey ?? '';
    answer();
    const hook = render(vote);
    await waitFor(() => {
      expect(hook.result.current.status).toBe('ready');
    });
    expect(gets(VOTES_PATH)[0]?.query).toEqual({ limit: '20', vote });
    expect(readyOf(hook.result.current)).toMatchObject({
      fromVote: vote,
      newestHref: `/c/${DANA.slug}/record/votes`,
    });

    // A vote the list does not hold: the server sends the newest, and nothing is said of it.
    const other = render('no-such-vote');
    await waitFor(() => {
      expect(other.result.current.status).toBe('ready');
    });
    expect(readyOf(other.result.current).fromVote).toBeNull();
  });

  it('no such person is not found, and the list is never asked for', async () => {
    answer(apiError(404, 'not_found'));
    const hook = render();
    await waitFor(() => {
      expect(hook.result.current).toEqual({ status: 'notFound' });
    });
    expect(gets(VOTES_PATH)).toEqual([]);
  });

  it('a person whose Record does not show is not found', async () => {
    answer(json(200, { ...PERSON, record: null }));
    const hook = render();
    await waitFor(() => {
      expect(hook.result.current).toEqual({ status: 'notFound' });
    });
    expect(gets(VOTES_PATH)).toEqual([]);
  });

  it("the list's 404 is not found", async () => {
    answer(json(200, PERSON), apiError(404, 'not_found'));
    const hook = render();
    await waitFor(() => {
      expect(hook.result.current).toEqual({ status: 'notFound' });
    });
  });

  it('another failure is the error state with a retry', async () => {
    answer(json(200, PERSON), apiError(500, 'internal'));
    const hook = render();
    await waitFor(() => {
      expect(hook.result.current).toMatchObject({ status: 'error', code: 'internal' });
    });
    answer();
    act(() => {
      const vm = hook.result.current;
      if (vm.status === 'error') vm.onRetry();
    });
    await waitFor(() => {
      expect(hook.result.current.status).toBe('ready');
    });
  });
});
