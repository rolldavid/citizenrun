import { describe, expect, it } from 'vitest';

import { resetPlatformFakes } from './index';
import { push, pushFake } from './push';

const THREAD = { url: '/messages/c1', nid: null, t: 'message' };
const OTHER = { url: '/messages/c2', nid: null, t: 'message' };

const SHOWN = {
  shouldShowBanner: true,
  shouldShowList: true,
  shouldPlaySound: true,
  shouldSetBadge: false,
};
const HIDDEN = {
  shouldShowBanner: false,
  shouldShowList: false,
  shouldPlaySound: false,
  shouldSetBadge: false,
};

describe('push fake: the foreground filter', () => {
  it('every push shows before a filter is set', () => {
    expect(pushFake.deliverForeground(THREAD)).toEqual(SHOWN);
  });

  it('deliverForeground applies the registered filter', () => {
    const received: unknown[] = [];
    push.setForegroundFilter((data) => {
      received.push(data);
      return data['url'] !== '/messages/c1';
    });
    expect(pushFake.deliverForeground(THREAD)).toEqual(HIDDEN);
    expect(pushFake.deliverForeground(OTHER)).toEqual(SHOWN);
    expect(received).toEqual([THREAD, OTHER]);

    // A later filter replaces the earlier one.
    push.setForegroundFilter(() => true);
    expect(pushFake.deliverForeground(THREAD)).toEqual(SHOWN);
  });

  it('deliverForeground shows when the filter throws', () => {
    push.setForegroundFilter(() => {
      throw new Error('fixture filter failure');
    });
    expect(pushFake.deliverForeground(THREAD)).toEqual(SHOWN);
  });

  it('reset restores the always-true filter', () => {
    push.setForegroundFilter(() => false);
    expect(pushFake.deliverForeground(THREAD)).toEqual(HIDDEN);
    pushFake.reset();
    expect(pushFake.deliverForeground(THREAD)).toEqual(SHOWN);
    expect(pushFake.calls).toEqual([]);

    push.setForegroundFilter(() => false);
    resetPlatformFakes();
    expect(pushFake.deliverForeground(THREAD)).toEqual(SHOWN);
    expect(pushFake.calls).toEqual([]);
  });

  it('the recorded call holds no function', () => {
    push.setForegroundFilter(() => false);
    expect(pushFake.calls).toEqual([{ op: 'setForegroundFilter' }]);
    for (const call of pushFake.calls) {
      for (const value of Object.values(call)) {
        expect(typeof value).not.toBe('function');
      }
    }
  });
});
