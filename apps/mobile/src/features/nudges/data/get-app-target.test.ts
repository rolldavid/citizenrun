import { describe, expect, it, vi } from 'vitest';

import { APP_BAR_RETURN_DAYS } from '@/platform/storage/keys';
import type { AppTarget } from '@/platform/links';
import { linksFake } from '@/test/platform/links';

import { GET_APP_BAR } from './get-app-bar.config';
import { getAppTarget } from './get-app-target';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({
  default: { expoConfig: { extra: { variant: 'development' } } },
}));

const LINK: AppTarget = { kind: 'link', href: 'https://go.example.test/', device: 'ios' };

describe('getAppTarget', () => {
  it('paths are made safe', () => {
    const asked: string[] = [];
    linksFake.appPromotionSupported = true;
    linksFake.scriptAppTarget((path) => {
      asked.push(path);
      return LINK;
    });
    expect(getAppTarget('//evil.example')).toEqual(LINK);
    expect(getAppTarget('/office/x')).toEqual(LINK);
    expect(asked).toEqual(['/', '/office/x']);
  });

  it('phones answer null', () => {
    linksFake.appPromotionSupported = false;
    linksFake.scriptAppTarget(null);
    expect(getAppTarget('/office/x')).toBeNull();
  });
});

describe('GET_APP_BAR', () => {
  it('GET_APP_BAR.returnAfterDays equals the storage rule', () => {
    expect(GET_APP_BAR.returnAfterDays).toBe(APP_BAR_RETURN_DAYS);
  });
});
