import { ApiError } from '@citizenrun/shared';
import { describe, expect, it, vi } from 'vitest';

import { reportFlowStates } from '@/features/record/fixtures';

import {
  buildCommittee,
  committeeFocusFrom,
  committeeNotFound,
  isCommitteeId,
  topicListHref,
} from './committee.build';
import { committeeDetail, SHARE_MENU_CLOSED } from './money-fixture-builders';

// The record feature's index, which this reads through, also exports its screens.
// react-native-safe-area-context 5.11.1 names its CommonJS build as `main`, which loads the phone's
// React Native; the module build is the one that runs on the web.
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
// react-native-svg 15.16.0 does the same; its module build is the one that runs on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module only the app's bundler provides; nothing here
// draws an asset.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));

const noop = (): void => undefined;
const DETAIL = committeeDetail();
const BIND = {
  focus: null,
  topicListHref,
  report: reportFlowStates.reportIdleSignedIn,
  share: noop,
  shareMenu: SHARE_MENU_CLOSED,
  publicPage: null,
  onOpenLink: noop,
  onRefresh: noop,
};
const READY = { status: 'ready' as const, data: DETAIL, refreshing: false, stale: false };

describe('buildCommittee', () => {
  it('passes the committee through unchanged', () => {
    const vm = buildCommittee({ fecId: 'C00000001', committee: READY, error: null, bind: BIND });
    expect(vm).toMatchObject({ status: 'ready', data: { committee: DETAIL, focus: null } });
  });

  it('an id that is no FEC committee id is notFound', () => {
    for (const fecId of ['c00000001', 'C0000001', 'C000000012', 'H6ZZ00001', '']) {
      expect(isCommitteeId(fecId)).toBe(false);
      expect(
        buildCommittee({ fecId, committee: { status: 'loading' }, error: null, bind: BIND }),
      ).toEqual({ status: 'notFound' });
    }
    expect(isCommitteeId('C00000001')).toBe(true);
  });

  it('400 and 404 are notFound, other errors are errors', () => {
    expect(committeeNotFound(new ApiError('not_found'))).toBe(true);
    expect(committeeNotFound(new ApiError('invalid_request'))).toBe(true);
    expect(committeeNotFound(new ApiError('internal'))).toBe(false);
    const failed = { status: 'error' as const, code: 'not_found' as const, onRetry: noop };
    expect(
      buildCommittee({
        fecId: 'C00000001',
        committee: failed,
        error: new ApiError('not_found'),
        bind: BIND,
      }),
    ).toEqual({ status: 'notFound' });
    const internal = { status: 'error' as const, code: 'internal' as const, onRetry: noop };
    expect(
      buildCommittee({
        fecId: 'C00000001',
        committee: internal,
        error: new ApiError('internal'),
        bind: BIND,
      }),
    ).toBe(internal);
  });

  it('a page whose committee is gone after a refetch is notFound', () => {
    expect(
      buildCommittee({
        fecId: 'C00000001',
        committee: READY,
        error: new ApiError('not_found'),
        bind: BIND,
      }),
    ).toEqual({ status: 'notFound' });
  });
});

describe('topic list href', () => {
  it("leads to that topic's list on How we count", () => {
    expect(topicListHref('climate')).toBe('/how-we-count#topic-climate');
    expect(topicListHref('defund-israel')).toBe('/how-we-count#topic-defund-israel');
    const vm = buildCommittee({ fecId: 'C00000001', committee: READY, error: null, bind: BIND });
    if (vm.status !== 'ready') throw new Error(`expected ready, got ${vm.status}`);
    expect(vm.data.topicListHref('healthcare')).toBe('/how-we-count#topic-healthcare');
  });
});

describe('committeeFocusFrom', () => {
  it('fact wins, then platform, then topic', () => {
    expect(committeeFocusFrom({ fact: 'a|b', platform: '1', topic: 'climate' })).toEqual({
      param: 'fact',
      value: 'a|b',
    });
    expect(committeeFocusFrom({ platform: '1', topic: 'climate' })).toEqual({
      param: 'platform',
      value: '1',
    });
    expect(committeeFocusFrom({ topic: 'climate' })).toEqual({ param: 'topic', value: 'climate' });
    expect(committeeFocusFrom({})).toBeNull();
  });

  it('an unknown topic is ignored', () => {
    expect(committeeFocusFrom({ topic: 'xyz' })).toBeNull();
    expect(committeeFocusFrom({ topic: '' })).toBeNull();
    expect(committeeFocusFrom({ topic: 'topic-climate' })).toBeNull();
  });

  it('platform other than 1 is ignored', () => {
    expect(committeeFocusFrom({ platform: 'yes' })).toBeNull();
    expect(committeeFocusFrom({ platform: '0', topic: 'healthcare' })).toEqual({
      param: 'topic',
      value: 'healthcare',
    });
  });

  it('an array takes its first item', () => {
    expect(committeeFocusFrom({ topic: ['healthcare', 'climate'] })).toEqual({
      param: 'topic',
      value: 'healthcare',
    });
    expect(committeeFocusFrom({ platform: ['1', '0'] })).toEqual({ param: 'platform', value: '1' });
  });
});
