import { SLIDE_FONTS } from '@citizenrun/shared/slide';
import type { SlideBox, SlideRatio } from '@citizenrun/shared/slide';
import { SLIDE } from '../canvas.ts';
import { layoutSlide } from './layout.ts';
import { clustersOf, measureSlideText } from './measure.ts';

const HALF_TURN = 180;
const SPACE = /\s/u;

/** How many of the characters of a text are no space. */
function lettersIn(text: string): number {
  return text.replace(/\s/gu, '').length;
}

/** The place in a text just after its `count`th character that is no space. */
function after(text: string, count: number): number {
  let seen = 0;
  for (let at = 0; at < text.length; at += 1) {
    if (seen === count) return at;
    if (!SPACE.test(text.charAt(at))) seen += 1;
  }
  return text.length;
}

/**
 * Where in the words of a box a press at a point of the canvas is, as an index of its text: between
 * the two letters it is nearest to, in the line it is on. The end where it is past the last letter,
 * and where the words are not drawn as they were typed.
 */
export function slideCaretAt(
  box: SlideBox,
  ratio: SlideRatio,
  point: { x: number; y: number },
): number {
  const { text } = box;
  const [laid] = layoutSlide({ ratio, background: null, boxes: [box] }).boxes;
  if (laid?.kind !== 'text') return text.length;
  const lines = laid.lines.map((line) => line.text);
  if (lines.join('').replace(/\s/gu, '') !== text.replace(/\s/gu, '')) return text.length;

  // The point in the box's own units, upright and round its centre.
  const angle = (-laid.rotation * Math.PI) / HALF_TURN;
  const [dx, dy] = [point.x - laid.cx, point.y - laid.cy];
  const x = (dx * Math.cos(angle) - dy * Math.sin(angle)) / laid.scale;
  const y = (dx * Math.sin(angle) + dy * Math.cos(angle)) / laid.scale;

  const step = SLIDE_FONTS[laid.font].lineStep * laid.size;
  const from = -laid.height / 2 + SLIDE.padding.y;
  const row = Math.min(Math.max(Math.floor((y - from) / step), 0), lines.length - 1);
  const line = lines[row] ?? '';
  const width = measureSlideText(line, laid.font, laid.size);
  const share = laid.anchor === 'start' ? 0 : laid.anchor === 'middle' ? 0.5 : 1;
  let left = (laid.lines[row]?.x ?? 0) - width * share;
  let passed = '';
  for (const cluster of clustersOf(line)) {
    const wide = measureSlideText(cluster, laid.font, laid.size);
    if (x < left + wide / 2) break;
    left += wide;
    passed += cluster;
  }
  if (row === lines.length - 1 && passed === line) return text.length;

  const above = lines.slice(0, row);
  let at = after(text, lettersIn(above.join('')) + lettersIn(passed));
  if (line === '') {
    // An empty line: past as many line breaks as there are from the last words to it.
    const last = above.findLastIndex((one) => one !== '');
    for (let breaks = row - last; breaks > 0; breaks -= 1) at = text.indexOf('\n', at) + 1;
  } else if (passed === '' || SPACE.test(passed.slice(-1))) {
    while (SPACE.test(text.charAt(at))) at += 1;
  }
  return at;
}
