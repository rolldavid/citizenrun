import type { CampaignItem, CampaignsPage } from '@citizenrun/shared';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CAMPAIGNS_KEY } from '@/lib/campaigns-key';
import type { DiscussOutcome } from '@/lib/discuss';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';
import { renderHookWithClient } from '@/test/render-hook';
import { resetRouterMock, setScreenFocused } from '@/test/router-mock';

import { fixtureCampaignOffice, fixtureCampaignPerson } from './campaigns-makers.fixtures';
import type { CampaignsReady, CampaignsViewModel } from './campaigns.types';
import { useCampaignsViewModel } from './use-campaigns-view-model';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({
  default: { expoConfig: { extra: { variant: 'development' } } },
}));

const discuss = vi.hoisted(() => ({ open: vi.fn(), room: vi.fn() }));
vi.mock('@/lib/discuss', () => ({
  openDiscussion: discuss.open,
  openRoom: discuss.room,
}));

const QUERY = '/v1/me/campaigns/query';
const CLEAR = '/v1/me/campaigns/clear-unavailable';

let stub: ApiStub;
let pageOf: (body: Record<string, unknown>) => Partial<CampaignsPage>;

function bodies(): Record<string, unknown>[] {
  return stub.requests
    .filter((request) => request.path === QUERY)
    .map((request) => request.body as Record<string, unknown>);
}

function page(items: readonly CampaignItem[], more: Partial<CampaignsPage> = {}) {
  return { items: [...items], nextCursor: null, hasFollows: true, unavailable: 0, ...more };
}

beforeEach(() => {
  setScreenFocused(true);
  pageOf = () => page([fixtureCampaignOffice(1), fixtureCampaignPerson(2)]);
  stub = installApiStub([
    {
      method: 'POST',
      path: QUERY,
      reply: (request) => json(200, page([], pageOf(request.body as Record<string, unknown>))),
    },
    { method: 'POST', path: CLEAR, reply: () => json(200, { cleared: 2 }) },
  ]);
  configureTestApiClient();
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetRouterMock();
});

function mount() {
  return renderHookWithClient(() => useCampaignsViewModel({ onDiscussAnswer: vi.fn() }));
}

function readyOf(vm: CampaignsViewModel): CampaignsReady {
  if (vm.answer.status !== 'ready') throw new Error(`the list is ${vm.answer.status}`);
  return vm.answer.data;
}

describe('useCampaignsViewModel', () => {
  it('asks for the first page and links to the pages Explore opens', async () => {
    const { result } = mount();
    await waitFor(() => {
      expect(readyOf(result.current).rows.map((row) => row.href)).toEqual([
        '/office/fixture-office-1',
        '/c/fixture-person-2',
      ]);
    });
    expect(bodies()).toEqual([{ filter: 'all', order: 'recent', limit: 25 }]);
  });

  it('sends a search once typing rests, in the body and in no address', async () => {
    const { result } = mount();
    await waitFor(() => readyOf(result.current));
    for (const text of ['h', 'ha', ' harbor  view ']) {
      act(() => {
        result.current.search.onText(text);
      });
    }
    expect(result.current.search.busy).toBe(true);
    await waitFor(() => {
      expect(bodies()).toHaveLength(2);
    });
    expect(bodies()[1]).toMatchObject({ q: 'harbor view' });
    expect(
      stub.requests.every(
        ({ path, query }) => !`${path}${JSON.stringify(query)}`.includes('harbor'),
      ),
    ).toBe(true);
    await waitFor(() => {
      expect(result.current.search.busy).toBe(false);
    });
  });

  it('keeps the rows while another order is on its way', async () => {
    const { result } = mount();
    await waitFor(() => readyOf(result.current));
    act(() => {
      result.current.order.onChange('name');
    });
    expect(readyOf(result.current).rows).toHaveLength(2);
    await waitFor(() => {
      expect(bodies().at(-1)).toMatchObject({ order: 'name' });
    });
  });

  it('reads on with the cursor and shows a row that moved once', async () => {
    pageOf = ({ cursor }) =>
      cursor === undefined
        ? { items: [fixtureCampaignOffice(1), fixtureCampaignOffice(2)], nextCursor: 'next' }
        : { items: [fixtureCampaignOffice(2), fixtureCampaignOffice(3)], unavailable: null };
    const { result } = mount();
    await waitFor(() => {
      expect(readyOf(result.current).list.status).toBe('ready');
    });
    act(() => {
      readyOf(result.current).list.onEndReached();
    });
    await waitFor(() => {
      expect(readyOf(result.current).rows).toHaveLength(3);
    });
    expect(readyOf(result.current).list.status).toBe('end');
  });

  it('tells nothing followed from no match', async () => {
    pageOf = ({ filter }) => ({ items: [], hasFollows: filter === 'people' });
    const { result } = mount();
    await waitFor(() => {
      expect(readyOf(result.current).none).toBe('nothingFollowed');
    });
    act(() => {
      result.current.filter.onChange('people');
    });
    await waitFor(() => {
      expect(readyOf(result.current).none).toBe('noMatch');
    });
  });

  it('asks again on the way back from another page, with what was asked for', async () => {
    const { result } = mount();
    act(() => {
      result.current.filter.onChange('offices');
    });
    await waitFor(() => {
      expect(bodies().at(-1)).toMatchObject({ filter: 'offices' });
    });
    await waitFor(() => readyOf(result.current));
    const before = bodies().length;
    act(() => {
      setScreenFocused(false);
    });
    act(() => {
      setScreenFocused(true);
    });
    await waitFor(() => {
      expect(bodies().length).toBeGreaterThan(before);
    });
    expect(bodies().at(-1)).toMatchObject({ filter: 'offices' });
    expect(result.current.filter.value).toBe('offices');
  });

  it('coming back to a longer list asks for none of its pages again, and a changed follow for all', async () => {
    pageOf = ({ cursor }) =>
      cursor === undefined
        ? { items: [fixtureCampaignOffice(1)], nextCursor: 'next' }
        : { items: [fixtureCampaignOffice(2)], unavailable: null };
    const { result, client } = mount();
    await waitFor(() => readyOf(result.current));
    act(() => {
      readyOf(result.current).list.onEndReached();
    });
    await waitFor(() => {
      expect(readyOf(result.current).rows).toHaveLength(2);
    });
    act(() => {
      setScreenFocused(false);
    });
    await act(async () => {
      setScreenFocused(true);
      window.dispatchEvent(new Event('visibilitychange'));
      await Promise.resolve();
    });
    expect(client.isFetching()).toBe(0);
    expect(bodies()).toHaveLength(2);
    await act(async () => {
      await client.invalidateQueries({ queryKey: CAMPAIGNS_KEY });
    });
    expect(bodies()).toHaveLength(4);
  });

  it('starts at the first page again where the server no longer takes the cursor', async () => {
    let taken = false;
    stub.use([
      {
        method: 'POST',
        path: QUERY,
        reply: (request) => {
          const { cursor } = request.body as { cursor?: string };
          if (cursor !== undefined && !taken) {
            taken = true;
            return apiError(400, 'invalid_cursor');
          }
          return json(200, page([fixtureCampaignOffice(taken ? 3 : 1)], { nextCursor: 'next' }));
        },
      },
    ]);
    const { result } = mount();
    await waitFor(() => {
      expect(readyOf(result.current).list.status).toBe('ready');
    });
    act(() => {
      readyOf(result.current).list.onEndReached();
    });
    await waitFor(() => {
      expect(readyOf(result.current).rows.map((row) => row.href)).toEqual([
        '/office/fixture-office-3',
      ]);
    });
    expect(readyOf(result.current).list.status).toBe('ready');
    expect(bodies().map(({ cursor }) => cursor)).toEqual([undefined, 'next', undefined]);
  });

  it('says nothing false of a list whose every page is gone', async () => {
    pageOf = () => ({ items: [], unavailable: 2 });
    const { result } = mount();
    await waitFor(() => {
      expect(readyOf(result.current).unavailable?.count).toBe(2);
    });
    expect(readyOf(result.current).none).toBeNull();
    act(() => {
      result.current.search.onText('harbor');
    });
    await waitFor(() => {
      expect(readyOf(result.current).none).toBe('noMatch');
    });
  });

  it('removes what can no longer be shown and reads the list again', async () => {
    pageOf = () => ({ items: [], unavailable: 2 });
    const { result } = mount();
    await waitFor(() => {
      expect(readyOf(result.current).unavailable?.count).toBe(2);
    });
    pageOf = () => ({ items: [], unavailable: 0 });
    act(() => {
      readyOf(result.current).unavailable?.onRemove();
    });
    await waitFor(() => {
      expect(readyOf(result.current).unavailable).toBeNull();
    });
    expect(stub.requests.filter((request) => request.path === CLEAR)).toHaveLength(1);
  });

  it('one press on Discuss sends one join, and one who left joins again by a press of its own', async () => {
    let answer: (outcome: DiscussOutcome) => void = () => undefined;
    discuss.open.mockImplementation(
      () =>
        new Promise<DiscussOutcome>((resolve) => {
          answer = resolve;
        }),
    );
    const onDiscussAnswer = vi.fn();
    const { result } = renderHookWithClient(() => useCampaignsViewModel({ onDiscussAnswer }));
    await waitFor(() => readyOf(result.current));
    const subject = readyOf(result.current).rows[0]?.subject;
    if (subject === undefined) throw new Error('no row');
    act(() => {
      result.current.onDiscuss(subject);
      result.current.onDiscuss(subject);
    });
    const { isWanted } = discuss.open.mock.calls[0]?.[1] as { isWanted: () => boolean };
    expect(discuss.open.mock.calls).toEqual([[subject, { rejoin: false, isWanted }]]);
    expect(isWanted()).toBe(true);
    expect(readyOf(result.current).rows[0]?.opening).toBe(true);
    await act(async () => {
      answer({ status: 'left_before' });
      await Promise.resolve();
    });
    expect(readyOf(result.current).rows[0]?.opening).toBe(false);
    expect(onDiscussAnswer.mock.calls[0]?.[0]).toEqual({ status: 'left_before' });
    act(() => {
      (onDiscussAnswer.mock.calls[0]?.[1] as () => void)();
    });
    expect(discuss.open.mock.calls[1]).toMatchObject([subject, { rejoin: true }]);
    // Another page is in front by the time this one is answered: nothing opens and nothing is said.
    act(() => {
      setScreenFocused(false);
    });
    expect(isWanted()).toBe(false);
    await act(async () => {
      answer({ status: 'full' });
      await Promise.resolve();
    });
    expect(onDiscussAnswer).toHaveBeenCalledTimes(1);
    act(() => {
      (onDiscussAnswer.mock.calls[0]?.[1] as () => void)();
    });
    expect(discuss.open).toHaveBeenCalledTimes(2);
  });

  it('opens a chat the person is in at once, and asks for no join', async () => {
    const roomId = '01890000-0000-7000-8000-00000000aa01';
    pageOf = () => ({
      items: [{ ...fixtureCampaignOffice(1), chat: { state: 'joined', roomId } }],
    });
    const { result } = mount();
    await waitFor(() => readyOf(result.current));
    const subject = readyOf(result.current).rows[0]?.subject;
    if (subject === undefined) throw new Error('no row');
    act(() => {
      result.current.onDiscuss(subject);
    });
    expect(discuss.room.mock.calls).toEqual([[roomId]]);
    expect(discuss.open).not.toHaveBeenCalled();
    expect(readyOf(result.current).rows[0]?.opening).toBe(false);
  });

  it('a refused first page is an error with a way to try again', async () => {
    stub = installApiStub([
      { method: 'POST', path: QUERY, reply: () => apiError(403, 'forbidden') },
    ]);
    configureTestApiClient();
    const { result } = mount();
    await waitFor(() => {
      expect(result.current.answer.status).toBe('error');
    });
  });
});
