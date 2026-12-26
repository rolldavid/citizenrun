import { describe, expect, it } from 'vitest';

import { createReducer, initialCreateState, losesNothing } from './create.machine';
import type { CreateState } from './create.machine';
import type { CreateMediaItem } from './create.types';
import { newStudioBox } from './slide-draft';

function photo(n: number): CreateMediaItem {
  return {
    id: `media-${String(n)}`,
    kind: 'photo',
    previewUri: `/dev-fixtures/photo-4x5.jpg#${String(n)}`,
    width: 1080,
    height: 1350,
    durationMs: null,
    crop: null,
  };
}

function clip(durationMs: number | null): CreateMediaItem {
  return {
    id: 'media-v',
    kind: 'video',
    previewUri: '/dev-fixtures/clip-9x16.webm',
    width: 720,
    height: 1280,
    durationMs,
    crop: null,
  };
}

function photos(count: number): CreateMediaItem[] {
  return Array.from({ length: count }, (_, index) => photo(index + 1));
}

function cropping(count: number): CreateState {
  return createReducer(initialCreateState, {
    type: 'picked',
    items: photos(count),
    truncated: false,
    webVideoBlocked: false,
  });
}

const RECT = { x: 10, y: 20, width: 800, height: 1000 };

describe('the create machine', () => {
  it('starts on the pick stage at 4:5 with nothing chosen', () => {
    expect(initialCreateState).toEqual({
      stage: 'pick',
      media: [],
      ratio: 'portrait',
      failure: null,
      confirmDiscard: false,
    });
  });

  it('photos go to the crop stage in the order chosen', () => {
    const state = cropping(3);
    expect(state.stage).toBe('crop');
    expect(state.media.map((item) => item.id)).toEqual(['media-1', 'media-2', 'media-3']);
    expect(state.media.every((item) => item.crop === null)).toBe(true);
    expect(state.failure).toBeNull();
  });

  it('eleven photos keep the first ten and say so', () => {
    const state = createReducer(initialCreateState, {
      type: 'picked',
      items: photos(11),
      truncated: false,
      webVideoBlocked: false,
    });
    expect(state.media).toHaveLength(10);
    expect(state.media.at(-1)?.id).toBe('media-10');
    expect(state.failure).toBe('too_many_photos');

    const truncated = createReducer(initialCreateState, {
      type: 'picked',
      items: photos(10),
      truncated: true,
      webVideoBlocked: false,
    });
    expect(truncated.media).toHaveLength(10);
    expect(truncated.failure).toBe('too_many_photos');
  });

  it('a video goes straight to the details', () => {
    const state = createReducer(initialCreateState, {
      type: 'picked',
      items: [clip(4000)],
      truncated: false,
      webVideoBlocked: false,
    });
    expect(state.stage).toBe('details');
    expect(state.media.map((item) => item.id)).toEqual(['media-v']);
    expect(state.failure).toBeNull();
  });

  it('a video of unknown length is taken', () => {
    const state = createReducer(initialCreateState, {
      type: 'picked',
      items: [clip(null)],
      truncated: false,
      webVideoBlocked: false,
    });
    expect(state.stage).toBe('details');
  });

  it('a long video is refused at the pick', () => {
    const state = createReducer(initialCreateState, {
      type: 'picked',
      items: [clip(60_001)],
      truncated: false,
      webVideoBlocked: false,
    });
    expect(state.stage).toBe('pick');
    expect(state.media).toEqual([]);
    expect(state.failure).toBe('video_too_long');
    // Exactly the limit is allowed.
    expect(
      createReducer(initialCreateState, {
        type: 'picked',
        items: [clip(60_000)],
        truncated: false,
        webVideoBlocked: false,
      }).stage,
    ).toBe('details');
  });

  it('a video is refused while web video is paused and the device cannot compress', () => {
    const state = createReducer(initialCreateState, {
      type: 'picked',
      items: [clip(4000)],
      truncated: false,
      webVideoBlocked: true,
    });
    expect(state.stage).toBe('pick');
    expect(state.failure).toBe('web_video_paused');
  });

  it('adding photos appends them up to ten', () => {
    const state = createReducer(cropping(8), { type: 'added', items: [photo(20), photo(21)] });
    expect(state.media).toHaveLength(10);
    expect(state.failure).toBeNull();
    const over = createReducer(cropping(8), {
      type: 'added',
      items: [photo(20), photo(21), photo(22)],
    });
    expect(over.media.map((item) => item.id).slice(-2)).toEqual(['media-20', 'media-21']);
    expect(over.failure).toBe('too_many_photos');
  });

  it('adding a video to photos is refused', () => {
    const before = cropping(2);
    const state = createReducer(before, { type: 'added', items: [clip(4000)] });
    expect(state.media).toBe(before.media);
    expect(state.failure).toBe('photos_or_video');
  });

  it('a mixed pick stays on the pick stage', () => {
    const state = createReducer(initialCreateState, { type: 'invalid', reason: 'mixed' });
    expect(state.stage).toBe('pick');
    expect(state.failure).toBe('photos_or_video');
    expect(
      createReducer(initialCreateState, { type: 'invalid', reason: 'several_videos' }).failure,
    ).toBe('photos_or_video');
  });

  it('a refused permission names the library or the camera', () => {
    expect(
      createReducer(initialCreateState, { type: 'denied', source: 'library', state: 'blocked' })
        .failure,
    ).toBe('photos_blocked');
    expect(
      createReducer(initialCreateState, { type: 'denied', source: 'camera', state: 'denied' })
        .failure,
    ).toBe('camera_denied');
    expect(
      createReducer(initialCreateState, { type: 'denied', source: 'camera', state: 'blocked' })
        .failure,
    ).toBe('camera_blocked');
  });

  it('changing the ratio resets every crop', () => {
    let state = cropping(2);
    state = createReducer(state, { type: 'crop', id: 'media-1', rect: RECT });
    state = createReducer(state, { type: 'crop', id: 'media-2', rect: RECT });
    state = createReducer(state, { type: 'ratio', ratio: 'square' });
    expect(state.ratio).toBe('square');
    expect(state.media.map((item) => item.crop)).toEqual([null, null]);
  });

  it('a crop belongs to its own photo', () => {
    const state = createReducer(cropping(2), { type: 'crop', id: 'media-2', rect: RECT });
    expect(state.media[0]?.crop).toBeNull();
    expect(state.media[1]?.crop).toEqual(RECT);
  });

  it('removing the last photo returns to the pick stage', () => {
    let state = cropping(2);
    state = createReducer(state, { type: 'removed', id: 'media-1' });
    expect(state.stage).toBe('crop');
    expect(state.media.map((item) => item.id)).toEqual(['media-2']);
    state = createReducer(state, { type: 'removed', id: 'media-2' });
    expect(state.stage).toBe('pick');
    expect(state.media).toEqual([]);
  });

  it('prepared photos go to the details', () => {
    const state = createReducer(
      { ...cropping(2), failure: 'prepare_failed' },
      { type: 'prepared' },
    );
    expect(state.stage).toBe('details');
    expect(state.failure).toBeNull();
  });

  it('a refused photo stays on the crop', () => {
    for (const reason of ['photo_too_large', 'unsupported_format', 'prepare_failed'] as const) {
      const state = createReducer(cropping(2), { type: 'prepareRefused', reason });
      expect(state.stage).toBe('crop');
      expect(state.failure).toBe(reason);
    }
  });

  it('going back from the details of photos returns to the crop', () => {
    const details = createReducer(cropping(2), { type: 'prepared' });
    const state = createReducer(details, { type: 'back' });
    expect(state.stage).toBe('crop');
    expect(state.confirmDiscard).toBe(false);
  });

  it('going back from the crop asks first', () => {
    const state = createReducer(cropping(2), { type: 'back' });
    expect(state.stage).toBe('crop');
    expect(state.confirmDiscard).toBe(true);
  });

  it('going back from a video asks first', () => {
    const video = createReducer(initialCreateState, {
      type: 'picked',
      items: [clip(4000)],
      truncated: false,
      webVideoBlocked: false,
    });
    const state = createReducer(video, { type: 'back' });
    expect(state.stage).toBe('details');
    expect(state.confirmDiscard).toBe(true);
  });

  it('going back from the pick stage changes nothing', () => {
    expect(createReducer(initialCreateState, { type: 'back' })).toBe(initialCreateState);
  });

  it('keeping on editing closes the question', () => {
    const asking = createReducer(cropping(1), { type: 'back' });
    expect(createReducer(asking, { type: 'keepEditing' }).confirmDiscard).toBe(false);
  });

  it('a refusal is set and cleared', () => {
    const failed = createReducer(cropping(1), { type: 'failure', failure: 'links_not_allowed' });
    expect(failed.failure).toBe('links_not_allowed');
    expect(failed.stage).toBe('crop');
    expect(createReducer(failed, { type: 'clearFailure' }).failure).toBeNull();
  });
});

describe('what leaving would lose', () => {
  const words = (text: string, over: Partial<CreateMediaItem> = {}): CreateMediaItem => ({
    ...photo(9),
    previewUri: '',
    slide: { background: 'dawn', boxes: [newStudioBox('box', 'dawn', { text })] },
    ...over,
  });

  it('is nothing with nothing made, or with slides that hold no word', () => {
    expect(losesNothing([])).toBe(true);
    expect(losesNothing([words('')])).toBe(true);
    expect(losesNothing([words(' \n'), words('')])).toBe(true);
    // How an empty slide looks is no work.
    const ink = { background: 'ink', boxes: [] } as const;
    expect(losesNothing([words('', { slide: ink })])).toBe(true);
  });

  it('is the words, a photo or a video', () => {
    expect(losesNothing([words('Vote')])).toBe(false);
    expect(losesNothing([words(''), words('Vote')])).toBe(false);
    expect(losesNothing([photo(1)])).toBe(false);
    expect(losesNothing([words(''), photo(1)])).toBe(false);
    expect(losesNothing([clip(1000)])).toBe(false);
  });
});

describe('slides in the create machine', () => {
  function text(n: number): CreateMediaItem {
    return {
      ...photo(n),
      id: `text-${String(n)}`,
      previewUri: '',
      slide: { background: 'cobalt', boxes: [] },
    };
  }
  const idsOf = (state: CreateState) => state.media.map((item) => item.id);

  it('a text slide opens the editor and joins photos at the end', () => {
    const alone = createReducer(initialCreateState, { type: 'textAdded', item: text(1) });
    expect(alone.stage).toBe('crop');
    const mixed = createReducer(cropping(2), { type: 'textAdded', item: text(1) });
    expect(idsOf(mixed)).toEqual(['media-1', 'media-2', 'text-1']);
    const more = createReducer(alone, { type: 'added', items: photos(1) });
    expect(idsOf(more)).toEqual(['text-1', 'media-1']);
  });

  it('refuses text beside a video and past ten items', () => {
    const video = createReducer(initialCreateState, {
      type: 'picked',
      items: [clip(4000)],
      truncated: false,
      webVideoBlocked: false,
    });
    const refused = createReducer(video, { type: 'textAdded', item: text(1) });
    expect(refused).toMatchObject({ failure: 'photos_or_video', media: video.media });
    const full = createReducer(cropping(10), { type: 'textAdded', item: text(1) });
    expect(full.failure).toBe('too_many_photos');
    expect(full.media).toHaveLength(10);
  });

  it('takes what the studio edited in the editor alone', () => {
    const media = [text(1)];
    expect(createReducer(cropping(1), { type: 'edited', media }).media).toBe(media);
    const details = createReducer(cropping(1), { type: 'prepared' });
    expect(createReducer(details, { type: 'edited', media })).toBe(details);
  });

  it('a text slide takes the ratio of the post', () => {
    const state = createReducer(initialCreateState, { type: 'textAdded', item: text(1) });
    const square = createReducer(state, { type: 'ratio', ratio: 'square' });
    expect(square.media[0]).toMatchObject({ width: 1080, height: 1080 });
  });
});
