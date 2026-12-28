import { describe, expect, it } from 'vitest';
import { LIMITS } from '../policy/limits.ts';
import { CreatePostBodySchema } from './create-post.ts';
import { SlideDesignSchema } from './slide.ts';
import type { SlideBox, SlideDesign, SlideSticker } from './slide.ts';

const BOX: SlideBox = {
  text: 'Vote on Tuesday',
  font: 'anton',
  tone: 'white',
  plate: 'none',
  align: 'center',
  x: 0.5,
  y: 0.5,
  scale: 1,
  wrap: 948,
  rotation: 0,
};
const DESIGN: SlideDesign = { v: 1, ratio: 'portrait', background: 'cobalt', boxes: [BOX] };

const STICKER: SlideSticker = {
  sticker: 'vote',
  text: 'Vote',
  x: 0.5,
  y: 0.5,
  scale: 1,
  rotation: 0,
};

function accepts(change: object): boolean {
  return SlideDesignSchema.safeParse({ ...DESIGN, ...change }).success;
}
function acceptsBox(change: object): boolean {
  return accepts({ boxes: [{ ...BOX, ...change }] });
}

describe('SlideDesign', () => {
  it('takes a slide on a background and words on a photo', () => {
    expect(SlideDesignSchema.parse(DESIGN)).toEqual(DESIGN);
    expect(accepts({ background: null, boxes: [{ ...BOX, plate: 'veil' }] })).toBe(true);
  });

  it('refuses a color that cannot be read where it stands', () => {
    expect(acceptsBox({ tone: 'sun' })).toBe(true);
    expect(acceptsBox({ tone: 'violet' })).toBe(false);
    expect(acceptsBox({ tone: 'violet', plate: 'fill' })).toBe(true);
    expect(acceptsBox({ tone: 'violet', plate: 'veil' })).toBe(false);
    expect(accepts({ background: 'dawn' })).toBe(false);
    // Words alone never stand on a photo.
    expect(accepts({ background: null })).toBe(false);
    const { error } = SlideDesignSchema.safeParse({ ...DESIGN, background: 'dawn' });
    expect(error?.issues.map((issue) => issue.path)).toEqual([['boxes', 0, 'tone']]);
  });

  it('refuses unknown keys, ids and versions', () => {
    expect(accepts({ v: 2 })).toBe(false);
    expect(accepts({ ratio: 'wide' })).toBe(false);
    expect(accepts({ background: '#FF0000' })).toBe(false);
    expect(accepts({ href: 'https://example.test' })).toBe(false);
    expect(acceptsBox({ font: 'jakarta' })).toBe(false);
    expect(acceptsBox({ tone: 'red' })).toBe(false);
    expect(acceptsBox({ onClick: 'x' })).toBe(false);
  });

  it('refuses positions, sizes and turns out of range', () => {
    for (const change of [
      { x: -0.01 },
      { y: 1.01 },
      { scale: 0.39 },
      { scale: 4.01 },
      { rotation: 181 },
      { wrap: 19 },
      { wrap: 3793 },
      { wrap: '948' },
      { x: Number.NaN },
      { scale: Number.POSITIVE_INFINITY },
    ]) {
      expect(acceptsBox(change), JSON.stringify(change)).toBe(false);
    }
  });

  it('an omitted wrap is the whole width', () => {
    const box: unknown = JSON.parse(JSON.stringify({ ...BOX, wrap: undefined }));
    expect(SlideDesignSchema.parse({ ...DESIGN, boxes: [box] })).toEqual(DESIGN);
  });

  it('normalizes the words and refuses a box without any', () => {
    const parsed = SlideDesignSchema.parse({
      ...DESIGN,
      boxes: [{ ...BOX, text: ' a\r\nb\u0000 ' }],
    });
    expect(parsed.boxes[0]?.text).toBe('a\nb');
    expect(acceptsBox({ text: ' \n\u202E ' })).toBe(false);
  });

  it('counts characters, not code units, and line breaks', () => {
    expect(acceptsBox({ text: '\u{1F5F3}'.repeat(LIMITS.slideBoxChars) })).toBe(true);
    expect(acceptsBox({ text: 'a'.repeat(LIMITS.slideBoxChars + 1) })).toBe(false);
    expect(acceptsBox({ text: `a${'\nb'.repeat(LIMITS.slideBoxLineBreaks)}` })).toBe(true);
    expect(acceptsBox({ text: `a${'\nb'.repeat(LIMITS.slideBoxLineBreaks + 1)}` })).toBe(false);
  });

  it('holds one to eight boxes and at most 800 characters', () => {
    expect(accepts({ boxes: [] })).toBe(false);
    expect(accepts({ boxes: Array.from({ length: LIMITS.slideBoxes }, () => BOX) })).toBe(true);
    expect(accepts({ boxes: Array.from({ length: LIMITS.slideBoxes + 1 }, () => BOX) })).toBe(
      false,
    );
    const half = { ...BOX, text: 'a'.repeat(LIMITS.slideChars / 2) };
    expect(accepts({ boxes: [half, half] })).toBe(true);
    expect(accepts({ boxes: [half, half, { ...BOX, text: 'a' }] })).toBe(false);
  });
});

describe('a sticker of a slide', () => {
  const acceptsSticker = (change: object): boolean =>
    accepts({ boxes: [{ ...STICKER, ...change }] });

  it('stands alone or among words, in one order', () => {
    const boxes = [STICKER, BOX, { ...STICKER, sticker: 'star', text: 'Star' }];
    expect(SlideDesignSchema.parse({ ...DESIGN, boxes })).toEqual({ ...DESIGN, boxes });
    expect(accepts({ background: null, boxes: [STICKER] })).toBe(true);
  });

  it('is one thing or the other', () => {
    expect(accepts({ boxes: [{ ...BOX, sticker: 'vote' }] })).toBe(false);
    expect(acceptsSticker({ font: 'anton' })).toBe(false);
    expect(acceptsSticker({ sticker: 'party' })).toBe(false);
    expect(acceptsSticker({ sticker: undefined })).toBe(false);
    expect(acceptsSticker({ href: 'https://example.test' })).toBe(false);
  });

  it('refuses positions, sizes and turns out of range', () => {
    for (const change of [
      { x: 1.01 },
      { y: -1 },
      { scale: 0.39 },
      { scale: 5 },
      { rotation: 181 },
    ]) {
      expect(acceptsSticker(change), JSON.stringify(change)).toBe(false);
    }
  });

  it('says one short line, normalized', () => {
    const [parsed] = SlideDesignSchema.parse({
      ...DESIGN,
      boxes: [{ ...STICKER, text: ' My\u0000 \u202Etown ' }],
    }).boxes;
    expect(parsed?.text).toBe('My  town');
    expect(acceptsSticker({ text: 'a'.repeat(LIMITS.slideStickerChars) })).toBe(true);
    expect(acceptsSticker({ text: 'a'.repeat(LIMITS.slideStickerChars + 1) })).toBe(false);
    expect(acceptsSticker({ text: 'one\ntwo' })).toBe(false);
    expect(acceptsSticker({ text: ' ' })).toBe(false);
  });

  it('an emoji sticker is one emoji and no words', () => {
    const family = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}';
    const one = ['\u{1F389}', '\u2764\uFE0F', '\u{1F44D}\u{1F3FD}', '\u{1F1FA}\u{1F1F8}', family];
    for (const text of one) expect(acceptsSticker({ sticker: 'emoji', text }), text).toBe(true);
    for (const text of [
      'a',
      '7',
      '#',
      'vote',
      '\u{1F389}\u{1F389}',
      '\u{1F389} no',
      '\u{1F389}a',
    ]) {
      expect(acceptsSticker({ sticker: 'emoji', text }), text).toBe(false);
    }
  });

  it('there are ten at most, beside eight texts, and their words count', () => {
    const many = (count: number, item: object) => Array.from({ length: count }, () => item);
    const stickers = many(LIMITS.slideStickers, STICKER);
    expect(accepts({ boxes: [...many(LIMITS.slideBoxes, BOX), ...stickers] })).toBe(true);
    expect(accepts({ boxes: [...stickers, STICKER] })).toBe(false);
    expect(accepts({ boxes: [...many(LIMITS.slideBoxes + 1, BOX), STICKER] })).toBe(false);
    const half = { ...BOX, text: 'a'.repeat(LIMITS.slideChars / 2) };
    expect(accepts({ boxes: [half, half, STICKER] })).toBe(false);
  });
});

describe('designs posted before there were stickers', () => {
  // As stored: none of them may change by a byte, or a stored post would no longer be its picture.
  it.each([
    '{"v":1,"ratio":"portrait","background":"cobalt","boxes":[{"text":"Vote on Tuesday","font":"anton","tone":"white","plate":"none","align":"center","x":0.5,"y":0.5,"scale":1.4,"wrap":948,"rotation":0}]}',
    '{"v":1,"ratio":"square","background":null,"boxes":[{"text":"On a photo","font":"caveat-brush","tone":"sun","plate":"veil","align":"left","x":0.04,"y":0.96,"scale":0.6,"wrap":200,"rotation":-179.9}]}',
    '{"v":1,"ratio":"portrait","background":"sun","boxes":[{"text":"First\\nline","font":"space-mono","tone":"plum","plate":"none","align":"right","x":0.25,"y":0.3,"scale":4,"wrap":612.5,"rotation":45},{"text":"On a plate","font":"zilla-slab","tone":"green","plate":"fill","align":"center","x":0.5,"y":0.7,"scale":0.4,"wrap":948,"rotation":180}]}',
  ])('stay as they are', (stored) => {
    expect(JSON.stringify(SlideDesignSchema.parse(JSON.parse(stored)))).toBe(stored);
  });
});

describe('CreatePostBody with slides', () => {
  const body = (slide: unknown) => ({
    id: '0192f0c1-0000-7000-8000-000000000001',
    caption: null,
    media: [{ uploadKey: 'incoming/a' }, { uploadKey: 'incoming/b', slide }],
  });

  it('takes photos with and without a design', () => {
    const parsed = CreatePostBodySchema.parse(body(DESIGN));
    expect(parsed.media.map((item) => item.slide ?? null)).toEqual([null, DESIGN]);
    expect(CreatePostBodySchema.safeParse(body(null)).success).toBe(true);
  });

  it('refuses a bad design', () => {
    expect(CreatePostBodySchema.safeParse(body({ ...DESIGN, v: 2 })).success).toBe(false);
  });

  it('the largest post stays within the request body limit of 64 KiB', () => {
    const text = '\u{1F5F3}'.repeat(
      Math.floor((LIMITS.slideChars - LIMITS.slideStickers) / LIMITS.slideBoxes),
    );
    const stickers = Array.from({ length: LIMITS.slideStickers }, () => ({
      ...STICKER,
      sticker: 'im-running',
      text: '\u{1F5F3}',
      x: 0.1234,
      y: 0.1234,
      scale: 1.2345,
      rotation: -123.45,
    }));
    const box = {
      ...BOX,
      text,
      font: 'instrument-serif',
      x: 0.1234,
      y: 0.1234,
      scale: 1.2345,
      wrap: 947.12,
      rotation: -123.45,
    };
    const full = {
      ...DESIGN,
      boxes: [...Array.from({ length: LIMITS.slideBoxes }, () => box), ...stickers],
    };
    const request = {
      ...body(null),
      caption: '\u{1F5F3}'.repeat(LIMITS.captionChars),
      media: Array.from({ length: LIMITS.photosPerPost }, (_, index) => ({
        uploadKey: `incoming/${'k'.repeat(90)}${String(index)}`,
        slide: full,
      })),
    };
    expect(CreatePostBodySchema.safeParse(request).error?.issues).toBeUndefined();
    expect(new TextEncoder().encode(JSON.stringify(request)).length).toBeLessThan(65_536);
  });
});
