import { act, render, screen } from '@testing-library/react';
import type { JSX } from 'react';
import { View } from 'react-native';
import { useSharedValue } from 'react-native-reanimated';
import { describe, expect, it, vi } from 'vitest';

import { HeroOverlayView } from './overlay';
import type { HeroOverlay } from './store';
import type { Frame } from './types';

// A grid cell and the post's box: both 4:5.
const CELL: Frame = { x: 24, y: 426, width: 112, height: 140 };
const MEDIA: Frame = { x: 12, y: 152, width: 360, height: 450 };

function Overlay(props: { overlay: HeroOverlay; progress: number }): JSX.Element {
  const progress = useSharedValue(props.progress);
  const rest = useSharedValue(0);
  const opacity = useSharedValue(1);
  return (
    <HeroOverlayView
      overlay={props.overlay}
      content={<View testID="fixture.photo" />}
      origin={{ x: 0, y: 0 }}
      timeline={{ progress, rest }}
      opacity={opacity}
      onCommitted={vi.fn()}
    />
  );
}

/** The part of the overlay that flies: the first view inside it. */
function zone(): HTMLElement {
  const part = screen.getByTestId('transition.overlay').firstElementChild;
  if (!(part instanceof HTMLElement)) throw new Error('the overlay has no zone');
  return part;
}

/** Where a part of the overlay is drawn: its laid-out box, moved and scaled about its centre. */
function drawn(part: HTMLElement): Frame {
  const { left, top, width, height, transform } = part.style;
  const read = (name: string, none: number): number => {
    const found = new RegExp(`${name}\\((-?[0-9.]+)(?:px)?\\)`, 'u').exec(transform);
    return found === null ? none : Number(found[1]);
  };
  const scale = read('scale', 1);
  const size = { width: parseFloat(width) * scale, height: parseFloat(height) * scale };
  return {
    x: parseFloat(left) + parseFloat(width) / 2 + read('translateX', 0) - size.width / 2,
    y: parseFloat(top) + parseFloat(height) / 2 + read('translateY', 0) - size.height / 2,
    ...size,
  };
}

function expectAt(part: HTMLElement, frame: Frame): void {
  const at = drawn(part);
  expect(at.x).toBeCloseTo(frame.x, 1);
  expect(at.y).toBeCloseTo(frame.y, 1);
  expect(at.width).toBeCloseTo(frame.width, 1);
  expect(at.height).toBeCloseTo(frame.height, 1);
}

/** Lets the animated styles follow what the last commit asked for: they are drawn a frame later. */
async function nextFrame(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
}

/** The copy of a grid photo standing on the post's box, about to fly home. */
const WAITING: HeroOverlay = {
  recordId: 1,
  direction: 'reverse',
  box: CELL,
  zoneHeight: CELL.height,
  to: MEDIA,
  phase: 'waiting',
};
/** The grid came back with the cell 240 points lower than it was pressed. */
const MOVED: Frame = { ...CELL, y: CELL.y + 240 };

describe('HeroOverlayView', () => {
  it('a forward overlay stands on its source until its target is known', () => {
    render(<Overlay overlay={{ ...WAITING, direction: 'forward', to: null }} progress={0} />);
    expectAt(zone(), CELL);
  });

  it('a source that stands somewhere else when the way back starts leaves the copy on the target', async () => {
    const view = render(<Overlay overlay={WAITING} progress={1} />);
    expectAt(zone(), MEDIA);
    // In the commit that says where the source stands now, and in the frame after it.
    view.rerender(<Overlay overlay={{ ...WAITING, box: MOVED, phase: 'flying' }} progress={1} />);
    expectAt(zone(), MEDIA);
    await nextFrame();
    expectAt(zone(), MEDIA);
  });

  it('the copy flies home to where the source stands now', async () => {
    const view = render(<Overlay overlay={WAITING} progress={0} />);
    expectAt(zone(), CELL);
    view.rerender(<Overlay overlay={{ ...WAITING, box: MOVED, phase: 'flying' }} progress={0} />);
    await nextFrame();
    expectAt(zone(), MOVED);
  });

  it('the rest of a card follows its source to where it stands now', async () => {
    // A card whose top part flies and whose rest stays: the rest is the second view.
    const card: HeroOverlay = { ...WAITING, zoneHeight: 60 };
    const view = render(<Overlay overlay={card} progress={0} />);
    const rest = (): HTMLElement => {
      const part = screen.getByTestId('transition.overlay').children[1];
      if (!(part instanceof HTMLElement)) throw new Error('the overlay has no rest');
      return part;
    };
    expectAt(rest(), { ...CELL, y: CELL.y + 60, height: CELL.height - 60 });
    view.rerender(<Overlay overlay={{ ...card, box: MOVED, phase: 'flying' }} progress={0} />);
    await nextFrame();
    expectAt(rest(), { ...MOVED, y: MOVED.y + 60, height: MOVED.height - 60 });
  });

  it('a source of another size is laid out again', async () => {
    const view = render(<Overlay overlay={WAITING} progress={0} />);
    const wider: Frame = { x: 40, y: 500, width: 226, height: 282 };
    view.rerender(
      <Overlay
        overlay={{ ...WAITING, box: wider, zoneHeight: wider.height, phase: 'flying' }}
        progress={0}
      />,
    );
    await nextFrame();
    expect(zone().style.left).toBe('40px');
    expect(zone().style.top).toBe('500px');
    expectAt(zone(), wider);
  });

  it('another overlay is laid out on its own source', async () => {
    const view = render(<Overlay overlay={WAITING} progress={0} />);
    view.rerender(<Overlay overlay={{ ...WAITING, recordId: 2, box: MOVED }} progress={0} />);
    await nextFrame();
    expect(zone().style.top).toBe(`${String(MOVED.y)}px`);
    expectAt(zone(), MOVED);
  });
});
