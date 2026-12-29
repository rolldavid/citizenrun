import { Children, isValidElement } from 'react';
import type { ReactElement, ReactNode } from 'react';
import { EMAIL_MARK_CIRCLES } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { Path, Svg } from '@citizenrun/cards/primitives';
import {
  MARK,
  MARK_SMALL,
  MARK_SMALL_UNDER,
  MARK_TILE,
  MarkSvg,
  markFor,
  markSizeOnTile,
} from './mark.ts';
import { LinearGradientDef } from '../primitives/gradients.tsx';

type Node = ReactElement<{ children?: ReactNode } & Record<string, unknown>>;
type Circle = { cx: number; cy: number; r: number };

/** One circle as the drawings write it: a move to its left end, then two half turns. */
const CIRCLE = /M(\d+) (\d+)a(\d+) \3 0 1 0 (\d+) 0a\3 \3 0 1 0 -\4 0z/g;

/** The circles of an outline, in the order they are drawn, outermost first. */
function circlesOf(d: string): Circle[] {
  const circles = [...d.matchAll(CIRCLE)].map((match) => {
    const [, left = '', y = '', r = '', across = ''] = match;
    expect(Number(across), d).toBe(2 * Number(r));
    return { cx: Number(left) + Number(r), cy: Number(y), r: Number(r) };
  });
  // Nothing but circles: the matches, end to end, are the whole outline.
  expect(
    circles
      .map(({ cx, cy, r }) => {
        const across = String(2 * r);
        return `M${String(cx - r)} ${String(cy)}a${String(r)} ${String(r)} 0 1 0 ${across} 0a${String(r)} ${String(r)} 0 1 0 -${across} 0z`;
      })
      .join(''),
  ).toBe(d);
  return circles;
}

describe('the mark', () => {
  it('is three discs of radius 30, 19 and 8, each centre 6 below the last, parted by rings 3 wide', () => {
    expect(circlesOf(MARK.d)).toEqual([
      { cx: 32, cy: 32, r: 30 },
      { cx: 32, cy: 38, r: 22 },
      { cx: 32, cy: 38, r: 19 },
      { cx: 32, cy: 44, r: 11 },
      { cx: 32, cy: 44, r: 8 },
    ]);
    expect(MARK.size).toBe(64);
    expect(MARK.disc).toBe(60);
  });

  it('has a small drawing that fills its box, with wider rings', () => {
    expect(circlesOf(MARK_SMALL.d)).toEqual([
      { cx: 32, cy: 32, r: 32 },
      { cx: 32, cy: 37, r: 25 },
      { cx: 32, cy: 37, r: 21 },
      { cx: 32, cy: 42, r: 14 },
      { cx: 32, cy: 42, r: 10 },
    ]);
    expect(MARK_SMALL.size).toBe(64);
    expect(MARK_SMALL.disc).toBe(64);
  });

  it('is the drawing an email writes as round boxes', () => {
    expect(circlesOf(MARK_SMALL.d)).toEqual(
      EMAIL_MARK_CIRCLES.map((each) => ({ cx: 32, ...each })),
    );
  });

  it('keeps every circle inside the one before it, and the whole inside its box', () => {
    for (const outline of [MARK, MARK_SMALL]) {
      const circles = circlesOf(outline.d);
      const [outer] = circles;
      if (outer === undefined) throw new Error('the outline holds no circle');
      // The outer disc is centred in the box and is the stated diameter.
      expect([outer.cx, outer.cy, 2 * outer.r]).toEqual([
        outline.size / 2,
        outline.size / 2,
        outline.disc,
      ]);
      circles.slice(1).forEach((circle, index) => {
        const before = circles[index];
        if (before === undefined) throw new Error('a circle has none before it');
        expect(Math.hypot(circle.cx - before.cx, circle.cy - before.cy) + circle.r).toBeLessThan(
          before.r,
        );
      });
    }
  });

  it('is the small drawing under 32 points and the full one from there up', () => {
    expect(MARK_SMALL_UNDER).toBe(32);
    expect(markFor(16)).toBe(MARK_SMALL);
    expect(markFor(31.9)).toBe(MARK_SMALL);
    expect(markFor(32)).toBe(MARK);
    expect(markFor(1024)).toBe(MARK);
  });

  it('stands centred on its tile, whose corners are a third of its side', () => {
    expect(2 * MARK_TILE.inset + MARK.size).toBe(MARK_TILE.size);
    expect(MARK_TILE.radius * 3).toBe(MARK_TILE.size);
    expect(markSizeOnTile(MARK_TILE.size)).toBe(MARK.size);
    expect(markSizeOnTile(45)).toBe(32);
  });
});

describe('MarkSvg', () => {
  it('draws one shape by the even-odd rule, in the fill it is given, hidden from screen readers', () => {
    const mark: Node = MarkSvg({ size: 48, fill: 'a-fill' });
    expect(mark.type).toBe(Svg);
    expect(mark.props).toMatchObject({
      width: 48,
      height: 48,
      viewBox: '0 0 64 64',
      xmlns: 'http://www.w3.org/2000/svg',
      'aria-hidden': true,
      focusable: 'false',
    });
    const shapes = Children.toArray(mark.props.children).filter((child): child is Node =>
      isValidElement(child),
    );
    expect(shapes).toHaveLength(1);
    expect(shapes[0]?.type).toBe(Path);
    expect(shapes[0]?.props).toEqual({ d: MARK.d, fill: 'a-fill', fillRule: 'evenodd' });
  });

  it('draws the shape in a gradient across its box, kept in the drawing itself', () => {
    const mark: Node = MarkSvg({
      size: 26,
      fill: {
        id: 'a-paint',
        angle: 135,
        stops: [
          ['a-start', 0],
          ['an-end', 1],
        ],
      },
    });
    const [paint, shape] = Children.toArray(mark.props.children) as Node[];
    expect(paint?.type).toBe(LinearGradientDef);
    expect(paint?.props).toEqual({
      id: 'a-paint',
      line: { x1: 0, y1: 0, x2: 64, y2: 64 },
      stops: [
        ['a-start', 0],
        ['an-end', 1],
      ],
    });
    expect(shape?.props).toEqual({ d: MARK_SMALL.d, fill: 'url(#a-paint)', fillRule: 'evenodd' });
  });

  it('draws the small drawing at a small size', () => {
    const mark: Node = MarkSvg({ size: 22.8, fill: 'a-fill' });
    expect(mark.props).toMatchObject({ width: 22.8, height: 22.8, viewBox: '0 0 64 64' });
    const [shape] = Children.toArray(mark.props.children) as Node[];
    expect(shape?.props.d).toBe(MARK_SMALL.d);
  });
});
