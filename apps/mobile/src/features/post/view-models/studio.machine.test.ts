import { LIMITS } from '@citizenrun/shared';
import type { SlideBackgroundId } from '@citizenrun/shared/slide';
import { SlideDesignSchema } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';

import type { CreateMediaItem } from './create.types';
import { newStudioBox, slideForPost, tidyBox } from './slide-draft';
import { followMedia, initialStudioUi, slideInView, studioReducer } from './studio.machine';
import type { StudioDoc, StudioEvent } from './studio.machine';

function item(id: string, background: SlideBackgroundId | null): CreateMediaItem {
  return {
    id,
    kind: 'photo',
    previewUri: background === null ? `blob:${id}` : '',
    width: 1080,
    height: 1350,
    durationMs: null,
    crop: null,
    slide: background === null ? null : { background, boxes: [] },
  };
}

const START: StudioDoc = {
  media: [item('text', 'cobalt'), item('photo', null)],
  ui: { ...initialStudioUi, slideId: 'text' },
};

function run(doc: StudioDoc, ...events: StudioEvent[]): StudioDoc {
  return events.reduce((state, event) => studioReducer(state, event, (box) => box), doc);
}
const boxesOf = (doc: StudioDoc) => slideInView(doc)?.slide?.boxes ?? [];
const add = (id: string): StudioEvent => ({ type: 'addBox', id });
const change = (id: string, patch: object): StudioEvent => ({ type: 'changeBox', id, patch });
const done: StudioEvent = { type: 'endTyping' };

describe('the studio machine', () => {
  it('a new box opens for typing, below one that stands in the middle', () => {
    const doc = run(START, add('a'), change('a', { text: 'One' }), add('b'));
    expect(doc.ui).toMatchObject({ boxId: 'b', typingBoxId: 'b' });
    expect(boxesOf(doc).map((box) => [box.id, box.y])).toEqual([
      ['a', 0.5],
      ['b', 0.62],
    ]);
  });

  it('a new box takes a look that reads where it stands', () => {
    const onPhoto = run(START, { type: 'viewSlide', id: 'photo' }, add('a'));
    expect(boxesOf(onPhoto)).toMatchObject([{ tone: 'white', plate: 'veil' }]);
    const onLight = run(START, { type: 'background', background: 'sky' }, add('a'));
    expect(boxesOf(onLight)).toMatchObject([{ tone: 'ink', plate: 'none' }]);
  });

  it('a new background or plate repairs the color', () => {
    const sun = run(START, add('a'), change('a', { text: 'One', tone: 'sun' }));
    const dawn = run(sun, { type: 'background', background: 'dawn' });
    expect(boxesOf(dawn)).toMatchObject([{ tone: 'ink' }]);
    const plate = run(dawn, change('a', { plate: 'veil' }));
    expect(boxesOf(plate)).toMatchObject([{ tone: 'white', plate: 'veil' }]);
    const photo = run(START, { type: 'viewSlide', id: 'photo' });
    expect(run(photo, { type: 'background', background: 'sun' })).toEqual(photo);
  });

  it('leaving an empty box drops it, and trailing space goes', () => {
    expect(boxesOf(run(START, add('a'), done))).toEqual([]);
    const doc = run(START, add('a'), change('a', { text: 'One \n' }), {
      type: 'selectBox',
      id: null,
    });
    expect(boxesOf(doc)).toMatchObject([{ text: 'One' }]);
    expect(doc.ui).toMatchObject({ boxId: null, typingBoxId: null });
    const left = run(START, add('a'), { type: 'viewSlide', id: 'photo' });
    expect(left.media[0]?.slide?.boxes).toEqual([]);
    expect(left.ui.slideId).toBe('photo');
  });

  it('refuses words past a limit whole, and says which', () => {
    const full = 'a'.repeat(LIMITS.slideBoxChars);
    const doc = run(START, add('a'), change('a', { text: full }));
    expect(doc.ui.notice).toBeNull();
    const past = run(doc, change('a', { text: `${full}a` }));
    expect(past.ui.notice).toBe('textFull');
    expect(boxesOf(past)[0]?.text).toBe(full);
    const lines = change('a', { text: `a${'\nb'.repeat(LIMITS.slideBoxLineBreaks + 1)}` });
    expect(run(doc, lines).ui.notice).toBe('linesFull');
    // 800 characters on the slide.
    const both = run(doc, add('b'), change('b', { text: full }), add('c'));
    expect(run(both, change('c', { text: 'a' })).ui.notice).toBe('textFull');
  });

  it('holds eight boxes', () => {
    let doc = START;
    for (let n = 0; n < 10; n += 1) {
      doc = run(doc, add(String(n)), change(String(n), { text: 'a' }), done);
    }
    expect(boxesOf(doc)).toHaveLength(LIMITS.slideBoxes);
  });

  it('a removed box comes back once, in its place and on its slide', () => {
    const two = run(
      START,
      add('a'),
      change('a', { text: 'A' }),
      add('b'),
      change('b', { text: 'B' }),
    );
    const removed = run(two, { type: 'removeBox', id: 'a' }, { type: 'viewSlide', id: 'photo' });
    const back = run(removed, { type: 'undo' });
    expect(boxesOf(back).map((box) => box.id)).toEqual(['a', 'b']);
    expect(back.ui).toMatchObject({ slideId: 'text', boxId: 'a', undo: null });
    expect(run(back, { type: 'undo' }).media).toBe(back.media);
  });

  it('moves a slide to a place, and changes nothing for no move', () => {
    const moved = run(START, { type: 'moveSlide', id: 'text', to: 9 });
    expect(moved.media.map((other) => other.id)).toEqual(['photo', 'text']);
    expect(run(START, { type: 'moveSlide', id: 'text', to: 0 })).toBe(START);
  });

  it('follows picks and removals', () => {
    const { media } = START;
    const more = [...media, item('new', null), item('newer', null)];
    expect(followMedia(START.ui, media, more).slideId).toBe('new');
    const ui = { ...START.ui, slideId: 'photo', boxId: 'x', typingBoxId: 'x' };
    expect(
      followMedia(
        ui,
        more,
        [more[0], more[2], more[3]].flatMap((x) => x ?? []),
      ),
    ).toMatchObject({ slideId: 'new', boxId: null, typingBoxId: null });
    expect(followMedia(ui, media, [])).toEqual(initialStudioUi);
  });

  it('what it makes is what the API accepts', () => {
    const doc = run(
      START,
      add('a'),
      change('a', {
        text: '  Vote\r\non Tuesday ',
        x: 7,
        y: -1,
        scale: 9,
        wrap: 1,
        rotation: 190.04,
      }),
      add('b'),
    );
    const slide = doc.media[0]?.slide;
    const design = slide == null ? null : slideForPost(slide, 'square');
    expect(design?.boxes).toMatchObject([
      { text: 'Vote\non Tuesday', x: 0.96, y: 0.04, scale: 4, wrap: 200, rotation: -170 },
    ]);
    expect(SlideDesignSchema.parse(design)).toEqual(design);
    expect(tidyBox(newStudioBox('z', null, { rotation: 720 })).rotation).toBe(0);
  });
});
