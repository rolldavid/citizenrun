import { afterEach, describe, expect, it, vi } from 'vitest';

import type * as WebIndex from './index.web';
import type { Push } from './types';

// The web file in unit:mobile with the browser global it reads (Intl) stubbed (PM-test-seam).

const CHANNEL_NAMES = { social: 'S', messages: 'M', civic: 'C', deadlines: 'D', account: 'A' };

/** An Intl whose formatter resolves to `zone` and accepts any zone it is given. */
function intlAt(zone: string): typeof Intl {
  const DateTimeFormat = function DateTimeFormat() {
    return { resolvedOptions: () => ({ timeZone: zone }) };
  };
  return { ...Intl, DateTimeFormat } as unknown as typeof Intl;
}

function throwingIntl(): typeof Intl {
  const DateTimeFormat = function DateTimeFormat() {
    throw new Error('fixture');
  };
  return { ...Intl, DateTimeFormat } as unknown as typeof Intl;
}

async function load(): Promise<Push> {
  vi.resetModules();
  return (await vi.importActual<typeof WebIndex>('./index.web')).push;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('push on the web', () => {
  it('the web has no push', async () => {
    const push = await load();
    expect(push.supported).toBe(false);
    await expect(push.initialize(CHANNEL_NAMES)).resolves.toBeUndefined();
    await expect(push.getPermission()).resolves.toBe('unsupported');
    await expect(push.requestPermission()).resolves.toBe('unsupported');
    await expect(push.register()).resolves.toEqual({ kind: 'unsupported' });
    await expect(push.getToken()).resolves.toBeNull();
    await expect(push.takeLaunchData()).resolves.toBeNull();
    const listener = vi.fn();
    const off = push.onOpen(listener);
    off();
    off();
    expect(listener).not.toHaveBeenCalled();
  });

  it('the web zone uses Intl', async () => {
    const push = await load();
    vi.stubGlobal('Intl', intlAt('America/Denver'));
    expect(push.deviceTimezone()).toBe('America/Denver');
    vi.stubGlobal('Intl', intlAt(''));
    expect(push.deviceTimezone()).toBe('America/New_York');
    vi.stubGlobal('Intl', throwingIntl());
    expect(push.deviceTimezone()).toBe('America/New_York');
  });
});
