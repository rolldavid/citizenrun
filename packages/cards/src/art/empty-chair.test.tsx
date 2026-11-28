import { describe, expect, it } from 'vitest';
import { Path, Svg } from '@citizenrun/cards/primitives';
import { draw, elementsOf } from '../regions/testing/tree.ts';
import type { Drawn } from '../regions/testing/tree.ts';
import { EmptyChairSvg } from './empty-chair.tsx';

const FLAT = { ink: 'role-ink', paper: 'role-paper', tone: 'role-tone', spot: 'role-spot' };
const ROLES = { ...FLAT, body: ['body-start', 'body-end'] as const };

function only(nodes: readonly Drawn[]): Drawn {
  const [node] = nodes;
  if (node === undefined || nodes.length !== 1) {
    throw new Error(`Expected one element, found ${String(nodes.length)}.`);
  }
  return node;
}

describe('EmptyChairSvg', () => {
  it('draws the whole square grid: the chair has no crop', () => {
    const chair = only(draw(<EmptyChairSvg width={200} {...ROLES} />));
    expect(chair.type).toBe(Svg);
    expect(chair.props).toMatchObject({ width: 200, height: 200, viewBox: '0 0 96 96' });
    const small = only(draw(<EmptyChairSvg width={96} {...ROLES} />));
    expect(small.props).toMatchObject({ width: 96, height: 96, viewBox: '0 0 96 96' });
  });

  it('hides the drawing from screen readers', () => {
    const chair = only(draw(<EmptyChairSvg width={200} {...ROLES} />));
    expect(chair.props).toMatchObject({
      xmlns: 'http://www.w3.org/2000/svg',
      'aria-hidden': true,
      focusable: 'false',
    });
  });

  it('draws the sunrise, the chair, the cushion and the ground, each in the color of its role', () => {
    const chair = only(draw(<EmptyChairSvg width={200} {...ROLES} />));
    const gradient = only(elementsOf([chair], 'linearGradient'));
    const body = `url(#${String(gradient.props.id)})`;
    const shapes = elementsOf([chair], Path);
    expect(shapes.map((shape) => shape.props.fill)).toEqual(['role-tone', body, 'role-spot', body]);
    expect(shapes.map((shape) => shape.props.d)).toEqual([
      'M26 88A32 32 0 0 1 90 88Z',
      'M26.5 14H26.5A4.5 4.5 0 0 1 31 18.5V88H22V18.5A4.5 4.5 0 0 1 26.5 14ZM22 56H60A6 6 0 0 1 66 62V88H57V65H22Z',
      'M40 43H58A5 5 0 0 1 63 48V48A5 5 0 0 1 58 53H40A5 5 0 0 1 35 48V48A5 5 0 0 1 40 43Z',
      'M7.5 88H88.5A1.5 1.5 0 0 1 90 89.5V89.5A1.5 1.5 0 0 1 88.5 91H7.5A1.5 1.5 0 0 1 6 89.5V89.5A1.5 1.5 0 0 1 7.5 88Z',
    ]);
    // Only paths: no line, and nothing else that is filled.
    expect(chair.children.filter((child) => child.type !== Path)).toHaveLength(1);
  });

  it('its body is a linear gradient of the two body colors, in the 96-unit space', () => {
    const chair = only(draw(<EmptyChairSvg width={200} {...ROLES} />));
    const gradient = only(elementsOf([chair], 'linearGradient'));
    expect(gradient.props).toMatchObject({
      gradientUnits: 'userSpaceOnUse',
      x1: 0,
      y1: 0,
      x2: 96,
      y2: 96,
    });
    expect(elementsOf(gradient.children, 'stop').map((stop) => stop.props)).toEqual([
      { offset: 0, stopColor: 'body-start' },
      { offset: 1, stopColor: 'body-end' },
    ]);
  });

  it('without the two body colors the body is the flat ink', () => {
    const chair = only(draw(<EmptyChairSvg width={200} {...FLAT} />));
    expect(elementsOf([chair], 'linearGradient')).toEqual([]);
    expect(elementsOf([chair], Path).map((shape) => shape.props.fill)).toEqual([
      'role-tone',
      'role-ink',
      'role-spot',
      'role-ink',
    ]);
  });

  it('two chairs on one page have different gradient ids', () => {
    const ids = elementsOf(
      draw(
        <>
          <EmptyChairSvg width={200} {...ROLES} />
          <EmptyChairSvg width={200} {...ROLES} />
        </>,
      ),
      'linearGradient',
    ).map((gradient) => gradient.props.id);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
  });

  it('draws nothing in the paper color', () => {
    const chair = only(draw(<EmptyChairSvg width={200} {...ROLES} />));
    expect(elementsOf([chair], Path).filter((shape) => shape.props.fill === 'role-paper')).toEqual(
      [],
    );
  });
});
