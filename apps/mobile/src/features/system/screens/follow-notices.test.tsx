import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { reportFollow } from '@/lib/follow-notices';
import { renderWithProviders } from '@/test/render';
import { resetRouterMock, routerCalls } from '@/test/router-mock';
import { ToastHost, hideToast } from '@/ui/components/toast';

import { FollowNotices } from './follow-notices';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

const ROOM = '01890000-0000-7000-8000-000000000001';

function say(
  following: boolean,
  response: unknown,
  {
    isStillHere = () => true,
    onUndo = vi.fn(),
  }: { isStillHere?: () => boolean; onUndo?: () => void } = {},
): void {
  act(() => {
    reportFollow({ following, response, isStillHere, onUndo });
  });
}

const said = (): string | null => screen.queryByTestId('follow-notice')?.textContent ?? null;

beforeEach(() => {
  renderWithProviders(
    <>
      <ToastHost>
        <FollowNotices />
      </ToastHost>
    </>,
  );
});

afterEach(() => {
  act(() => {
    hideToast('follow-notice');
  });
  resetRouterMock();
});

describe('FollowNotices', () => {
  it('a follow that brought the discussion opens it on a press', () => {
    say(true, { following: true, chat: { state: 'joined', roomId: ROOM } });
    expect(said()).toContain('Following. Discussion added to Chats.');
    fireEvent.click(screen.getByRole('button', { name: 'Open chat' }));
    expect(routerCalls).toEqual([{ op: 'push', path: `/chats/discussion/${ROOM}` }]);
  });

  it.each([
    ['pending', 'Following. Adding chat …'],
    ['full', 'Following. This discussion is full.'],
    ['chat_limit', 'Following. You are in as many chats as we allow.'],
    ['left', 'Following. You left this discussion.'],
    ['unavailable', "Following. The discussion can't be added right now."],
    ['a state of a later server', "Following. The discussion can't be added right now."],
  ])('a follow whose discussion is %s says so and offers no chat', (state, text) => {
    say(true, { following: true, chat: { state, roomId: null } });
    expect(said()).toContain(text);
    expect(screen.queryByRole('button', { name: 'Open chat' })).toBeNull();
  });

  it('a follow says nothing of a discussion the server does not speak of', () => {
    say(true, { following: true });
    expect(said()).toBeNull();
  });

  it('a follow while no discussion can be joined says nothing, and takes the notice away', () => {
    say(false, null);
    say(true, { following: true, chat: { state: 'paused', roomId: null } });
    expect(said()).toBeNull();
  });

  it.each(['joined', 'pending'])('an unfollow says that the chat stays (%s)', (state) => {
    say(false, { following: false, chat: { state, roomId: null } });
    expect(said()).toContain('Unfollowed. Your chat is still in Chats.');
  });

  it.each([[null], [{ following: false }], [{ chat: { state: 'left', roomId: null } }]])(
    'an unfollow promises no chat that is not there: %j',
    (response) => {
      say(false, response);
      expect(said()).toContain('Unfollowed.');
      expect(said()).not.toContain('chat');
    },
  );

  it('Undo follows again, and a follow takes the notice away', () => {
    const onUndo = vi.fn();
    say(false, null, { onUndo });
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(onUndo).toHaveBeenCalledTimes(1);
    say(false, null);
    say(true, null);
    expect(said()).toBeNull();
  });

  it('nothing is said or undone in a session that began after the press', () => {
    let here = true;
    const onUndo = vi.fn();
    say(false, null, { isStillHere: () => here, onUndo });
    here = false;
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(onUndo).not.toHaveBeenCalled();
    say(false, null, { isStillHere: () => false, onUndo });
    expect(said()).toBeNull();
  });
});
