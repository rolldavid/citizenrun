import { describe, expect, it } from 'vitest';
import { LIMITS } from '@citizenrun/shared';
import { SLIDE_FONT_IDS, SLIDE_SCALE, SLIDE_WRAP } from '@citizenrun/shared/slide';
import type { SlideBox } from '@citizenrun/shared/slide';
import { layoutSlide, slideSize } from './layout.ts';
import { slideLines, slideTypeSize } from './lines.ts';
import { clustersOf, measureSlideText } from './measure.ts';

const BOX: SlideBox = {
  text: 'Vote on Tuesday',
  font: 'jakarta-bold',
  tone: 'white',
  plate: 'none',
  align: 'center',
  x: 0.25,
  y: 0.5,
  scale: 2,
  wrap: SLIDE_WRAP.default,
  rotation: -8,
};
const FAMILY = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}';
const FLAGS = '\u{1F1FA}\u{1F1F8}\u{1F1E8}\u{1F1E6}';

const linesOf = (box: Partial<SlideBox>) => slideLines({ ...BOX, scale: 1, ...box });
const layoutOf = (box: Partial<SlideBox>) => {
  const boxes = [{ ...BOX, ...box }];
  const [laid] = layoutSlide({ ratio: 'portrait', background: 'cobalt', boxes }).boxes;
  return laid?.kind === 'text' ? laid : undefined;
};

describe('clustersOf', () => {
  it('never parts a joined emoji, a flag, a skin tone or a mark from its letter', () => {
    expect(clustersOf(`a${FAMILY}b`)).toEqual(['a', FAMILY, 'b']);
    expect(clustersOf(FLAGS)).toHaveLength(2);
    expect(clustersOf('\u{1F44D}\u{1F3FD}!')).toEqual(['\u{1F44D}\u{1F3FD}', '!']);
    expect(clustersOf('x\u0323y')).toEqual(['x\u0323', 'y']);
  });
});

describe('slideLines', () => {
  it('keeps the person\u2019s own line breaks, empty ones too', () => {
    expect(linesOf({ text: 'one\n\ntwo' })).toEqual(['one', '', 'two']);
  });

  it('every line fits its wrap, and no character is lost, at every size in every face', () => {
    const text = `${'Registration closes soon '.repeat(6)}${'W'.repeat(90)} ${FAMILY.repeat(20)}`;
    const bare = (value: string) => value.replaceAll(/\s/gu, '');
    for (const font of SLIDE_FONT_IDS) {
      for (const [scale, wrap] of [
        [0.4, 948],
        [1, 948],
        [1, 200],
        [2, 948],
      ] as const) {
        const lines = slideLines({ text, font, scale, wrap });
        for (const line of lines) {
          const width = measureSlideText(line, font, slideTypeSize(font) * scale);
          expect(width, font).toBeLessThanOrEqual(wrap);
        }
        expect(bare(lines.join(''))).toBe(bare(text));
      }
    }
  });

  it('larger words wrap again, and small words use the whole width', () => {
    const text = 'Register to vote before the end of the month at your county office';
    const lines = [0.4, 1, 2].map((scale) => linesOf({ text, scale }).length);
    expect(lines).toEqual(lines.toSorted((a, b) => a - b));
    expect(new Set(lines).size).toBe(3);
    // Scaled with its wrap, as a pinch does, a box keeps its lines.
    expect(linesOf({ text, scale: 1, wrap: 400 })).toEqual(linesOf({ text, scale: 2, wrap: 800 }));
  });

  it('breaks a word wider than the wrap, and a wider character stands alone', () => {
    expect(linesOf({ text: 'Registration', scale: 4 })).toEqual(['Regist', 'ration']);
    expect(linesOf({ text: `${FAMILY}${FAMILY}`, scale: 4, wrap: 200 })).toEqual([FAMILY, FAMILY]);
  });
});

describe('the ends of the wrap', () => {
  const long = 'a'.repeat(LIMITS.slideChars);

  it('the narrowest line takes the longest text one character at a time', () => {
    for (const font of SLIDE_FONT_IDS) {
      const lines = slideLines({ text: long, font, scale: 1, wrap: SLIDE_WRAP.min });
      expect(lines).toHaveLength(LIMITS.slideChars);
      expect(lines.join('')).toBe(long);
      const words = slideLines({ text: 'to be', font, scale: 4, wrap: SLIDE_WRAP.min });
      expect(words).toEqual(['t', 'o', 'b', 'e']);
    }
  });

  it('the widest line holds one letter, and a long text in few lines', () => {
    expect(linesOf({ text: 'a', wrap: SLIDE_WRAP.max })).toEqual(['a']);
    const lines = linesOf({ text: long, scale: SLIDE_SCALE.min, wrap: SLIDE_WRAP.max });
    expect(lines.length).toBeLessThan(6);
    expect(lines.join('')).toBe(long);
  });

  it('a box scaled with its wrap keeps its lines, up to the largest scale', () => {
    const text = 'Register to vote before the end of the month at your county office';
    const lines = linesOf({ text });
    for (const scale of [SLIDE_SCALE.min, 1.7, 2.9, SLIDE_SCALE.max]) {
      expect(linesOf({ text, scale, wrap: SLIDE_WRAP.default * scale })).toEqual(lines);
    }
  });
});

describe('layoutSlide', () => {
  it('sets a slide posted before the wrap could be wider as it did then', () => {
    const boxes: SlideBox[] = [
      { ...BOX, text: 'Registration closes soon at your county office', scale: 1.4, rotation: 0 },
      {
        ...BOX,
        text: 'Vote early\nor on the day',
        font: 'anton',
        wrap: 200,
        scale: 1,
        align: 'left',
      },
    ];
    expect(layoutSlide({ ratio: 'portrait', background: 'cobalt', boxes }).boxes).toMatchSnapshot();
  });

  it('places, turns and scales a box around its centre', () => {
    const box = layoutOf({ text: 'Vote' });
    expect(box).toMatchObject({ cx: 270, cy: 675, scale: 2, rotation: -8, anchor: 'middle' });
    expect(box?.lines).toHaveLength(1);
    expect(box?.lines[0]?.x).toBe(0);
    expect(slideSize('square')).toEqual({ width: 1080, height: 1080 });
  });

  it('sets every face at a size of its own, and its lines a step of that apart', () => {
    const box = layoutOf({ font: 'instrument-serif', text: 'one\ntwo', scale: 1 });
    expect(box?.size).toBe(86.4);
    const [first, second] = box?.lines ?? [];
    expect((second?.baseline ?? 0) - (first?.baseline ?? 0)).toBeCloseTo(86.4 * 1.12, 0);
  });

  it('aligns the lines inside the box', () => {
    const left = layoutOf({ align: 'left' });
    const right = layoutOf({ align: 'right' });
    expect(left?.anchor).toBe('start');
    expect(right?.anchor).toBe('end');
    expect(left?.lines[0]?.x).toBe(-(right?.lines[0]?.x ?? 0));
    expect(left?.width).toBe(right?.width);
  });

  it('colors the plate and the words', () => {
    expect(layoutOf({})?.plate).toBeNull();
    expect(layoutOf({ plate: 'fill', tone: 'sun' })).toMatchObject({
      plate: { color: '#FFE45C' },
      color: '#111433',
    });
    expect(layoutOf({ plate: 'veil' })?.plate?.color).toBe('rgba(17,20,51,0.72)');
  });

  it('a slide on a photo has no background', () => {
    expect(layoutSlide({ ratio: 'square', background: null, boxes: [BOX] }).background).toBeNull();
  });
});
