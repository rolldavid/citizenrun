import { describe, expect, it } from 'vitest';
import { appOfferedTo } from './app-offer.ts';

const APPLE = 'https://apps.apple.example.test/app/id1234567890';
const GOOGLE = 'https://play.example.test/store/apps/details?id=org.example.app';
const DEVICES = ['ios', 'android', 'desktop'] as const;

describe('who the app is offered to', () => {
  const offered = (
    host: string | null,
    appStoreUrl: string | null,
    playStoreUrl: string | null,
  ): boolean[] =>
    DEVICES.map((device) => appOfferedTo(device, { host, appStoreUrl, playStoreUrl }));

  it('a phone with its own store, a desktop with either', () => {
    expect(offered('example.test', null, null)).toEqual([false, false, false]);
    expect(offered('example.test', APPLE, null)).toEqual([true, false, true]);
    expect(offered('example.test', null, GOOGLE)).toEqual([false, true, true]);
    expect(offered('example.test', APPLE, GOOGLE)).toEqual([true, true, true]);
  });

  it('everyone on a build with no domain of its own, which is the local stack', () => {
    expect(offered(null, null, null)).toEqual([true, true, true]);
  });
});
