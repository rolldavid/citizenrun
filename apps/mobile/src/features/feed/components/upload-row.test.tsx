import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import * as fixtures from '@/features/feed/view-models/home.fixtures';
import type { HomeViewModel } from '@/features/feed/view-models/home.types';
import type { PostUploadViewModel } from '@/features/post';
import { renderWithProviders, setViewport } from '@/test/render';

import { UploadRow } from './upload-row';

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

type Failed = Extract<NonNullable<PostUploadViewModel>, { status: 'failed' }>;

/** The upload of one Home fixture. */
function uploadOf(vm: HomeViewModel): PostUploadViewModel {
  if (vm.status !== 'ready') throw new Error('the fixture is not a ready state');
  return vm.data.upload;
}

function failedOf(vm: HomeViewModel): Failed {
  const upload = uploadOf(vm);
  if (upload?.status !== 'failed') throw new Error('the fixture is not a failed upload');
  return upload;
}

/** Renders the row from one upload, in place of whatever was drawn before. */
function draw(upload: PostUploadViewModel, width = 430): void {
  cleanup();
  setViewport(width, 932);
  renderWithProviders(<UploadRow upload={upload} />);
}

/** What a screen reader calls an element: its label, or the words in it. */
function nameOf(element: Element): string {
  return (element.getAttribute('aria-label') ?? element.textContent).trim();
}

describe('UploadRow', () => {
  it('draws nothing with no post on its way', () => {
    draw(uploadOf(fixtures.homeFeed));
    expect(screen.queryByTestId('feed.upload')).toBeNull();
    expect(screen.queryByRole('progressbar')).toBeNull();
  });

  it('uploadPreparing shows a progress bar and what is being done', () => {
    draw(uploadOf(fixtures.uploadPreparing));
    const row = screen.getByTestId('feed.upload');
    const bar = within(row).getByRole('progressbar', { name: 'Preparing your video…' });
    expect(bar.getAttribute('aria-valuenow')).toBe('0.4');
    expect(bar.getAttribute('aria-valuemax')).toBe('1');
    expect(row.textContent).toContain('Preparing your video…');
    expect(within(row).getAllByRole('button').map(nameOf)).toEqual(['Discard post']);
  });

  it('uploadProgress reads how many files have gone, and moves by the bytes sent', () => {
    draw(uploadOf(fixtures.uploadProgress));
    const row = screen.getByTestId('feed.upload');
    const bar = within(row).getByRole('progressbar', { name: 'Uploading 2 of 3' });
    expect(bar.getAttribute('aria-valuenow')).toBe('1800000');
    expect(bar.getAttribute('aria-valuemax')).toBe('3000000');
    // No percentage is drawn.
    expect(row.textContent).not.toContain('%');
    expect(within(row).getAllByRole('button').map(nameOf)).toEqual(['Discard post']);
  });

  it('a post on its way can be discarded at every width', () => {
    const onDiscard = vi.fn();
    for (const vm of [fixtures.uploadPreparing, fixtures.uploadProgress]) {
      const upload = uploadOf(vm);
      if (upload === null) throw new Error('the fixture has no upload');
      for (const width of [360, 430, 820, 1440]) {
        onDiscard.mockClear();
        draw({ ...upload, onDiscard }, width);
        fireEvent.click(screen.getByTestId('feed.upload-discard'));
        expect(onDiscard).toHaveBeenCalledTimes(1);
      }
    }
  });

  it('uploadFailed offers another try and a way out', () => {
    const onRetry = vi.fn();
    const onDiscard = vi.fn();
    for (const width of [430, 1440]) {
      draw({ ...failedOf(fixtures.uploadFailed), onRetry, onDiscard }, width);
      const row = screen.getByTestId('feed.upload');
      expect(within(row).getByRole('alert').textContent).toContain("The upload didn't finish.");
      expect(within(row).getAllByRole('button').map(nameOf)).toEqual(['Try again', 'Discard post']);
    }
    fireEvent.click(screen.getByTestId('feed.upload-retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(onDiscard).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('feed.upload-discard'));
    expect(onDiscard).toHaveBeenCalledTimes(1);
  });

  it('uploadRefused offers to edit the post beside the way out', () => {
    const onEdit = vi.fn();
    const onDiscard = vi.fn();
    draw({ ...failedOf(fixtures.uploadRefused), onEdit, onDiscard });
    const row = screen.getByTestId('feed.upload');
    expect(screen.queryByTestId('feed.upload-retry')).toBeNull();
    expect(within(row).getAllByRole('button').map(nameOf)).toEqual(['Edit', 'Discard post']);
    fireEvent.click(screen.getByTestId('feed.upload-edit'));
    expect(onEdit).toHaveBeenCalledTimes(1);
    expect(onDiscard).not.toHaveBeenCalled();
  });

  it('a refusal that no change of the post can help offers only the way out', () => {
    const onDiscard = vi.fn();
    draw({
      ...failedOf(fixtures.uploadRefused),
      failure: 'uploads_paused',
      onEdit: null,
      onDiscard,
    });
    const row = screen.getByTestId('feed.upload');
    expect(within(row).getByRole('alert').textContent).not.toBe('');
    expect(screen.queryByTestId('feed.upload-retry')).toBeNull();
    expect(within(row).getAllByRole('button').map(nameOf)).toEqual(['Discard post']);
    fireEvent.click(screen.getByTestId('feed.upload-discard'));
    expect(onDiscard).toHaveBeenCalledTimes(1);
  });

  it('every state reads from the catalog', () => {
    for (const vm of [
      fixtures.uploadPreparing,
      fixtures.uploadProgress,
      fixtures.uploadFailed,
      fixtures.uploadRefused,
    ]) {
      draw(uploadOf(vm));
      const words = screen.getByTestId('feed.upload').textContent;
      expect(words).not.toContain('{{');
      expect(words).not.toMatch(/\b(?:post|common|errors):[a-z]/u);
    }
  });
});
