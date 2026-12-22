import type { ConversationLookup, ConversationView, UserProfile } from '@citizenrun/shared';
import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { getLookupConversationQueryKey } from '@citizenrun/shared/api';

import { recipientFor, resetShareHandoff } from '@/lib/share-handoff';
import { FIXTURE_BELL_ID, fixtureUserProfile } from '@/lib/view-models/__fixtures__/social';
import { queryClient } from '@/platform/query-client';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubReply } from '@/test/api-stub';
import { renderHookWithClient } from '@/test/render-hook';

import { useMessageHref } from './use-message-href';

const BELL: UserProfile = fixtureUserProfile({
  id: FIXTURE_BELL_ID,
  handle: 'test_bell',
  name: 'Bell Fixture',
  canMessage: true,
});
const LOOKUP_PATH = `/v1/conversations/with/${FIXTURE_BELL_ID}`;
const NEW_PAIR = `/messages/to-${FIXTURE_BELL_ID}`;

const CONVERSATION: ConversationView = {
  id: 'c1',
  other: {
    id: BELL.id,
    handle: BELL.handle,
    name: BELL.name,
    avatar: BELL.avatar,
    claimedPerson: BELL.claimedPerson,
    viewer: BELL.viewer,
  },
  state: 'active',
  muted: false,
  unread: false,
  lastReadId: null,
  otherLastReadId: null,
  canSend: true,
  requestMessagesLeft: null,
  linksClickable: true,
  unverifiedCandidate: false,
  lastMessage: null,
  createdAt: '2027-01-15T12:00:00.000Z',
};

let stub: ApiStub;

beforeEach(() => {
  stub = installApiStub([]);
  configureTestApiClient();
  resetShareHandoff();
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetShareHandoff();
});

function lookups() {
  return stub.requests.filter((request) => request.path.startsWith('/v1/conversations/with/'));
}

function answerLookup(reply: StubReply): void {
  stub.use([{ method: 'GET', path: LOOKUP_PATH, reply }]);
}

/** Lets the answers and the effects that follow them arrive. */
async function settle(): Promise<void> {
  for (let round = 0; round < 6; round += 1) {
    await act(async () => {
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });
    });
  }
}

async function mount(profile: UserProfile | null) {
  const hook = renderHookWithClient(() => useMessageHref(profile));
  await settle();
  return hook;
}

describe('useMessageHref', () => {
  it('null when canMessage is false and no lookup is sent', async () => {
    answerLookup(json(200, { conversation: null, startMode: 'request' }));
    const hook = await mount({ ...BELL, canMessage: false });
    expect(hook.result.current).toBeNull();
    expect(lookups()).toEqual([]);
    expect(recipientFor(BELL.id)).toBeNull();
  });

  it('null without a profile', async () => {
    const hook = await mount(null);
    expect(hook.result.current).toBeNull();
    expect(stub.requests).toEqual([]);
  });

  it("null on one's own profile", async () => {
    answerLookup(json(200, { conversation: null, startMode: 'direct' }));
    const hook = await mount({ ...BELL, isSelf: true });
    expect(hook.result.current).toBeNull();
    expect(lookups()).toEqual([]);
  });

  it('an existing conversation links to it', async () => {
    const answer: ConversationLookup = { conversation: CONVERSATION, startMode: null };
    answerLookup(json(200, answer));
    const hook = await mount(BELL);
    expect(hook.result.current).toBe('/messages/c1');
    expect(lookups()).toHaveLength(1);
  });

  it('no conversation links to the new-pair route', async () => {
    answerLookup(json(200, { conversation: null, startMode: 'request' }));
    const hook = await mount(BELL);
    expect(hook.result.current).toBe(NEW_PAIR);
    expect(lookups()).toHaveLength(1);
  });

  it('while loading and after an error, the new-pair route', async () => {
    answerLookup({ kind: 'hang' });
    const loading = await mount(BELL);
    expect(loading.result.current).toBe(NEW_PAIR);
    expect(lookups()).toHaveLength(1);
    loading.unmount();
    queryClient.get().clear();

    answerLookup(apiError(503, 'unavailable'));
    const failed = await mount(BELL);
    expect(lookups()).toHaveLength(2);
    expect(failed.result.current).toBe(NEW_PAIR);
  });

  it('the new-pair route remembers the recipient', async () => {
    answerLookup(json(200, { conversation: null, startMode: 'request' }));
    await mount(BELL);
    expect(recipientFor(BELL.id)).toEqual({
      id: BELL.id,
      handle: BELL.handle,
      name: BELL.name,
      avatar: BELL.avatar,
      claimedPerson: BELL.claimedPerson,
      viewer: BELL.viewer,
    });
  });

  it('an existing conversation remembers nothing', async () => {
    // The lookup already answered (the thread or the picker read it): the first render links to it.
    const answer: ConversationLookup = { conversation: CONVERSATION, startMode: null };
    queryClient.get().setQueryData(getLookupConversationQueryKey(BELL.id), answer);
    answerLookup(json(200, answer));
    const hook = await mount(BELL);
    expect(hook.result.current).toBe('/messages/c1');
    expect(recipientFor(BELL.id)).toBeNull();
  });
});
