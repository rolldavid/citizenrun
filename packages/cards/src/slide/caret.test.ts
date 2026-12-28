import { describe, expect, it } from 'vitest';
import type { SlideBox } from '@citizenrun/shared/slide';
import { slideCaretAt } from './caret.ts';
import { layoutSlide } from './layout.ts';
import { measureSlideText } from './measure.ts';

const BOX: SlideBox = {
  text: 'Town hall',
  font: 'jakarta-bold',
  tone: 'white',
  plate: 'none',
  align: 'center',
  x: 0.5,
  y: 0.5,
  scale: 1,
  rotation: 0,
  wrap: 948,
};

/** A point just behind `letters` letters of a line, as the layout places it on the canvas. */
function behind(box: SlideBox, row: number, letters: number): { x: number; y: number } {
  const [laid] = layoutSlide({ ratio: 'portrait', background: null, boxes: [box] }).boxes;
  if (laid?.kind !== 'text') throw new Error('a text');
  const line = laid.lines[row];
  if (line === undefined) throw new Error('no such line');
  const width = measureSlideText(line.text, laid.font, laid.size);
  const share = { start: 0, middle: 0.5, end: 1 }[laid.anchor];
  const x =
    line.x - width * share + measureSlideText(line.text.slice(0, letters), laid.font, laid.size);
  const y = line.baseline - laid.size / 4;
  const angle = (laid.rotation * Math.PI) / 180;
  return {
    x: laid.cx + (x * Math.cos(angle) - y * Math.sin(angle)) * laid.scale,
    y: laid.cy + (x * Math.sin(angle) + y * Math.cos(angle)) * laid.scale,
  };
}
const caret = (box: SlideBox, row: number, letters: number): number =>
  slideCaretAt(box, 'portrait', behind(box, row, letters));

describe('slideCaretAt', () => {
  it('is between the letters that were pressed, however the box stands', () => {
    for (const align of ['left', 'center', 'right'] as const) {
      for (const rotation of [0, 30, -90, 170]) {
        const box = { ...BOX, align, rotation, scale: 1.5, x: 0.4, y: 0.6 };
        for (const at of [0, 3, 5, 7, 9]) expect(caret(box, 0, at)).toBe(at);
      }
    }
  });

  it('is the end past the last letter, with the spaces that stand there', () => {
    const end = behind(BOX, 0, 9);
    expect(slideCaretAt(BOX, 'portrait', { x: end.x + 300, y: end.y })).toBe(9);
    expect(slideCaretAt({ ...BOX, text: 'Town hall  ' }, 'portrait', end)).toBe(11);
  });

  it('counts the spaces and the line breaks that the drawing leaves out', () => {
    const box = { ...BOX, text: 'Town  hall\n\n at seven' };
    expect(caret(box, 0, 4)).toBe(4);
    expect(caret(box, 0, 5)).toBe(6);
    expect(caret(box, 0, 9)).toBe(10);
    expect(caret(box, 1, 0)).toBe(11);
    expect(caret(box, 2, 0)).toBe(13);
    expect(caret(box, 2, 2)).toBe(15);
  });

  it('knows a line that broke by itself, and a word that was broken', () => {
    const wrapped = { ...BOX, text: 'Town hall on Thursday evening at seven', wrap: 500 };
    const [laid] = layoutSlide({ ratio: 'portrait', background: null, boxes: [wrapped] }).boxes;
    if (laid?.kind !== 'text') throw new Error('a text');
    const first = laid.lines[0]?.text ?? '';
    const second = laid.lines[1]?.text ?? '';
    expect(caret(wrapped, 0, first.length)).toBe(first.length);
    expect(caret(wrapped, 1, 0)).toBe(first.length + 1);
    expect(wrapped.text.slice(caret(wrapped, 1, 2)).startsWith(second.slice(2))).toBe(true);
    const broken = { ...BOX, text: 'Neighborhoodassociation', wrap: 400 };
    const [cut] = layoutSlide({ ratio: 'portrait', background: null, boxes: [broken] }).boxes;
    if (cut?.kind !== 'text') throw new Error('a text');
    expect(caret(broken, 1, 1)).toBe((cut.lines[0]?.text ?? '').length + 1);
  });

  it('stands beside a whole emoji, and at the end where the words were changed for the drawing', () => {
    const family = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}';
    const box = { ...BOX, text: `Hi ${family} all` };
    expect(caret(box, 0, 3 + family.length)).toBe(3 + family.length);
    const apart = { ...BOX, text: 'Cafe\u0301 at noon' };
    expect(slideCaretAt(apart, 'portrait', behind(BOX, 0, 0))).toBe(apart.text.length);
  });
});
