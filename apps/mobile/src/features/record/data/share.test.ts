import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { configureTestApiClient, installApiStub } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';
import { sessionFake } from '@/test/platform/session';
import { shareFake } from '@/test/platform/share';

import { LINK_SHARE_CLOSED, absoluteLink, createLinkShare } from './share';
import type { LinkShareState } from './share';

vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));

const RECEIPT = '/c/dana-fixture/record/climate?quote=abc';

let stub: ApiStub;

beforeEach(() => {
  stub = installApiStub([]);
  configureTestApiClient();
  sessionFake.setApiOrigin('http://api.test');
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Lets the module's promises settle. */
async function settle(): Promise<void> {
  for (let round = 0; round < 5; round += 1) {
    await Promise.resolve();
  }
}

function open(): { states: LinkShareState[]; share: ReturnType<typeof createLinkShare> } {
  const states: LinkShareState[] = [];
  const share = createLinkShare((state) => {
    states.push(state);
  });
  return { states, share };
}

describe('sharing a record link', () => {
  it('prepares a link request for the absolute URL, never an image request', async () => {
    const { states, share } = open();
    share.open(RECEIPT, 'Dana Fixture');
    await settle();
    expect(shareFake.calls).toEqual([
      { op: 'prepare', kind: 'link', url: `http://api.test${RECEIPT}` },
    ]);
    expect(shareFake.calls.some((call) => call.kind === 'office')).toBe(false);
    expect(states.at(-1)).toEqual({ open: true, items: ['shareLink'], notice: null });
  });

  it('records no feed event and makes no request', async () => {
    const { share } = open();
    share.open(RECEIPT, 'Dana Fixture');
    await settle();
    share.select('shareLink');
    await settle();
    expect(shareFake.calls.map((call) => call.op)).toEqual(['prepare', 'shareLink', 'release']);
    expect(stub.requests).toEqual([]);
  });

  it('offers the items the device has, in the menu order', async () => {
    shareFake.setCapabilities({ nativeSheetSupported: true, copySupported: true });
    const { states, share } = open();
    share.open('/measures/zz-2025-zz-101-0a1b2c3d', 'ZZ 101');
    await settle();
    expect(states.at(-1)?.items).toEqual(['shareLink', 'copyLink']);
  });

  it('copying closes the menu and raises the copied notice', async () => {
    shareFake.setCapabilities({ nativeSheetSupported: false, copySupported: true });
    const { states, share } = open();
    share.open(RECEIPT, 'Dana Fixture');
    await settle();
    share.select('copyLink');
    await settle();
    expect(states.at(-1)).toEqual({ open: false, items: [], notice: { seq: 1, kind: 'copied' } });
    expect(shareFake.calls.map((call) => call.op)).toEqual(['prepare', 'copyLink', 'release']);
  });

  it('a failed share keeps the menu open with the failed notice', async () => {
    shareFake.scriptOutcome('shareLink', 'failed');
    const { states, share } = open();
    share.open(RECEIPT, 'Dana Fixture');
    await settle();
    share.select('shareLink');
    await settle();
    expect(states.at(-1)).toEqual({
      open: true,
      items: ['shareLink'],
      notice: { seq: 1, kind: 'failed' },
    });
  });

  it('a device with no item opens nothing and raises the failed notice', async () => {
    shareFake.setCapabilities({ nativeSheetSupported: false, copySupported: false });
    const { states, share } = open();
    share.open(RECEIPT, 'Dana Fixture');
    await settle();
    expect(shareFake.calls).toEqual([]);
    expect(states).toEqual([{ ...LINK_SHARE_CLOSED, notice: { seq: 1, kind: 'failed' } }]);
  });

  it('closing and disposing release the prepared share', async () => {
    const { share } = open();
    share.open(RECEIPT, 'Dana Fixture');
    await settle();
    share.close();
    share.open(RECEIPT, 'Dana Fixture');
    await settle();
    share.dispose();
    expect(shareFake.calls.map((call) => call.op)).toEqual([
      'prepare',
      'release',
      'prepare',
      'release',
    ]);
  });

  it('a path becomes absolute on the API origin while the variant has no host', () => {
    expect(absoluteLink('/c/dana-fixture/record')).toBe('http://api.test/c/dana-fixture/record');
  });
});
