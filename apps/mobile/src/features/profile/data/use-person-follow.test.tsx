import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CAMPAIGNS_KEY } from '@/lib/campaigns-key';
import { listenToFollows } from '@/lib/follow-notices';
import type { FollowNotice } from '@/lib/follow-notices';
import { queryClient } from '@/platform/query-client';
import { configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';
import { renderHookWithClient } from '@/test/render-hook';

import { useTogglePersonFollow } from './use-person-follow';

const PERSON = {
  id: '01890000-0000-7000-8000-000000000041',
  slug: 'fixture-candidate-lee',
  following: true,
};
const FOLLOW_PATH = `/v1/people/${PERSON.id}/follow`;

/** The list of Campaigns as it was read before a press, and whether a press made it old. */
const CAMPAIGNS = [...CAMPAIGNS_KEY, 'as read'];
const readCampaigns = (): unknown => queryClient.get().setQueryData(CAMPAIGNS, 'rows');
const isCampaignsOld = (): boolean | undefined =>
  queryClient.get().getQueryState(CAMPAIGNS)?.isInvalidated;

let stub: ApiStub;

beforeEach(() => {
  stub = installApiStub([]);
  configureTestApiClient();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('useTogglePersonFollow', () => {
  it('tells the shell of an unfollow, and its Undo follows again', async () => {
    const chat = { state: 'joined', roomId: null };
    stub.use([
      { method: 'DELETE', path: FOLLOW_PATH, reply: json(200, { following: false, chat }) },
      { method: 'POST', path: FOLLOW_PATH, reply: json(200, { following: true, chat }) },
    ]);
    const notices: FollowNotice[] = [];
    const stop = listenToFollows((notice) => notices.push(notice));
    const { result } = renderHookWithClient(() => useTogglePersonFollow(PERSON));
    readCampaigns();
    act(() => {
      result.current();
    });
    expect(notices).toEqual([]);
    await waitFor(() => {
      expect(notices).toHaveLength(1);
    });
    expect(notices[0]).toMatchObject({ following: false, response: { chat } });
    await waitFor(() => {
      expect(isCampaignsOld()).toBe(true);
    });
    readCampaigns();
    expect(isCampaignsOld()).toBe(false);
    act(() => {
      notices[0]?.onUndo();
    });
    await waitFor(() => {
      expect(notices).toHaveLength(2);
    });
    expect(notices[1]).toMatchObject({ following: true, response: { chat } });
    await waitFor(() => {
      expect(isCampaignsOld()).toBe(true);
    });
    expect(
      stub.requests.filter(({ path }) => path === FOLLOW_PATH).map(({ method }) => method),
    ).toEqual(['DELETE', 'POST']);
    stop();
  });
});
