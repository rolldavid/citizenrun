import type { Me, SearchResult } from '@citizenrun/shared';
import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { writeMeToCache } from '@/features/system';
import { markNavigationReady, resetNavigationState, trackCurrentPath } from '@/lib/navigation';
import { fixtureOfficeSummary } from '@/lib/view-models/__fixtures__/civic';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { queryClient } from '@/platform/query-client';
import { storage } from '@/platform/storage';
import { upload } from '@/platform/upload';
import type { PickedPhoto, PickedVideo, PickOutcome } from '@/platform/upload';
import { configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';
import { linksFake } from '@/test/platform/links';
import { storageFake } from '@/test/platform/storage';
import { uploadFake } from '@/test/platform/upload';
import { renderHookWithClient } from '@/test/render-hook';
import { resetRouterMock, routerCalls } from '@/test/router-mock';

import { postUpload } from '../data/post-upload';

import { cropRectFor, useCreateViewModel } from './use-create-view-model';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));
vi.mock('expo-splash-screen', () => ({ hideAsync: () => Promise.resolve() }));
// The system feature's index also exports its screens. react-native-safe-area-context 5.11.1 and
// react-native-svg 15.16.0 name their CommonJS builds as `main`, which load the phone files; the
// module builds are the ones that run on the web.
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a view-model test loads no asset');
  },
}));

const NOW = new Date('2027-03-01T12:00:00.000Z');
const ESTABLISHED: Partial<Me> = { newAccountUntil: '2027-01-22T11:59:00.000Z' };

function photo(n: number, width = 1080, height = 1350): PickedPhoto {
  return {
    kind: 'photo',
    previewUri: `blob:fixture-${String(n)}`,
    width,
    height,
    mimeType: 'image/jpeg',
    fileSize: 1000 * n,
  };
}

const CLIP: PickedVideo = {
  kind: 'video',
  previewUri: 'blob:fixture-clip',
  width: 720,
  height: 1280,
  durationMs: 4000,
  mimeType: 'video/mp4',
  fileSize: 2_000_000,
};

function picked(items: readonly (PickedPhoto | PickedVideo)[]): PickOutcome {
  return { kind: 'picked', items, truncated: false };
}

let stub: ApiStub;

/** Moves the fake clock, then lets the answers and the queries' notifications arrive. */
async function advance(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
  for (let round = 0; round < 5; round += 1) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
  }
}

function mount(
  options: { me?: Partial<Me>; presentation?: 'screen' | 'dialog'; onClose?: () => void } = {},
) {
  writeMeToCache(queryClient.get(), fixtureMe({ ...ESTABLISHED, ...options.me }));
  const presentation = options.presentation ?? 'screen';
  return renderHookWithClient(() =>
    useCreateViewModel(
      options.onClose === undefined ? { presentation } : { presentation, onClose: options.onClose },
    ),
  );
}

type Hook = ReturnType<typeof mount>;

async function choose(hook: Hook, outcome: PickOutcome): Promise<void> {
  uploadFake.scriptPickPostMedia(outcome);
  act(() => {
    hook.result.current.onChoose();
  });
  await advance(0);
}

async function toDetails(hook: Hook, photos = [photo(1), photo(2)]): Promise<void> {
  await choose(hook, picked(photos));
  act(() => {
    hook.result.current.onNext();
  });
  await advance(0);
  expect(hook.result.current.stage).toBe('details');
}

function ops(op: string) {
  return uploadFake.calls.filter((call) => call.op === op);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.setSystemTime(NOW);
  stub = installApiStub([{ method: 'POST', path: '/v1/uploads', reply: { kind: 'hang' } }]);
  configureTestApiClient();
  markNavigationReady();
  postUpload.resetForTests();
});

afterEach(() => {
  postUpload.resetForTests();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  resetRouterMock();
  resetNavigationState();
});

describe('useCreateViewModel', () => {
  it('choosing calls the picker in the press', async () => {
    const hook = mount();
    expect(hook.result.current.stage).toBe('pick');
    uploadFake.scriptPickPostMedia(picked([photo(1), photo(2)]));
    act(() => {
      hook.result.current.onChoose();
      // Entered before any await: the browser's file chooser needs the press.
      expect(ops('pickPostMedia')).toHaveLength(1);
    });
    expect(hook.result.current.picking).toBe(true);
    await advance(0);
    expect(hook.result.current.picking).toBe(false);
    expect(hook.result.current.stage).toBe('crop');
    expect(hook.result.current.media.map((item) => item.previewUri)).toEqual([
      'blob:fixture-1',
      'blob:fixture-2',
    ]);
    expect(hook.result.current.onAddMore).not.toBeNull();
  });

  it('a video goes to the details and is not prepared on this screen', async () => {
    const hook = mount();
    await choose(hook, picked([CLIP]));
    expect(hook.result.current.stage).toBe('details');
    expect(hook.result.current.onAddMore).toBeNull();
    expect(ops('prepareVideo')).toHaveLength(0);
  });

  it('a cancelled pick changes nothing', async () => {
    const hook = mount();
    await choose(hook, { kind: 'cancelled' });
    expect(hook.result.current.stage).toBe('pick');
    expect(hook.result.current.failure).toBeNull();
  });

  it('the camera asks permission first and explains a refusal', async () => {
    const hook = mount();
    uploadFake.scriptCameraPermission('undetermined', 'denied');
    act(() => {
      hook.result.current.onCapture('photo');
    });
    await advance(0);
    expect(uploadFake.calls.map((call) => call.op)).toEqual([
      'useFileDrop',
      'getCameraPermission',
      'requestCameraPermission',
    ]);
    expect(hook.result.current.failure).toBe('camera_denied');

    uploadFake.scriptCameraPermission('blocked');
    act(() => {
      hook.result.current.onCapture('video');
    });
    await advance(0);
    expect(hook.result.current.failure).toBe('camera_blocked');
    expect(ops('capture')).toHaveLength(0);
    act(() => {
      hook.result.current.onOpenSettings();
    });
    expect(linksFake.calls).toEqual([{ op: 'openAppSettings' }]);

    uploadFake.scriptCameraPermission('granted');
    uploadFake.scriptCapture(picked([photo(3)]));
    act(() => {
      hook.result.current.onCapture('photo');
    });
    await advance(0);
    expect(ops('capture')).toEqual([{ op: 'capture', kind: 'photo', size: null }]);
    expect(hook.result.current.stage).toBe('crop');
    expect(hook.result.current.failure).toBeNull();
  });

  it('Next prepares every photo with its crop', async () => {
    const prepare = vi.spyOn(upload, 'preparePhoto');
    const hook = mount();
    await choose(hook, picked([photo(1, 1080, 1350), photo(2, 1000, 1000), photo(3, 1600, 900)]));
    const [first] = hook.result.current.media;
    act(() => {
      hook.result.current.onCropChange(first?.id ?? '', {
        x: 10.4,
        y: 20.6,
        width: 800.2,
        height: 1000,
      });
    });
    act(() => {
      hook.result.current.onNext();
    });
    expect(hook.result.current.preparing).toBe(true);
    await advance(0);

    expect(prepare.mock.calls.map(([item, options]) => [item.previewUri, options.crop])).toEqual([
      ['blob:fixture-1', { originX: 10, originY: 21, width: 800, height: 1000 }],
      ['blob:fixture-2', { originX: 100, originY: 0, width: 800, height: 1000 }],
      ['blob:fixture-3', { originX: 440, originY: 0, width: 720, height: 900 }],
    ]);
    expect(hook.result.current.stage).toBe('details');
    expect(hook.result.current.preparing).toBe(false);
  });

  it('a square post crops every photo square', () => {
    expect(cropRectFor({ width: 1600, height: 900, crop: null }, 'square')).toEqual({
      originX: 350,
      originY: 0,
      width: 900,
      height: 900,
    });
    // A crop past the image's edge is kept inside it.
    expect(
      cropRectFor(
        { width: 1000, height: 1000, crop: { x: -5, y: 900, width: 800, height: 400 } },
        'square',
      ),
    ).toEqual({ originX: 0, originY: 900, width: 800, height: 100 });
  });

  it('a refused photo stays on the crop', async () => {
    const hook = mount();
    await choose(hook, picked([photo(1), photo(2)]));
    uploadFake.scriptPrepare({ kind: 'rejected', reason: 'photo_too_large' });
    act(() => {
      hook.result.current.onNext();
    });
    await advance(0);
    expect(hook.result.current.stage).toBe('crop');
    expect(hook.result.current.failure).toBe('photo_too_large');
    expect(ops('preparePhoto')).toHaveLength(1);
  });

  it('the caption draft is saved after 500 ms', async () => {
    const hook = mount();
    act(() => {
      hook.result.current.onCaptionChange('A fixture');
      hook.result.current.onCaptionChange('A fixture caption');
    });
    await advance(499);
    expect(storageFake.calls).toEqual([]);
    await advance(1);
    expect(storageFake.calls).toEqual([{ op: 'set', key: 'draft:post' }]);
    expect(storage.get('draft:post')).toEqual({
      text: 'A fixture caption',
      savedAt: new Date(NOW.getTime() + 500).toISOString(),
    });
  });

  it('reads the draft once on mount', () => {
    storageFake.seed({ 'draft:post': { text: 'An earlier caption', savedAt: NOW.toISOString() } });
    const hook = mount();
    expect(hook.result.current.draftCaption).toBe('An earlier caption');
  });

  it("a new account's link is refused before leaving", async () => {
    const hook = mount({ me: { newAccountUntil: '2027-03-05T12:00:00.000Z' } });
    await toDetails(hook);
    act(() => {
      hook.result.current.onPost('See https://example.test/fixture');
    });
    await advance(0);
    expect(hook.result.current.failure).toBe('links_not_allowed');
    expect(postUpload.getState()).toBeNull();
    expect(stub.requests).toEqual([]);
    expect(routerCalls).toEqual([]);
  });

  it('the first post asks no AI question', async () => {
    const hook = mount();
    await toDetails(hook);
    act(() => {
      hook.result.current.onPost('A fixture caption');
    });
    await advance(0);
    expect(postUpload.getState()).not.toBeNull();
    expect(stub.requests.map((request) => `${request.method} ${request.path}`)).toEqual([
      'POST /v1/uploads',
    ]);
  });

  it('posting leaves for Home', async () => {
    const hook = mount();
    await toDetails(hook);
    act(() => {
      hook.result.current.onPost('  A fixture caption  ');
    });
    expect(routerCalls).toEqual([{ op: 'replace', path: '/' }]);
    // The files belong to the upload now: leaving releases nothing.
    hook.unmount();
    expect(ops('release')).toHaveLength(0);
  });

  it('posting from the dialog over another page closes it and opens Home', async () => {
    trackCurrentPath('/explore');
    const onClose = vi.fn();
    const hook = mount({ presentation: 'dialog', onClose });
    await toDetails(hook);
    act(() => {
      hook.result.current.onPost('');
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(routerCalls).toEqual([{ op: 'push', path: '/' }]);
  });

  it('posting from the dialog over Home only closes it, pushing no second Home', async () => {
    trackCurrentPath('/');
    const onClose = vi.fn();
    const hook = mount({ presentation: 'dialog', onClose });
    await toDetails(hook);
    act(() => {
      hook.result.current.onPost('');
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(routerCalls).toEqual([]);
  });

  it('keeps one post id for the life of the screen', async () => {
    const start = vi.spyOn(postUpload, 'start').mockReturnValueOnce(false);
    const hook = mount();
    await toDetails(hook);
    act(() => {
      hook.result.current.onPost('A fixture caption');
    });
    expect(routerCalls).toEqual([]);
    act(() => {
      hook.result.current.onPost('A fixture caption');
    });
    const ids = start.mock.calls.map(([job]) => job.postId);
    expect(ids).toHaveLength(2);
    expect(ids[0]).toBe(ids[1]);
    expect(start.mock.calls[1]?.[0]).toMatchObject({ caption: 'A fixture caption', tags: [] });
  });

  it('a second post waits for the first', async () => {
    const first = mount();
    await toDetails(first);
    act(() => {
      first.result.current.onPost('The first');
    });
    first.unmount();

    const second = mount();
    expect(second.result.current.uploadBusy).toBe(true);
    await toDetails(second);
    const start = vi.spyOn(postUpload, 'start');
    act(() => {
      second.result.current.onPost('The second');
    });
    expect(start).not.toHaveBeenCalled();
  });

  it('discarding releases and removes the draft', async () => {
    const hook = mount();
    await toDetails(hook);
    act(() => {
      hook.result.current.onBack();
    });
    expect(hook.result.current.stage).toBe('crop');
    act(() => {
      hook.result.current.onBack();
    });
    expect(hook.result.current.confirmDiscard).toBe(true);
    act(() => {
      hook.result.current.onKeepEditing();
    });
    expect(hook.result.current.confirmDiscard).toBe(false);
    act(() => {
      hook.result.current.onDiscard();
    });
    // The prepared files when going back to the crop, then the picked ones.
    expect(ops('release')).toHaveLength(2);
    expect(storageFake.calls).toContainEqual({ op: 'remove', key: 'draft:post' });
    expect(routerCalls).toEqual([{ op: 'replace', path: '/' }]);
  });

  it('leaving without posting releases the picks and keeps the draft', async () => {
    storageFake.seed({ 'draft:post': { text: 'A kept caption', savedAt: NOW.toISOString() } });
    const hook = mount();
    await choose(hook, picked([photo(1)]));
    hook.unmount();
    expect(ops('release')).toHaveLength(1);
    expect(storage.get('draft:post')?.text).toBe('A kept caption');
  });

  it('tags stop at five', async () => {
    const offices = Array.from({ length: 6 }, (_, index) =>
      fixtureOfficeSummary({
        id: `01890000-0000-7000-8000-${String(950 + index).padStart(12, '0')}`,
        title: `Fixture Office ${String(index + 1)}`,
      }),
    );
    const officeResult: SearchResult = {
      searchId: null,
      intent: 'name',
      powers: [],
      items: offices.map((office) => ({ kind: 'office', office, via: 'name', powerId: null })),
    };
    stub.use([
      {
        method: 'GET',
        path: '/v1/search',
        reply: (request) =>
          json(
            200,
            request.query.type === 'office'
              ? officeResult
              : { searchId: null, intent: 'name', powers: [], items: [] },
          ),
      },
    ]);
    const hook = mount();
    act(() => {
      hook.result.current.tagPicker.onQueryChange('fixture');
    });
    await advance(300);
    expect(hook.result.current.tagPicker.status).toBe('ready');
    for (const office of offices) {
      act(() => {
        hook.result.current.tagPicker.onToggle(office.id);
      });
    }
    expect(hook.result.current.tags.map((tag) => tag.label)).toEqual(
      offices.slice(0, 5).map((office) => office.title),
    );
    act(() => {
      hook.result.current.tagPicker.onToggle(offices[0]?.id ?? '');
    });
    expect(hook.result.current.tags).toHaveLength(4);
  });

  it('a chosen person becomes a person tag of the post', async () => {
    const lee = {
      id: '01890000-0000-7000-8000-000000000921',
      slug: 'fixture-candidate-lee',
      name: 'Fixture Candidate Lee',
      party: null,
      partyLabel: {
        kind: 'unknown' as const,
        key: null,
        name: null,
        lines: [],
        sourceUrl: null,
        asOf: null,
        stale: false,
        conflict: false,
      },
      photo: null,
      photoCredit: null,
      claimed: true,
      rosterOnly: false,
      retiredAt: null,
      viewer: { following: false },
    };
    const empty: SearchResult = { searchId: null, intent: 'name', powers: [], items: [] };
    stub.use([
      {
        method: 'GET',
        path: '/v1/search',
        reply: (request) =>
          json(
            200,
            request.query.type === 'person'
              ? { ...empty, items: [{ kind: 'person', person: lee, office: null }] }
              : empty,
          ),
      },
    ]);
    const start = vi.spyOn(postUpload, 'start').mockReturnValueOnce(false);
    const hook = mount();
    await toDetails(hook);
    act(() => {
      hook.result.current.tagPicker.onQueryChange('lee');
    });
    await advance(300);
    expect(hook.result.current.tagPicker.results).toEqual([{ kind: 'person', person: lee }]);
    act(() => {
      hook.result.current.tagPicker.onToggle(lee.id);
    });
    expect(hook.result.current.tags).toEqual([
      { id: lee.id, kind: 'person', label: 'Fixture Candidate Lee' },
    ]);
    act(() => {
      hook.result.current.onPost('');
    });
    expect(start.mock.calls[0]?.[0]).toMatchObject({
      tags: [{ targetType: 'person', targetId: lee.id }],
    });
  });

  it("the drop zone is live only on the dialog's pick stage", () => {
    const screen = mount();
    expect(uploadFake.calls).toEqual([{ op: 'useFileDrop', enabled: false }]);
    screen.unmount();
    uploadFake.reset();

    const dialog = mount({ presentation: 'dialog' });
    expect(uploadFake.calls).toEqual([{ op: 'useFileDrop', enabled: true }]);
    act(() => {
      uploadFake.emitDrop(picked([photo(1)]));
    });
    expect(dialog.result.current.stage).toBe('crop');
    expect(uploadFake.calls).toContainEqual({ op: 'useFileDrop', enabled: false });
  });

  it('paused posting disables choosing', () => {
    const hook = mount({
      me: {
        flags: {
          ...fixtureMe().flags,
          postingOpen: { enabled: false, message: null },
        },
      },
    });
    expect(hook.result.current.flags.postingOpen.enabled).toBe(false);
    act(() => {
      hook.result.current.onChoose();
    });
    expect(ops('pickPostMedia')).toHaveLength(0);
    expect(hook.result.current.picking).toBe(false);
  });

  it('a suspended account cannot choose', () => {
    const hook = mount({ me: { status: 'suspended' } });
    act(() => {
      hook.result.current.onChoose();
    });
    expect(ops('pickPostMedia')).toHaveLength(0);
    expect(hook.result.current.failure).toBe('account_suspended');
  });
});
