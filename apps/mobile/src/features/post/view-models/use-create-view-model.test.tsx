import type { Me, SearchResult } from '@citizenrun/shared';
import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { writeMeToCache } from '@/features/system';
import { markNavigationReady, resetNavigationState, trackCurrentPath } from '@/lib/navigation';
import { fixtureOfficeSummary } from '@/lib/view-models/__fixtures__/civic';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { fixtureUser } from '@/lib/view-models/__fixtures__/social';
import { queryClient } from '@/platform/query-client';
import { session } from '@/platform/session';
import { storage } from '@/platform/storage';
import { upload } from '@/platform/upload';
import type { PickedPhoto, PickedVideo, PickOutcome } from '@/platform/upload';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';
import { linksFake } from '@/test/platform/links';
import { slideImageFake } from '@/test/platform/slide-image';
import { storageFake } from '@/test/platform/storage';
import { uploadFake } from '@/test/platform/upload';
import { renderHookWithClient } from '@/test/render-hook';
import { resetRouterMock, routerCalls } from '@/test/router-mock';

import { postUpload } from '../data/post-upload';
import { slideKit } from '../data/slide-kit';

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
  options: {
    me?: Partial<Me>;
    presentation?: 'screen' | 'dialog';
    onClose?: () => void;
    onEnded?: () => void;
    inFront?: () => boolean;
  } = {},
) {
  writeMeToCache(queryClient.get(), fixtureMe({ ...ESTABLISHED, ...options.me }));
  const presentation = options.presentation ?? 'screen';
  return renderHookWithClient(() =>
    useCreateViewModel({
      presentation,
      ...(options.onClose === undefined ? {} : { onClose: options.onClose }),
      ...(options.onEnded === undefined ? {} : { onEnded: options.onEnded }),
      ...(options.inFront === undefined ? {} : { inFront: options.inFront() }),
    }),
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

  it('a video goes to the details and is on its way while its caption is written', async () => {
    const hook = mount();
    await choose(hook, picked([CLIP]));
    expect(hook.result.current.stage).toBe('details');
    expect(hook.result.current.onAddMore).toBeNull();
    expect(ops('prepareVideo')).toHaveLength(1);
    expect(stub.requests.map((request) => request.path)).toEqual(['/v1/uploads']);
    // Nothing of it is shown before "Post".
    expect(postUpload.getState()).toBeNull();
  });

  it('the photos are on their way once the details show, and again after a change of them', async () => {
    const hook = mount();
    await choose(hook, picked([photo(1), photo(2)]));
    expect(stub.requests).toEqual([]);
    act(() => {
      hook.result.current.onNext();
    });
    await advance(0);
    expect(stub.requests.map((request) => request.path)).toEqual(['/v1/uploads', '/v1/uploads']);
    act(() => {
      hook.result.current.onBack();
    });
    act(() => {
      hook.result.current.onNext();
    });
    await advance(0);
    expect(stub.requests).toHaveLength(4);
  });

  it('a cancelled pick changes nothing', async () => {
    const hook = mount();
    await choose(hook, { kind: 'cancelled' });
    expect(hook.result.current.stage).toBe('pick');
    expect(hook.result.current.failure).toBeNull();
  });

  it('a camera that cannot open says so and leaves the library', async () => {
    const hook = mount();
    uploadFake.scriptCapture({ kind: 'failed', code: 'upload.picker_failed' });
    act(() => {
      hook.result.current.onCapture('photo');
    });
    await advance(0);
    expect(ops('capture')).toHaveLength(1);
    expect(hook.result.current.stage).toBe('pick');
    expect(hook.result.current.failure).toBe('camera_failed');
    // A file of the library that could not be read keeps its own sentence.
    await choose(hook, { kind: 'failed', code: 'upload.picker_failed' });
    expect(hook.result.current.failure).toBe('prepare_failed');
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

  it('a caption that waits is not saved in the next session', async () => {
    const hook = mount();
    act(() => {
      hook.result.current.onCaptionChange('private words');
    });
    await session.endLocal('logout');
    await session.adopt({ token: 'fixture', expiresAt: '2027-12-25T00:00:00.000Z' });
    await advance(500);
    hook.unmount();
    expect(storageFake.calls.filter((call) => call.op === 'set')).toEqual([]);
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
    expect(stub.requests.filter((request) => request.path !== '/v1/uploads')).toEqual([]);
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
      'POST /v1/uploads',
    ]);
  });

  it('posting leaves for Home', async () => {
    const hook = mount();
    await toDetails(hook);
    act(() => {
      hook.result.current.onPost('  A fixture caption  ');
    });
    expect(routerCalls).toEqual([{ op: 'replace', path: '/explore' }]);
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
    expect(routerCalls).toEqual([{ op: 'push', path: '/explore' }]);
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

  it('the files sent while the caption is written are named for the post they end in', async () => {
    const ahead = vi.spyOn(postUpload, 'sendAhead');
    const start = vi.spyOn(postUpload, 'start').mockReturnValue(false);
    const hook = mount();
    await toDetails(hook);
    act(() => {
      hook.result.current.onPost('A fixture caption');
    });
    expect(ahead).toHaveBeenCalledTimes(1);
    const named = ahead.mock.calls[0]?.[1];
    expect(start.mock.calls[0]?.[0].postId).toBe(named);

    // Its post was sent once: the id stays, however long the retry takes.
    vi.setSystemTime(Date.now() + 13 * 60 * 60 * 1000);
    act(() => {
      hook.result.current.onPost('A fixture caption');
    });
    expect(start.mock.calls[1]?.[0].postId).toBe(named);
  });

  it('an id that waited for half a day is made again', async () => {
    const ahead = vi.spyOn(postUpload, 'sendAhead');
    const start = vi.spyOn(postUpload, 'start').mockReturnValue(false);
    const hook = mount();
    await toDetails(hook);
    vi.setSystemTime(Date.now() + 13 * 60 * 60 * 1000);
    act(() => {
      hook.result.current.onPost('A fixture caption');
    });
    const id = start.mock.calls[0]?.[0].postId;
    expect(id).toEqual(expect.any(String));
    expect(id).not.toBe(ahead.mock.calls[0]?.[1]);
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
    expect(routerCalls).toEqual([{ op: 'replace', path: '/explore' }]);
  });

  it('a discard while the slides are made stops the work, and nothing comes back', async () => {
    let finish: () => void = () => undefined;
    const prepare = upload.preparePhoto.bind(upload);
    const spy = vi.spyOn(upload, 'preparePhoto').mockImplementation(async (item, opts) => {
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
      return prepare(item, opts);
    });
    const onEnded = vi.fn();
    const hook = mount({ onEnded });
    await choose(hook, picked([photo(1)]));
    act(() => {
      hook.result.current.onNext();
    });
    act(() => {
      hook.result.current.onBack();
    });
    act(() => {
      hook.result.current.onDiscard();
    });
    expect(spy.mock.calls[0]?.[1].signal?.aborted).toBe(true);
    expect(onEnded).toHaveBeenCalledTimes(1);
    finish();
    await advance(0);
    expect(hook.result.current).toMatchObject({ stage: 'pick', media: [], failure: null });
    spy.mockRestore();
  });

  it("the caption of the post being sent is not the next one's draft", async () => {
    const first = mount();
    await toDetails(first);
    act(() => {
      first.result.current.onCaptionChange('The first');
    });
    act(() => {
      first.result.current.onPost('The first');
    });
    first.unmount();
    expect(storage.get('draft:post')?.text).toBe('The first');
    expect(mount().result.current.draftCaption).toBe('');
  });

  it('a screen that comes back to the front with nothing made reads the draft again', async () => {
    let inFront = true;
    const hook = mount({ inFront: () => inFront });
    expect(hook.result.current.draftCaption).toBe('');
    inFront = false;
    hook.rerender();
    // As "Try again" does on a post that could not be processed.
    storage.set('draft:post', { text: 'The failed one', savedAt: NOW.toISOString() });
    inFront = true;
    hook.rerender();
    expect(hook.result.current.draftCaption).toBe('The failed one');
    await choose(hook, picked([photo(1)]));
    expect(hook.result.current.draftCaption).toBe('The failed one');
  });

  it('a dialog that waited behind a page still has its slides and the caption as typed', async () => {
    let inFront = true;
    const hook = mount({ presentation: 'dialog', inFront: () => inFront });
    await toDetails(hook);
    act(() => {
      hook.result.current.onCaptionChange('Half a sen');
    });
    inFront = false;
    hook.rerender();
    inFront = true;
    hook.rerender();
    expect(hook.result.current.studio.stage).toBe('details');
    expect(hook.result.current.draftCaption).toBe('Half a sen');
    expect(ops('release')).toHaveLength(0);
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
            request.query.type === 'all'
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
            request.query.type === 'all'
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

  it('the dialog hears a drop on every stage, adds it in the editor and lets it go on the details', async () => {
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
    act(() => {
      uploadFake.emitDrop(picked([photo(2)]));
    });
    expect(dialog.result.current.media).toHaveLength(2);
    expect(ops('useFileDrop')).not.toContainEqual({ op: 'useFileDrop', enabled: false });
    act(() => {
      dialog.result.current.onNext();
    });
    await advance(0);
    expect(dialog.result.current.stage).toBe('details');
    // Nobody listening would leave the file to the browser, which opens it in the app's place.
    expect(ops('useFileDrop').at(-1)).toEqual({ op: 'useFileDrop', enabled: true });
    const freed = ops('release').length;
    act(() => {
      uploadFake.emitDrop(picked([photo(3)]));
    });
    expect(ops('release')).toHaveLength(freed + 1);
    expect(dialog.result.current).toMatchObject({ stage: 'details', failure: null });
    expect(dialog.result.current.media).toHaveLength(2);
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

describe('the post studio', () => {
  const studioOf = (hook: Hook) => hook.result.current.studio;

  /** A new text slide with words in its box. */
  function writeSlide(hook: Hook, text: string): void {
    act(() => {
      studioOf(hook).onStartText('cobalt', 'anton');
    });
    write(hook, text);
  }
  /** Words in the open box, then "Done". */
  function write(hook: Hook, text: string): void {
    const { typingBoxId } = studioOf(hook);
    if (typingBoxId === null) throw new Error('no box is open');
    act(() => {
      studioOf(hook).onBoxChange(typingBoxId, { text });
      studioOf(hook).onEndTyping();
    });
  }
  /** The layout of the slides, which the first editor of the file loads, has come. */
  async function layoutThere(): Promise<void> {
    await vi.waitFor(() => {
      expect(slideKit()).not.toBeNull();
    });
  }
  async function next(hook: Hook): Promise<void> {
    act(() => {
      hook.result.current.onNext();
    });
    await advance(0);
  }

  it('a post of words alone is drawn, encoded and sent with its design', async () => {
    const start = vi.spyOn(postUpload, 'start');
    const hook = mount();
    expect(studioOf(hook)).toMatchObject({ stage: 'start', kind: 'slides', slideId: null });
    writeSlide(hook, 'Vote on Tuesday');
    expect(studioOf(hook)).toMatchObject({
      stage: 'edit',
      slides: [{ kind: 'text', background: 'cobalt' }],
      colorOptions: ['white', 'sun'],
      plateOptions: ['none', 'fill', 'veil'],
    });
    await next(hook);
    expect(hook.result.current.stage).toBe('details');
    expect(slideImageFake.calls.filter((call) => call.op !== 'loadFonts')).toEqual([
      { op: 'render', boxes: 1, photo: false },
      { op: 'release' },
    ]);
    act(() => {
      hook.result.current.onPost('');
    });
    const media = start.mock.calls[0]?.[0].media;
    if (media?.kind !== 'photos') throw new Error('no photos were sent');
    expect(media.files).toMatchObject([{ kind: 'photo', contentType: 'image/jpeg' }]);
    expect(media.slides).toMatchObject([
      { v: 1, ratio: 'portrait', background: 'cobalt', boxes: [{ font: 'anton', scale: 1.4 }] },
    ]);
    start.mockRestore();
  });

  /** Six offices as the search of the tags finds them. */
  async function findOffices(hook: Hook) {
    const offices = Array.from({ length: 6 }, (_, index) =>
      fixtureOfficeSummary({
        id: `01890000-0000-7000-8000-${String(970 + index).padStart(12, '0')}`,
        title: `Fixture Office ${String(index + 1)}`,
      }),
    );
    const found = (request: { query: Record<string, string | undefined> }): SearchResult => ({
      searchId: null,
      intent: 'name',
      powers: [],
      items:
        request.query['type'] === 'all'
          ? offices.map((office) => ({ kind: 'office', office, via: 'name', powerId: null }))
          : [],
    });
    stub.use([
      { method: 'GET', path: '/v1/search', reply: (request) => json(200, found(request)) },
    ]);
    act(() => {
      hook.result.current.tagPicker.onQueryChange('fixture');
    });
    await advance(300);
    return offices;
  }
  const labels = (hook: Hook) => hook.result.current.tags.map((tag) => tag.label);

  it('a mention names someone the author follows before anything is searched for', async () => {
    const user = fixtureUser({ handle: 'test_bell' });
    const read: string[] = [];
    stub.use([
      {
        method: 'GET',
        path: `/v1/users/${fixtureMe(ESTABLISHED).handle ?? ''}/following`,
        reply: (request) => {
          read.push(request.path);
          return json(200, {
            items: [{ targetType: 'user', followedAt: '2026-05-01T12:00:00.000Z', user }],
            nextCursor: null,
          });
        },
      },
    ]);
    const hook = mount();
    writeSlide(hook, 'With a friend');
    await advance(0);
    expect(read).toEqual([]);
    expect(studioOf(hook).followed).toEqual([]);
    act(() => {
      studioOf(hook).onMention();
    });
    await advance(0);
    expect(read).toHaveLength(1);
    expect(studioOf(hook).followed).toEqual([{ kind: 'user', user }]);
    expect(hook.result.current.tagPicker.status).toBe('idle');
    act(() => {
      expect(studioOf(hook).onAddTagSticker(user.id)).toBe(true);
    });
    expect(studioOf(hook).slides[0]?.boxes.at(-1)).toMatchObject({
      sticker: 'mention',
      text: '@test_bell',
    });
    expect(labels(hook)).toEqual(['@test_bell']);
  });

  it('a sticker of an office tags the post while it is on a slide', async () => {
    const start = vi.spyOn(postUpload, 'start');
    const hook = mount();
    writeSlide(hook, 'Come and see');
    // It finds the free spot beside the words.
    await layoutThere();
    const [first, second, ...others] = await findOffices(hook);
    if (first === undefined || second === undefined) throw new Error('six offices');
    act(() => {
      expect(studioOf(hook).onAddTagSticker(first.id)).toBe(true);
    });
    expect(studioOf(hook).slides[0]?.boxes.at(-1)).toMatchObject({
      sticker: 'place',
      text: first.title,
    });
    // It lands beside the words, not on them.
    const [words, sticker] = studioOf(hook).slides[0]?.boxes ?? [];
    expect(Math.abs((sticker?.y ?? 0) - (words?.y ?? 0))).toBeGreaterThan(0.08);
    expect(labels(hook)).toEqual([first.title]);
    const { boxId } = studioOf(hook);
    act(() => {
      studioOf(hook).onRemoveBox(boxId ?? '');
    });
    expect(labels(hook)).toEqual([]);
    expect(studioOf(hook).undo?.kind).toBe('sticker');
    act(() => {
      studioOf(hook).undo?.onUndo();
    });
    expect(labels(hook)).toEqual([first.title]);
    // Five tags is the most, however they come; one that is there already is no sixth.
    for (const office of [second, ...others.slice(0, 3)]) {
      act(() => {
        hook.result.current.tagPicker.onToggle(office.id);
      });
    }
    expect(labels(hook)).toHaveLength(5);
    act(() => {
      expect(studioOf(hook).onAddTagSticker(others[3]?.id ?? '')).toBe(false);
      expect(studioOf(hook).onAddTagSticker(second.id)).toBe(true);
    });
    expect(labels(hook)).toHaveLength(5);
    await next(hook);
    act(() => {
      hook.result.current.onPost('');
    });
    const job = start.mock.calls[0]?.[0];
    expect(job?.tags.map((tag) => tag.targetId)).toContain(first.id);
    if (job?.media.kind !== 'photos') throw new Error('no slides were sent');
    // What the server is sent holds nothing the studio alone knows.
    expect(job.media.slides?.[0]?.boxes[1]).toEqual({
      sticker: 'place',
      text: first.title,
      x: 0.5,
      // Under the words, as near to the middle as they leave it.
      y: expect.closeTo(0.633, 2) as number,
      scale: 1,
      rotation: 0,
    });
    start.mockRestore();
  });

  it('a tag taken off on the details takes its sticker out of the picture', async () => {
    const hook = mount();
    writeSlide(hook, 'Come and see');
    const [first] = await findOffices(hook);
    act(() => {
      studioOf(hook).onAddTagSticker(first?.id ?? '');
    });
    await next(hook);
    const drawn = () => slideImageFake.calls.flatMap((c) => (c.op === 'render' ? [c.boxes] : []));
    expect(drawn()).toEqual([2]);
    act(() => {
      hook.result.current.tagPicker.onToggle(first?.id ?? '');
    });
    expect(labels(hook)).toEqual([]);
    expect(hook.result.current.preparing).toBe(true);
    await advance(0);
    expect(hook.result.current).toMatchObject({ stage: 'details', preparing: false });
    expect(drawn()).toEqual([2, 1]);
  });

  it('a slide that was only the sticker of a tag comes back into the editor without it', async () => {
    const hook = mount();
    act(() => {
      studioOf(hook).onStartText('cobalt', 'anton');
      studioOf(hook).onEndTyping();
    });
    const [first] = await findOffices(hook);
    act(() => {
      studioOf(hook).onAddTagSticker(first?.id ?? '');
    });
    await next(hook);
    expect(hook.result.current.stage).toBe('details');
    act(() => {
      hook.result.current.tagPicker.onToggle(first?.id ?? '');
    });
    await advance(0);
    expect(hook.result.current).toMatchObject({ stage: 'crop', preparing: false });
    expect(studioOf(hook)).toMatchObject({ notice: 'emptySlide', slides: [{ boxes: [] }] });
  });

  it('photos, words on a photo and text slides go in the order set', async () => {
    const start = vi.spyOn(postUpload, 'start');
    const hook = mount();
    await choose(hook, picked([photo(1), photo(2)]));
    expect(studioOf(hook).slideId).toBe(hook.result.current.media[0]?.id);
    act(() => {
      studioOf(hook).onAddBox('zilla-slab');
    });
    expect(studioOf(hook).colorOptions).toEqual(['white', 'sun']);
    write(hook, 'On the photo');
    writeSlide(hook, 'Last made, first shown');
    act(() => {
      studioOf(hook).onMoveSlide(studioOf(hook).slideId ?? '', 0);
    });
    await next(hook);
    act(() => {
      hook.result.current.onPost('Caption');
    });
    const media = start.mock.calls[0]?.[0].media;
    if (media?.kind !== 'photos') throw new Error('no photos were sent');
    expect(media.files).toHaveLength(3);
    expect(media.slides?.map((slide) => slide?.boxes[0]?.text ?? null)).toEqual([
      'Last made, first shown',
      'On the photo',
      null,
    ]);
    expect(slideImageFake.calls.filter((call) => call.op === 'render')).toEqual([
      { op: 'render', boxes: 1, photo: false },
      { op: 'render', boxes: 1, photo: true },
    ]);
    start.mockRestore();
  });

  it('"Next" stops at a text slide with no words', async () => {
    const hook = mount();
    act(() => {
      studioOf(hook).onStartText('sun', 'jakarta-bold');
    });
    const empty = studioOf(hook).slideId;
    writeSlide(hook, 'Written');
    await next(hook);
    expect(studioOf(hook)).toMatchObject({ stage: 'edit', slideId: empty, notice: 'emptySlide' });
    expect(slideImageFake.calls.some((call) => call.op === 'render')).toBe(false);
    act(() => {
      studioOf(hook).onDismissNotice();
    });
    expect(studioOf(hook).notice).toBeNull();
  });

  it('nothing changes the slides while they are being drawn', async () => {
    const hook = mount();
    writeSlide(hook, 'As it was');
    const id = studioOf(hook).boxId ?? '';
    act(() => {
      hook.result.current.onNext();
      studioOf(hook).onBoxChange(id, { text: 'Too late' });
      studioOf(hook).onAddTextSlide();
    });
    await advance(0);
    expect(hook.result.current.stage).toBe('details');
    expect(studioOf(hook).slides).toMatchObject([{ boxes: [{ text: 'As it was' }] }]);
  });

  it('the shape, the crop and the slides stay as they are while the pictures are made', async () => {
    const hook = mount();
    await choose(hook, picked([photo(1), photo(2)]));
    const { media, ratio } = hook.result.current;
    expect(ratio).toBe('portrait');
    act(() => {
      hook.result.current.onNext();
      hook.result.current.onRatioChange('square');
      hook.result.current.onCropChange(media[0]?.id ?? '', { x: 1, y: 1, width: 80, height: 100 });
      hook.result.current.onRemoveMedia(media[1]?.id ?? '');
    });
    await advance(0);
    expect(hook.result.current.stage).toBe('details');
    expect(hook.result.current.ratio).toBe('portrait');
    expect(hook.result.current.media).toEqual(media);
    // Back in the editor the shape is the person's again.
    act(() => {
      hook.result.current.onBack();
      hook.result.current.onRatioChange('square');
    });
    expect(hook.result.current.ratio).toBe('square');
  });

  it('a refused post opens again in the dialog as it was, words and slide in view included', async () => {
    const first = mount({ presentation: 'dialog' });
    writeSlide(first, 'Words to keep');
    await choose(first, picked([photo(1)]));
    stub.use([
      { method: 'POST', path: '/v1/uploads', reply: apiError(429, 'daily_limit_reached') },
    ]);
    act(() => {
      studioOf(first).onSelectSlide(studioOf(first).slides[0]?.id ?? '');
      first.result.current.onNext();
    });
    await advance(0);
    // What was refused on the way is not told before "Post".
    expect(first.result.current.failure).toBeNull();
    const made = first.result.current;
    act(() => {
      first.result.current.onPost('  As typed ');
    });
    first.unmount();
    await advance(0);
    const refused = postUpload.getState();
    if (refused?.status !== 'failed') throw new Error('expected a refused post');
    refused.onEdit?.();

    const again = mount({ presentation: 'dialog' });
    const vm = again.result.current;
    expect(vm.stage).toBe('details');
    expect([vm.media, vm.ratio]).toEqual([made.media, made.ratio]);
    expect(vm.studio.slideId).toBe(made.studio.slideId);
    expect(vm.draftCaption).toBe('  As typed ');
    expect(vm.uploadBusy).toBe(false);
    // The draft outlives a reload, as that of any post being made.
    expect(storage.get('draft:post')?.text).toBe('  As typed ');
    // A slide added now takes an id of its own.
    act(() => {
      again.result.current.onBack();
      studioOf(again).onAddTextSlide();
    });
    const ids = studioOf(again).slides.map((slide) => slide.id);
    expect(ids).toHaveLength(made.media.length + 1);
    expect(new Set(ids).size).toBe(ids.length);
    // The files are Create's again: leaving frees them.
    const released = vi.spyOn(upload, 'release');
    again.unmount();
    const freed = released.mock.calls.flatMap(([items]) => items.map((item) => item.previewUri));
    released.mockRestore();
    expect(freed).toContain(photo(1).previewUri);
  });

  it('a slide that cannot be drawn stays in the editor and frees what was made', async () => {
    const hook = mount();
    await choose(hook, picked([photo(1)]));
    writeSlide(hook, 'Words');
    slideImageFake.scriptRender({ kind: 'failed' });
    await next(hook);
    expect(hook.result.current).toMatchObject({ stage: 'crop', failure: 'prepare_failed' });
    expect(ops('release')).toHaveLength(1);
  });

  it('leaving while the slides are made stops the work and frees what was made', async () => {
    const signals: (AbortSignal | undefined)[] = [];
    let finish: () => void = () => undefined;
    const prepare = upload.preparePhoto.bind(upload);
    const spy = vi.spyOn(upload, 'preparePhoto').mockImplementation(async (item, opts) => {
      signals.push(opts.signal);
      const outcome = await prepare(item, opts);
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
      return outcome;
    });
    const hook = mount();
    await choose(hook, picked([photo(1), photo(2), photo(3)]));
    await next(hook);
    expect(signals.map((signal) => signal?.aborted)).toEqual([false]);
    const freed = ops('release').length;

    hook.unmount();
    expect(signals[0]?.aborted).toBe(true);
    finish();
    await advance(0);
    // The first photo's file is freed, beside the picked ones, and the other two are never begun.
    expect(spy).toHaveBeenCalledTimes(1);
    expect(ops('release').length).toBe(freed + 2);
  });

  it("a new account's slide may not hold a link", async () => {
    const hook = mount({ me: { newAccountUntil: '2027-03-08T12:00:00.000Z' } });
    writeSlide(hook, 'Read https://example.test/plan');
    await next(hook);
    act(() => {
      hook.result.current.onPost('');
    });
    expect(hook.result.current.failure).toBe('links_not_allowed');
  });

  it('a tall box is made to fit, again when the post turns square', async () => {
    const hook = mount();
    writeSlide(hook, 'one\ntwo\nthree\nfour');
    await layoutThere();
    const id = studioOf(hook).boxId ?? '';
    const scaleOf = () => studioOf(hook).slides[0]?.boxes[0]?.scale ?? 0;
    act(() => {
      studioOf(hook).onBoxChange(id, { scale: 4 });
    });
    const portrait = scaleOf();
    expect(portrait).toBeLessThan(4);
    act(() => {
      hook.result.current.onRatioChange('square');
    });
    expect(scaleOf()).toBeLessThan(portrait);
  });

  it('a pick past ten slides says so, and adding photos keeps the words', async () => {
    const hook = mount();
    writeSlide(hook, 'First');
    uploadFake.scriptPickPostMedia(picked(Array.from({ length: 10 }, (_, n) => photo(n + 1))));
    act(() => {
      studioOf(hook).onAddPhotos();
    });
    await advance(0);
    expect(studioOf(hook)).toMatchObject({ notice: 'slideLimit', canAddSlide: false });
    expect(studioOf(hook).slides).toHaveLength(10);
    expect(studioOf(hook).slideId).toBe(hook.result.current.media[1]?.id);
  });
});
