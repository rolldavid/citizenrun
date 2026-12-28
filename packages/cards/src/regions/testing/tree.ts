import { Children, Fragment, isValidElement } from 'react';
import type { ReactElement, ReactNode } from 'react';
import { Circle, G, Image, Rect, Svg, Text } from '@citizenrun/cards/primitives';
import { PLACE_SCENE, PLACE_SCENE_PIN } from '../../art/place-scene.tsx';
import { CANVAS } from '../../canvas.ts';
import { inRender } from '../../server/testing/in-render.ts';

// What a canvas component draws, read without a renderer's markup: every component is called until
// only primitives are left, so a test sees the elements a target would be handed. The components
// are called inside one render, because a canvas root names its gradients from a hook.

/**
 * One primitive element: the primitive, the SVG element it is, its own attributes, what it holds,
 * and its text when it is a line.
 */
export type Drawn = {
  type: unknown;
  /** The SVG element the primitive is, as the server writes it: `rect`, `linearGradient`, `stop`. */
  tag: string;
  props: Record<string, unknown>;
  children: Drawn[];
  text: string | null;
};

type AnyElement = ReactElement<{ children?: ReactNode } & Record<string, unknown>>;

/** The component itself: a memoised one (CardCanvas) is an object that holds its component as `type`. */
function componentOf(type: unknown): unknown {
  return typeof type === 'object' && type !== null && 'type' in type ? type.type : type;
}

/** The primitives under `node`, in drawing order, with fragments and components resolved. */
export function draw(node: ReactNode): Drawn[] {
  return inRender(() => resolve(node));
}

function resolve(node: ReactNode): Drawn[] {
  return Children.toArray(node).flatMap((child): Drawn[] => {
    if (!isValidElement(child)) {
      return [];
    }
    const element = child as AnyElement;
    if (element.type === Fragment) {
      return resolve(element.props.children);
    }
    const type = componentOf(element.type);
    if (typeof type !== 'function') {
      throw new Error('A canvas holds only primitives and components.');
    }
    const component = type as (props: unknown) => ReactNode;
    const made = component(element.props);
    // A primitive is the one kind of component that returns its SVG element itself.
    if (isValidElement(made) && typeof made.type === 'string') {
      const { children, ...props } = element.props;
      return [
        {
          type: element.type,
          tag: made.type,
          props,
          children: resolve(children),
          text: typeof children === 'string' ? children : null,
        },
      ];
    }
    return resolve(made);
  });
}

/** Every element of a drawn tree, depth first. */
export function walk(nodes: readonly Drawn[]): Drawn[] {
  return nodes.flatMap((node) => [node, ...walk(node.children)]);
}

/**
 * Every element of one kind in a drawn tree, in drawing order: a primitive, or the name of the SVG
 * element it is (`linearGradient`, `stop`).
 */
export function elementsOf(nodes: readonly Drawn[], kind: unknown): Drawn[] {
  return walk(nodes).filter((node) =>
    typeof kind === 'string' ? node.tag === kind : node.type === kind,
  );
}

/** The lines of text of a drawn tree, in drawing order. */
export function linesOf(nodes: readonly Drawn[]): Drawn[] {
  return walk(nodes).filter((node) => node.type === Text);
}

/** The one line whose text is `text`; throws when there is none or more than one. */
export function lineWith(nodes: readonly Drawn[], text: string): Drawn {
  const found = linesOf(nodes).filter((node) => node.text === text);
  const [line] = found;
  if (line === undefined || found.length !== 1) {
    throw new Error(`Expected one line "${text}", found ${String(found.length)}.`);
  }
  return line;
}

const PLACED = /^translate\((-?[\d.]+) (-?[\d.]+)\) scale\(([\d.]+)\)$/;
/** The grids the placed drawings are made on: an office drawing declares its body's gradient, a glyph declares none. */
const GRID = { drawing: 96, glyph: 24 } as const;
/** A scale is written with three decimals, so a placed box may be this much wider than it was laid out. */
const SCALE_SLACK = 0.1;
/** The top of the kicker row, where an issue tile starts: the top of the margin box. */
const KICKER_ROW_TOP = 62;

/**
 * Every shape of a canvas that leaves its margin box (the side and foot margins, and the top of
 * the kicker row), one line each: a rectangle (but the ground,
 * which is the whole canvas), a stroked circle, an image, and a group placed by a translate and a
 * scale, which holds a drawing or a glyph on its own grid. Text is left to the fit rules.
 */
export function marginProblems(
  nodes: readonly Drawn[],
  canvas: { width: number; height: number } = CANVAS,
): string[] {
  const inside = (left: number, top: number, right: number, foot: number): boolean =>
    left >= CANVAS.margin &&
    top >= KICKER_ROW_TOP &&
    right <= canvas.width - CANVAS.margin + SCALE_SLACK &&
    foot <= canvas.height - CANVAS.margin + SCALE_SLACK;
  return nodes.flatMap((node): string[] => {
    const number = (name: string): number => Number(node.props[name]);
    if (node.type === Rect || node.type === Image) {
      const [x, y, width, height] = [number('x'), number('y'), number('width'), number('height')];
      const isGround = node.type === Rect && x === 0 && y === 0 && width === canvas.width;
      return isGround || inside(x, y, x + width, y + height)
        ? []
        : [`a box at ${String(x)}, ${String(y)}, ${String(width)} by ${String(height)}`];
    }
    if (node.type === Circle) {
      const half = node.props.strokeWidth === undefined ? 0 : number('strokeWidth') / 2;
      const [cx, cy, r] = [number('cx'), number('cy'), number('r') + half];
      return inside(cx - r, cy - r, cx + r, cy + r)
        ? []
        : [`a circle at ${String(cx)}, ${String(cy)}, radius ${String(r)}`];
    }
    if (node.type === G) {
      const placed = PLACED.exec(
        typeof node.props.transform === 'string' ? node.props.transform : '',
      );
      if (placed === null) {
        return marginProblems(node.children, canvas);
      }
      const [x, y, scale] = [Number(placed[1]), Number(placed[2]), Number(placed[3])];
      if (walk(node.children).some((child) => child.props.d === PLACE_SCENE_PIN)) {
        // The scene of a location prompt has a grid of its own, wider than high.
        const [top, foot] = [y + PLACE_SCENE.top * scale, y + PLACE_SCENE.ground * scale];
        const right = x + PLACE_SCENE.width * scale;
        return inside(x, top, right, foot)
          ? []
          : [`a scene from ${String(x)}, ${String(top)} to ${String(right)}, ${String(foot)}`];
      }
      const isDrawing = walk(node.children).some((child) => child.tag === 'linearGradient');
      const side = (isDrawing ? GRID.drawing : GRID.glyph) * scale;
      return inside(x, y, x + side, y + side)
        ? []
        : [`a group at ${String(x)}, ${String(y)}, ${String(side)} square`];
    }
    return node.type === Svg ? marginProblems(node.children, canvas) : [];
  });
}
