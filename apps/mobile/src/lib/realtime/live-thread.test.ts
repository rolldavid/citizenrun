import { afterEach, describe, expect, it } from 'vitest';

import { liveThread, showWhileForeground } from './live-thread';

afterEach(() => {
  liveThread.set(null);
});

describe('liveThread', () => {
  it('set and get the open conversation', () => {
    expect(liveThread.get()).toBeNull();
    liveThread.set('c1');
    expect(liveThread.get()).toBe('c1');
    liveThread.set(null);
    expect(liveThread.get()).toBeNull();
  });
});

describe('showWhileForeground', () => {
  it('the filter hides a push for the open conversation', () => {
    liveThread.set('c1');
    expect(showWhileForeground({ url: '/messages/c1', nid: null, t: 'message' })).toBe(false);
    for (const kind of ['dm', 'group', 'discussion']) {
      expect(showWhileForeground({ url: `/chats/${kind}/c1`, nid: null, t: 'message' })).toBe(
        false,
      );
      expect(showWhileForeground({ url: `/chats/${kind}/c2`, nid: null, t: 'message' })).toBe(true);
    }
  });

  it('hides a push of the open group or discussion', () => {
    liveThread.set('r1');
    for (const url of ['/chats/group/r1', '/chats/discussion/r1']) {
      expect(showWhileForeground({ url, nid: 'n1', t: 'room_reply' }), url).toBe(false);
    }
    // Of a chat that must stay nameless, or an invitation, the push leads to a list.
    for (const url of ['/chats', '/chats/requests', '/chats/group/r2', '/office/r1']) {
      expect(showWhileForeground({ url, nid: 'n1', t: 'room_reply' }), url).toBe(true);
    }
  });

  it('shows a push for another conversation', () => {
    liveThread.set('c1');
    expect(showWhileForeground({ url: '/messages/c2', nid: null, t: 'message' })).toBe(true);
  });

  it('shows every push when no thread is open', () => {
    expect(showWhileForeground({ url: '/messages/c1', nid: null, t: 'message' })).toBe(true);
  });

  it('shows a push of another kind', () => {
    liveThread.set('c1');
    expect(showWhileForeground({ url: '/office/durham-mayor', nid: 'n1', t: 'office' })).toBe(true);
  });

  it('shows a push whose data has no url', () => {
    liveThread.set('c1');
    expect(showWhileForeground({ t: 'message' })).toBe(true);
  });
});
