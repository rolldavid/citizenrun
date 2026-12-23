import { describe, expect, it } from 'vitest';
import { LIMITS } from '../policy/limits.ts';
import { CreatePostBodySchema } from './create-post.ts';
import { SlideDesignSchema } from './slide.ts';
import type { SlideBox, SlideDesign } from './slide.ts';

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
      { wrap: 199 },
      { wrap: 949 },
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
    const text = '\u{1F5F3}'.repeat(LIMITS.slideChars / LIMITS.slideBoxes);
    const full = {
      ...DESIGN,
      boxes: Array.from({ length: LIMITS.slideBoxes }, () => ({
        ...BOX,
        text,
        font: 'instrument-serif',
        x: 0.1234,
        y: 0.1234,
        scale: 1.2345,
        wrap: 947.12,
        rotation: -123.45,
      })),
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
