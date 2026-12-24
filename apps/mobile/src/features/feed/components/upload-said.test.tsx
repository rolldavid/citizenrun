import { screen } from '@testing-library/react';
import { AccessibilityInfo } from 'react-native';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import * as fixtures from '@/features/feed/view-models/home.fixtures';
import type { HomeViewModel } from '@/features/feed/view-models/home.types';
import type { PostUploadViewModel } from '@/features/post';
import { renderWithProviders } from '@/test/render';

import { UploadSaid } from './upload-said';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
// react-native-safe-area-context 5.11.1 names its CommonJS build as `main`. The test resolver picks
// that build, and it loads the phone's React Native; the module build is the one that runs on the web:
// https://github.com/AppAndFlow/react-native-safe-area-context/blob/v5.11.1/package.json
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
// An interface icon loads no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('an interface icon loads no asset');
  },
}));

type Upload = NonNullable<PostUploadViewModel>;

function uploadOf(vm: HomeViewModel): Upload {
  if (vm.status !== 'ready' || vm.data.upload === null) throw new Error('no upload in the fixture');
  return vm.data.upload;
}

const told = vi.fn<(text: string) => void>();
const region = (): string => screen.getByTestId('feed.upload-said').textContent;

beforeEach(() => {
  told.mockClear();
  vi.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(told);
});

describe('UploadSaid', () => {
  it('says each file as it starts and then that the post is sent, and never how much has gone', () => {
    const upload = uploadOf(fixtures.uploadProgress);
    if (upload.status !== 'uploading') throw new Error('the fixture is not uploading');
    const at = (current: number, sentBytes: number): Upload => ({
      ...upload,
      current,
      total: 3,
      sentBytes,
    });
    const view = renderWithProviders(<UploadSaid upload={null} postedSeq={4} />);
    expect(region()).toBe('');
    for (const step of [at(1, 1), at(1, 2), at(2, 3), at(3, 4)]) {
      view.rerender(<UploadSaid upload={step} postedSeq={4} />);
    }
    expect(region()).toBe('Uploading 3 of 3');
    view.rerender(<UploadSaid upload={null} postedSeq={5} />);
    expect(region()).toBe('Posted.');
    expect(told.mock.calls.map(([text]) => text)).toEqual([
      'Uploading 1 of 3',
      'Uploading 2 of 3',
      'Uploading 3 of 3',
      'Posted.',
    ]);
  });

  it('says why a post was not sent to a phone, where the notice is not read by itself', () => {
    const view = renderWithProviders(
      <UploadSaid upload={uploadOf(fixtures.uploadPreparing)} postedSeq={0} />,
    );
    expect(region()).toBe('Preparing your video…');
    view.rerender(<UploadSaid upload={uploadOf(fixtures.uploadFailed)} postedSeq={0} />);
    expect(told).toHaveBeenLastCalledWith(expect.stringMatching(/upload/i));
    // The web's notice is an alert, which is read as it comes: it is not said twice.
    expect(region()).toBe('Preparing your video…');
  });

  it('a post that is given up on the way is not called posted', () => {
    const upload = uploadOf(fixtures.uploadProgress);
    const view = renderWithProviders(<UploadSaid upload={upload} postedSeq={0} />);
    view.rerender(<UploadSaid upload={null} postedSeq={0} />);
    expect(told).toHaveBeenCalledTimes(1);
  });
});
