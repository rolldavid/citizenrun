import { color, issue } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import {
  Circle,
  ClipPath,
  Defs,
  G,
  Image,
  LinearGradient,
  Path,
  RadialGradient,
  Rect,
  Stop,
  Svg,
  Text,
} from '@citizenrun/cards/primitives';
import { HELLO_RING, HELLO_TEXT, HELLO_TREASURER } from '../__fixtures__/hello.fixtures.ts';
import { glowClear } from '../canvas.ts';
import { canvasColorsFrom } from '../colors.ts';
import { BOLD, COLORS, LABEL, MEDIUM, REGULAR } from '../regions/testing/support.ts';
import { draw, elementsOf, lineWith, marginProblems, walk } from '../regions/testing/tree.ts';
import type { Drawn } from '../regions/testing/tree.ts';
import { HelloCard } from './hello-card.tsx';

const PHOTO = 'data:image/jpeg;base64,AAAA';

function cardOf(props: Partial<Parameters<typeof HelloCard>[0]> = {}): Drawn {
  const [root] = draw(<HelloCard colors={COLORS} photoHref={PHOTO} {...props} />);
  if (root === undefined) {
    throw new Error('The card drew nothing.');
  }
  return root;
}

const card = cardOf();
const parts = card.children;

/** The id a declared gradient or clip path has. */
function idOf(node: Drawn | undefined): string {
  return String(node?.props.id);
}

describe('HelloCard', () => {
  it('is the 4:5 canvas at its reference width by default', () => {
    expect(card.type).toBe(Svg);
    expect(card.props).toEqual({
      width: 1080,
      height: 1350,
      viewBox: '0 0 1080 1350',
      xmlns: 'http://www.w3.org/2000/svg',
      'aria-hidden': true,
      focusable: 'false',
    });
  });

  it('scales to the width it is given and keeps the canvas units', () => {
    const half = cardOf({ width: 540 });
    expect(half.props).toMatchObject({ width: 540, height: 675, viewBox: '0 0 1080 1350' });
    expect(cardOf({ width: 333 }).props).toMatchObject({ width: 333, height: 416.3 });
    expect(half.children).toEqual(parts);
  });

  it('holds its hard cases in drawing order', () => {
    expect(parts.map((part) => part.type)).toEqual([
      Rect, // the ground
      Text, // the tracked label
      Text, // the title
      Image, // the photo,
      Path, //   the four pieces that round its corners
      Rect, //   and its keyline
      Text, // the figure
      Text, // its caption
      Rect, // the coral pill
      Text, //   and its label
      Text, // the fact line
      Text, // the paragraph,
      Text, //   three
      Text, //   lines
      Defs, // the ring's gradient,
      Circle, //   its track
      Path, //   and its arc
      Defs, // the band's gradient
      Rect, //   and the band
      Defs, // the glow
      Rect, //   and the corner it lights
      Defs, // the clip path
      G, //   and the photo under it
      G, // the drawing, with the gradient of its body
    ]);
  });

  it('the ground covers the canvas in the surface color', () => {
    expect(parts[0]?.props).toEqual({ x: 0, y: 0, width: 1080, height: 1350, fill: 'c-surface' });
  });

  it('uses the four faces: label, title, figure and reading text', () => {
    expect(lineWith(parts, HELLO_TEXT.eyebrow).props).toEqual({
      x: 66,
      y: 110,
      ...LABEL,
      fontSize: 40,
      fill: 'c-brand-text',
    });
    expect(lineWith(parts, HELLO_TEXT.title).props).toEqual({
      x: 66,
      y: 214,
      ...LABEL,
      fontSize: 92,
      fill: 'c-text',
    });
    expect(lineWith(parts, HELLO_TEXT.bigNumber).props).toEqual({
      x: 66,
      y: 400,
      ...BOLD,
      fontSize: 184,
      fill: 'c-text',
    });
    expect(lineWith(parts, HELLO_TEXT.caption).props).toEqual({
      x: 66,
      y: 470,
      ...REGULAR,
      fontSize: 44,
      fill: 'c-text-secondary',
    });
    expect(lineWith(parts, HELLO_TEXT.fact).props).toEqual({
      x: 66,
      y: 720,
      ...MEDIUM,
      fontSize: 100,
      fill: 'c-text',
    });
    expect(HELLO_TEXT.paragraph.map((line) => lineWith(parts, line).props)).toEqual(
      [800, 856, 912].map((y) => ({ x: 66, y, ...REGULAR, fontSize: 44, fill: 'c-text' })),
    );
  });

  it('the photo fills its box, with round corners and a soft keyline', () => {
    expect(parts[3]?.props).toEqual({
      x: 630,
      y: 86,
      width: 384,
      height: 480,
      href: PHOTO,
      preserveAspectRatio: 'xMidYMid slice',
    });
    expect(parts[4]?.props.fill).toBe('c-surface');
    expect(
      String(parts[4]?.props.d)
        .split('z')
        .filter((piece) => piece !== ''),
    ).toHaveLength(4);
    expect(parts[5]?.props).toEqual({
      x: 631.5,
      y: 87.5,
      width: 381,
      height: 477,
      fill: 'none',
      rx: 38.5,
      stroke: 'c-rule-soft',
      strokeWidth: 3,
    });
  });

  it('the coral pill is level, with no outline, under its label', () => {
    const pill = parts[8];
    expect(pill?.props).toMatchObject({ x: 66, y: 520, height: 64, fill: 'c-highlight', rx: 32 });
    expect(Object.keys(pill?.props ?? {}).sort()).toEqual([
      'fill',
      'height',
      'rx',
      'width',
      'x',
      'y',
    ]);
    const label = lineWith(parts, HELLO_TEXT.sticker);
    expect(label.props).toEqual({ x: 88, y: 566, ...LABEL, fontSize: 40, fill: 'c-on-highlight' });
    // The label has the same room at both sides.
    expect(Number(pill?.props.width)).toBeGreaterThan(2 * 22);
    expect(walk(parts).filter((node) => String(node.props.transform).includes('rotate'))).toEqual(
      [],
    );
  });

  it('the ring is a track and an arc with round ends, painted by the ring gradient', () => {
    const [defs, track, arc] = parts.slice(14, 17);
    const [gradient] = elementsOf(defs?.children ?? [], LinearGradient);
    expect(gradient?.props).toMatchObject({ gradientUnits: 'userSpaceOnUse' });
    expect(elementsOf(gradient?.children ?? [], Stop).map((stop) => stop.props)).toEqual([
      { offset: 0, stopColor: 'c-ring-start' },
      { offset: 1, stopColor: 'c-ring-end' },
    ]);
    expect(track?.props).toEqual({
      cx: 176,
      cy: 1174,
      r: 93,
      fill: 'none',
      stroke: 'c-track',
      strokeWidth: 34,
    });
    expect(arc?.props).toMatchObject({
      fill: 'none',
      stroke: `url(#${idOf(gradient)})`,
      strokeWidth: 34,
      strokeLinecap: 'round',
    });
    // A path from twelve o'clock, clockwise: no dash pattern stands for the arc.
    expect(HELLO_RING).toEqual({ days: 12, of: 30 });
    expect(String(arc?.props.d).startsWith('M176 1081A93 93 0 0 1 ')).toBe(true);
    expect(walk(parts).filter((node) => 'strokeDasharray' in node.props)).toEqual([]);
  });

  it('the band is a linear gradient, and a glow lights its corner', () => {
    const [bandDefs, band, glowDefs, lit] = parts.slice(17, 21);
    const [gradient] = elementsOf(bandDefs?.children ?? [], LinearGradient);
    expect(elementsOf(gradient?.children ?? [], Stop).map((stop) => stop.props)).toEqual([
      { offset: 0, stopColor: 'c-poster-bg' },
      { offset: 1, stopColor: 'c-art-end' },
    ]);
    expect(band?.props).toEqual({
      x: 330,
      y: 1064,
      width: 200,
      height: 60,
      fill: `url(#${idOf(gradient)})`,
    });
    const [glow] = elementsOf(glowDefs?.children ?? [], RadialGradient);
    expect(glow?.props).toEqual({
      id: idOf(glow),
      gradientUnits: 'userSpaceOnUse',
      cx: 530,
      cy: 1064,
      r: 100,
    });
    // One color, from its peak to nothing.
    expect(elementsOf(glow?.children ?? [], Stop).map((stop) => stop.props)).toEqual([
      { offset: 0, stopColor: 'c-highlight', stopOpacity: 0.9 },
      { offset: 1, stopColor: 'c-highlight', stopOpacity: 0 },
    ]);
    expect(lit?.props).toEqual({
      x: 430,
      y: 1064,
      width: 100,
      height: 60,
      fill: `url(#${idOf(glow)})`,
    });
  });

  it('the second photo is cut to a circle by a clip path', () => {
    const [defs, group] = parts.slice(21, 23);
    const [clip] = elementsOf(defs?.children ?? [], ClipPath);
    expect(elementsOf(clip?.children ?? [], Circle).map((circle) => circle.props)).toEqual([
      { cx: 390, cy: 1209, r: 60, fill: 'c-text' },
    ]);
    expect(group?.props).toEqual({ clipPath: `url(#${idOf(clip)})` });
    expect(group?.children.map((child) => [child.type, child.props])).toEqual([
      [
        Image,
        {
          x: 330,
          y: 1134,
          width: 120,
          height: 150,
          href: PHOTO,
          preserveAspectRatio: 'xMidYMid slice',
        },
      ],
    ]);
    // The clip path is drawn once, and only here.
    expect(elementsOf(parts, ClipPath)).toHaveLength(1);
  });

  it('the drawing is whole, 400 units square, with its body in the art gradient', () => {
    const drawing = parts[23];
    expect(drawing?.props).toEqual({ transform: 'translate(614 884) scale(4.167)' });
    const [gradient] = elementsOf(drawing?.children ?? [], LinearGradient);
    expect(gradient?.props).toEqual({
      id: idOf(gradient),
      gradientUnits: 'userSpaceOnUse',
      x1: 0,
      y1: 0,
      x2: 96,
      y2: 96,
    });
    expect(elementsOf(gradient?.children ?? [], Stop).map((stop) => stop.props)).toEqual([
      { offset: 0, stopColor: 'c-art-start' },
      { offset: 1, stopColor: 'c-art-end' },
    ]);
    const shapes = (drawing?.children ?? []).filter((child) => child.type !== Defs);
    const body = `url(#${idOf(gradient)})`;
    expect(shapes.map((shape) => shape.type)).toEqual([
      Path,
      Path,
      Circle,
      Circle,
      Circle,
      Path,
      Path,
    ]);
    expect(shapes.map((shape) => shape.props.fill)).toEqual([
      body,
      'c-art-tint',
      'c-surface',
      body,
      'c-surface',
      'c-surface',
      'c-accent',
    ]);
    expect(shapes).toHaveLength(HELLO_TREASURER.shapes.length);
    // One spot, and it is the accent.
    expect(HELLO_TREASURER.shapes.filter((shape) => shape.role === 'spot')).toHaveLength(1);
  });

  it('declares three linear gradients and one radial, each under an id of its own', () => {
    const linear = elementsOf(parts, LinearGradient).map(idOf);
    const radial = elementsOf(parts, RadialGradient).map(idOf);
    const clips = elementsOf(parts, ClipPath).map(idOf);
    expect(linear).toHaveLength(3);
    expect(radial).toHaveLength(1);
    expect(new Set([...linear, ...radial, ...clips]).size).toBe(5);
    for (const gradient of [
      ...elementsOf(parts, LinearGradient),
      ...elementsOf(parts, RadialGradient),
    ]) {
      expect(gradient.props.gradientUnits).toBe('userSpaceOnUse');
    }
    // Two cards on one page share none of them.
    const page = draw(
      <>
        <HelloCard colors={COLORS} photoHref={PHOTO} />
        <HelloCard colors={COLORS} photoHref={PHOTO} />
      </>,
    );
    const ids = [
      ...elementsOf(page, LinearGradient),
      ...elementsOf(page, RadialGradient),
      ...elementsOf(page, ClipPath),
    ].map(idOf);
    expect(ids).toHaveLength(10);
    expect(new Set(ids).size).toBe(10);
  });

  it('nothing is cut by an edge of the canvas, and no text stands in the glow of a poster corner', () => {
    expect(marginProblems([card])).toEqual([]);
    for (const line of elementsOf(parts, Text)) {
      expect(glowClear(Number(line.props.x), Number(line.props.y)), String(line.text)).toBe(true);
    }
  });

  it('draws the photo twice, from the one href it is given', () => {
    expect(elementsOf(parts, Image).map((image) => image.props.href)).toEqual([PHOTO, PHOTO]);
  });

  it('tracks no line while tracked text is switched off', () => {
    expect(walk(parts).filter((node) => 'letterSpacing' in node.props)).toEqual([]);
  });

  it('writes every number with at most one decimal place', () => {
    for (const node of walk([card])) {
      for (const [name, value] of Object.entries(node.props)) {
        if (typeof value === 'number') {
          expect(Math.round(value * 10) / 10, name).toBe(value);
        }
      }
    }
  });

  it('has no style, no opacity and no handler anywhere in the tree', () => {
    for (const node of walk([card])) {
      for (const name of Object.keys(node.props)) {
        expect(['style', 'opacity', 'fillOpacity', 'strokeOpacity', 'className']).not.toContain(
          name,
        );
        expect(name.startsWith('on')).toBe(false);
      }
    }
    // The one alpha is the glow's.
    expect(walk(parts).filter((node) => 'stopOpacity' in node.props)).toHaveLength(2);
  });

  it('takes every color from the colors it is given', () => {
    const given = new Set<string>(
      Object.values(COLORS).filter((value): value is string => typeof value === 'string'),
    );
    for (const node of walk([card])) {
      for (const name of ['fill', 'stroke', 'stopColor']) {
        const value = node.props[name];
        if (typeof value === 'string' && value !== 'none' && !value.startsWith('url(#')) {
          expect(given.has(value), `${name}=${value}`).toBe(true);
        }
      }
    }
  });

  it('follows the theme of the colors it is given', () => {
    const dark = canvasColorsFrom('dark', color.dark, issue, color.light);
    const [root] = draw(<HelloCard colors={dark} photoHref={PHOTO} />);
    expect(root?.children[0]?.props.fill).toBe(color.dark.surface);
    const stops = elementsOf(root?.children.at(-1)?.children ?? [], Stop).map(
      (stop) => stop.props.stopColor,
    );
    expect(stops).toEqual([color.dark.artStart, color.dark.artEnd]);
  });
});
