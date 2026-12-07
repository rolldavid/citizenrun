import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { createElement } from 'react';
import type { ReactElement } from 'react';
import type * as ReactNative from 'react-native';
import type * as GestureHandler from 'react-native-gesture-handler';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, rule, size, space } from '@/ui/tokens';
import { typography } from '@/ui/typography';

import { InteractionPreview } from './pressable';
import { SwipeRow } from './swipe-row';
import type { SwipeRowProps } from './swipe-row';
import { GROUND, PREVIEW, STATES } from './swipe-row.fixtures';

// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
// An interface icon loads no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('an interface icon loads no asset');
  },
}));

// The props each View receives: the page does not carry the accessibility actions of a row.
const drawn = vi.hoisted(() => {
  const state: { views: Record<string, unknown>[] } = { views: [] };
  return state;
});

vi.mock('react-native', async (importOriginal) => {
  const actual = await importOriginal<typeof ReactNative>();
  return {
    ...actual,
    View: (props: ReactNative.ViewProps): ReactElement => {
      drawn.views.push({ ...props });
      return createElement(actual.View, props);
    },
  };
});

// The row's pan, as the library is handed it.
const found = vi.hoisted(() => {
  const state: { pan: PanGesture | null } = { pan: null };
  return state;
});

vi.mock('react-native-gesture-handler', async (importOriginal) => {
  const actual = await importOriginal<typeof GestureHandler>();
  return {
    ...actual,
    usePanGesture: (config: Parameters<typeof actual.usePanGesture>[0]): PanGesture => {
      const pan = actual.usePanGesture(config);
      found.pan = pan;
      return pan;
    },
  };
});

type PanGesture = GestureHandler.PanGesture;
type PanGestureActiveEvent = GestureHandler.PanGestureActiveEvent;
type StateName = keyof typeof STATES;

const STATE_NAMES = ['queueItem', 'oneAction', 'registryIds'] as const;

const ALL: Readonly<Record<StateName, SwipeRowProps>> = STATES;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
/** Two action blocks side by side. */
const TWO = size.swipeAction * 2;
/** Longer than a frame: a value set by a worklet is drawn by then. */
const ONE_FRAME_MS = 20;
/** Long enough for the snap spring to land. */
const LANDED_MS = 2000;

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

/** Renders one row, in place of whatever was drawn before, and gives back its root. */
function draw(
  props: SwipeRowProps,
  options: RenderWithProvidersOptions = {},
  pressed = false,
): HTMLElement {
  cleanup();
  drawn.views = [];
  found.pan = null;
  const row = <SwipeRow {...props} />;
  renderWithProviders(
    pressed ? <InteractionPreview state={{ pressed: true }}>{row}</InteractionPreview> : row,
    options,
  );
  return screen.getByTestId(props.testID);
}

/** How far the row has slid: 0 closed, negative to the left. */
function offsetOf(testID: string): number {
  const moved = /translateX\(([-0-9.e]+)(?:px)?\)/.exec(
    screen.getByTestId(`${testID}-row`).style.transform,
  );
  return moved?.[1] === undefined ? 0 : Number(moved[1]);
}

/** The action blocks of a row, in the order they are drawn. */
function blocksOf(testID: string): HTMLElement[] {
  return within(screen.getByTestId(`${testID}-actions`)).queryAllByRole('button', { hidden: true });
}

function run(ms: number): void {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

/** What a worklet sends the JS thread arrives as a job of its own, after the code that asked. */
async function answer(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
  });
}

/** Lets a settle land and its answer arrive. */
async function land(): Promise<void> {
  run(ONE_FRAME_MS);
  await answer();
  run(LANDED_MS);
  await answer();
  run(ONE_FRAME_MS);
  await answer();
}

function pan(): PanGesture {
  if (found.pan === null) {
    throw new Error('no row is drawn');
  }
  return found.pan;
}

/** A pan event of a finger that has travelled `translationX` since the gesture started. */
function at(translationX: number): PanGestureActiveEvent {
  return {
    handlerTag: 1,
    numberOfPointers: 1,
    translationX,
    translationY: 0,
    changeX: 0,
    changeY: 0,
    velocityX: 0,
    velocityY: 0,
    x: 300 + translationX,
    y: 28,
    absoluteX: 300 + translationX,
    absoluteY: 400,
  } as PanGestureActiveEvent; // the fields the row reads, and the place of the finger
}

/** The finger goes down, starts the gesture, and travels to `translationX` without letting go. */
async function drag(translationX: number): Promise<void> {
  const update = pan().config.onUpdate;
  if (typeof update !== 'function') {
    throw new Error('the row has no update worklet');
  }
  act(() => {
    pan().config.onBegin?.(at(0));
    pan().config.onActivate?.(at(0));
  });
  await answer();
  act(() => {
    update(at(translationX));
    vi.advanceTimersByTime(ONE_FRAME_MS);
  });
}

async function release(translationX: number): Promise<void> {
  act(() => {
    pan().config.onDeactivate?.({ ...at(translationX), canceled: false });
  });
  await land();
}

/** One whole swipe: down, across, and let go. */
async function swipe(translationX: number): Promise<void> {
  await drag(translationX);
  await release(translationX);
}

/** The view that carries the row's accessibility actions. */
function actionsView(): Record<string, unknown> {
  const view = drawn.views.findLast((props) => Array.isArray(props.accessibilityActions));
  if (view === undefined) {
    throw new Error('no view carries the actions');
  }
  return view;
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  found.pan = null;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('SwipeRow', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const fixture = ALL[state];
          const root = draw(fixture, { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          // The list row, whole, over its blocks: the frame cuts what slides past its edge.
          const row = screen.getByTestId(`${fixture.testID}-row`);
          expect(within(row).getByText(fixture.row.title), name).toBeDefined();
          const frame = row.closest<HTMLElement>('[style*="overflow"]');
          expect(frame?.style.overflowX, name).toBe('hidden');
          expect(root.contains(frame), name).toBe(true);
          expect(row.style.backgroundColor, name).toBe(written(color[theme].surface));
          expect(offsetOf(fixture.testID), name).toBe(0);
          // One block an action, each 88 wide, behind the row at its right edge.
          const behind = screen.getByTestId(`${fixture.testID}-actions`);
          expect(behind.style.position, name).toBe('absolute');
          expect(behind.style.right, name).toBe('0px');
          expect(root.contains(behind), name).toBe(true);
          const blocks = blocksOf(fixture.testID);
          expect(blocks, name).toHaveLength(fixture.actions.length);
          for (const [index, action] of fixture.actions.entries()) {
            const block = blocks[index];
            const label = within(behind).getByText(action.label);
            const box = label.parentElement;
            expect(block?.contains(label), name).toBe(true);
            expect(box?.style.width, name).toBe(`${String(size.swipeAction)}px`);
            expect(label.style.fontFamily, name).toBe(typography.label.style.fontFamily);
            if (action.emphasis === 'primary') {
              // The brand block, with its label in the color that reads on it.
              expect(box?.style.backgroundColor, name).toBe(written(color[theme].brand));
              expect(label.style.color, name).toBe(written(color[theme].onBrand));
            } else {
              // The outlined block: the surface, a hairline round it, the label at full contrast.
              expect(box?.style.backgroundColor, name).toBe(written(color[theme].surface));
              expect(box?.style.borderWidth, name).toBe(`${String(rule.hairline)}px`);
              expect(box?.style.borderColor, name).toBe(written(color[theme].ruleSoft));
              expect(label.style.color, name).toBe(written(color[theme].text));
            }
          }
        }
      }
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the fixtures hold the three states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    expect(STATES.queueItem.row).toMatchObject({
      title: 'Post by @renee.castillo',
      subtitle: '3 reports · 2 h',
    });
    expect(STATES.queueItem.actions).toMatchObject([
      { id: 'remove', label: 'Remove', emphasis: 'primary' },
      { id: 'dismiss', label: 'Dismiss', emphasis: 'secondary' },
    ]);
    expect(STATES.oneAction.actions).toMatchObject([
      { id: 'release', label: 'Release', emphasis: 'primary' },
    ]);
    expect(STATES.registryIds.partTestIDs).toEqual({
      remove: 'gallery.admin-action-remove',
      dismiss: 'gallery.admin-action-dismiss',
    });
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      draw(fixture);
      // The row is the list row it holds: a link named by its words.
      const link = screen.getByRole('link');
      expect(link.getAttribute('aria-label'), state).toContain(fixture.row.title);
      // Each block is a button named by its label.
      const blocks = blocksOf(fixture.testID);
      expect(
        blocks.map((block) => block.getAttribute('aria-label')),
        state,
      ).toEqual(fixture.actions.map((action) => action.label));
    }
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const root = draw(fixture);
      expect(fixture.testID, state).toMatch(TEST_ID);
      expect(fixture.testID, state).toMatch(/^gallery\.swipe-row-/);
      expect(root.getAttribute('data-testid'), state).toBe(fixture.testID);
      // Everything a person can press carries an id.
      for (const element of root.querySelectorAll('[role="button"], [role="link"], a')) {
        expect(element.getAttribute('data-testid') ?? '', state).toMatch(TEST_ID);
      }
    }
    // A block's id follows the row's and the action's.
    draw(STATES.queueItem);
    expect(
      blocksOf(STATES.queueItem.testID).map((block) => block.getAttribute('data-testid')),
    ).toEqual(['gallery.swipe-row-queue-item-remove', 'gallery.swipe-row-queue-item-dismiss']);
  });

  it('respects reduced motion', async () => {
    const testID = STATES.queueItem.testID;
    // Where motion is allowed the row springs open: a frame after release it is still on its way.
    draw(STATES.queueItem);
    await drag(-100);
    act(() => {
      pan().config.onDeactivate?.({ ...at(-100), canceled: false });
    });
    run(ONE_FRAME_MS);
    expect(offsetOf(testID)).toBeLessThan(-100);
    expect(offsetOf(testID)).toBeGreaterThan(-TWO);
    await land();
    expect(offsetOf(testID)).toBe(-TWO);

    // Under reduced motion it is there at once, with no slide between.
    draw(STATES.queueItem, { reducedMotion: true });
    await drag(-100);
    act(() => {
      pan().config.onDeactivate?.({ ...at(-100), canceled: false });
    });
    run(ONE_FRAME_MS);
    expect(offsetOf(testID)).toBe(-TWO);
    await land();
    expect(offsetOf(testID)).toBe(-TWO);
    // And closed at once by a press on a block, which never moves when pressed.
    fireEvent.click(screen.getByTestId('gallery.swipe-row-queue-item-dismiss'));
    run(ONE_FRAME_MS);
    expect(offsetOf(testID)).toBe(0);
    await land();
  });

  it('closed hides the actions', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      draw(fixture);
      const behind = screen.getByTestId(`${fixture.testID}-actions`);
      // Hidden from screen readers as one.
      expect(behind.getAttribute('aria-hidden'), state).toBe('true');
      const blocks = blocksOf(fixture.testID);
      expect(blocks.length, state).toBe(fixture.actions.length);
      for (const block of blocks) {
        // Out of the Tab order.
        expect(block.getAttribute('tabindex'), state).toBe('-1');
      }
      // No button is met by a screen reader, and the cover that closes the row is not drawn.
      expect(screen.queryAllByRole('button'), state).toHaveLength(0);
      expect(screen.queryByTestId(`${fixture.testID}-cover`), state).toBeNull();
      // The row itself is still the link it was.
      expect(screen.getAllByRole('link'), state).toHaveLength(1);
    }
  });

  it('a swipe past half opens', async () => {
    const testID = STATES.queueItem.testID;
    draw(STATES.queueItem);
    expect(TWO).toBe(176);
    // The row follows the finger.
    await drag(-100);
    expect(offsetOf(testID)).toBe(-100);
    // Past half of the blocks' width, it settles open at their full width.
    await release(-100);
    expect(offsetOf(testID)).toBe(-176);
    // Now the blocks can be reached: read out, and in the Tab order.
    const behind = screen.getByTestId(`${testID}-actions`);
    expect(behind.getAttribute('aria-hidden')).not.toBe('true');
    const buttons = within(behind).getAllByRole('button');
    expect(buttons.map((button) => button.getAttribute('aria-label'))).toEqual([
      'Remove',
      'Dismiss',
    ]);
    for (const button of buttons) {
      expect(button.getAttribute('tabindex')).not.toBe('-1');
    }

    // One action opens to one block's width.
    draw(STATES.oneAction);
    await swipe(-50);
    expect(offsetOf(STATES.oneAction.testID)).toBe(-size.swipeAction);
  });

  it('a short swipe closes', async () => {
    const testID = STATES.queueItem.testID;
    draw(STATES.queueItem);
    await drag(-60);
    expect(offsetOf(testID)).toBe(-60);
    await release(-60);
    expect(offsetOf(testID)).toBe(0);
    expect(screen.getByTestId(`${testID}-actions`).getAttribute('aria-hidden')).toBe('true');
    expect(screen.queryByTestId(`${testID}-cover`)).toBeNull();

    // A swipe to the right moves nothing.
    await drag(120);
    expect(offsetOf(testID)).toBe(0);
    await release(120);
    expect(offsetOf(testID)).toBe(0);

    // An open row swiped back past half closes.
    await swipe(-150);
    expect(offsetOf(testID)).toBe(-TWO);
    await drag(100);
    expect(offsetOf(testID)).toBe(-TWO + 100);
    await release(100);
    expect(offsetOf(testID)).toBe(0);
  });

  it('a full swipe does not act', async () => {
    const onRemove = vi.fn();
    const onDismiss = vi.fn();
    const testID = STATES.queueItem.testID;
    draw({
      ...STATES.queueItem,
      actions: [
        { ...STATES.queueItem.actions[0], onSelect: onRemove },
        { ...STATES.queueItem.actions[1], onSelect: onDismiss },
      ],
    });
    // The row stops at the blocks, however far the finger goes.
    await drag(-400);
    expect(offsetOf(testID)).toBe(-176);
    await release(-400);
    expect(offsetOf(testID)).toBe(-176);
    // Nothing ran: a swipe uncovers the actions and never chooses one.
    expect(onRemove).not.toHaveBeenCalled();
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it('an action closes then acts', async () => {
    const onRemove = vi.fn();
    const onDismiss = vi.fn();
    const testID = STATES.queueItem.testID;
    draw({
      ...STATES.queueItem,
      actions: [
        { ...STATES.queueItem.actions[0], onSelect: onRemove },
        { ...STATES.queueItem.actions[1], onSelect: onDismiss },
      ],
    });
    await swipe(-100);
    expect(offsetOf(testID)).toBe(-TWO);
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    // The action ran once, and the row is on its way closed.
    expect(onRemove).toHaveBeenCalledTimes(1);
    expect(onDismiss).not.toHaveBeenCalled();
    expect(screen.getByTestId(`${testID}-actions`).getAttribute('aria-hidden')).toBe('true');
    await land();
    expect(offsetOf(testID)).toBe(0);
    expect(onRemove).toHaveBeenCalledTimes(1);
  });

  it('a press on the open row closes it and follows nothing', async () => {
    const testID = STATES.queueItem.testID;
    draw(STATES.queueItem);
    await swipe(-100);
    // Over the open row stands a cover a pointer presses; the keyboard never meets it.
    const cover = screen.getByTestId(`${testID}-cover`);
    expect(cover.getAttribute('aria-label')).toBe('Close');
    expect(cover.getAttribute('tabindex')).toBe('-1');
    expect(cover.closest('a')).toBeNull();
    const followed = vi.fn();
    screen.getByRole('link').addEventListener('click', followed);
    // The click that ends the swipe itself, where a browser sends one, is no press: the row stays.
    fireEvent.click(cover);
    await land();
    expect(offsetOf(testID)).toBe(-TWO);
    // A finger that goes down and comes up without moving the row is one.
    act(() => {
      pan().config.onBegin?.(at(0));
    });
    await answer();
    fireEvent.click(cover);
    await land();
    expect(offsetOf(testID)).toBe(0);
    expect(followed).not.toHaveBeenCalled();
    expect(screen.queryByTestId(`${testID}-cover`)).toBeNull();
    expect(screen.getByTestId(`${testID}-actions`).getAttribute('aria-hidden')).toBe('true');
  });

  it('a browser does not drag the row’s link away', () => {
    draw(STATES.queueItem);
    const link = screen.getByRole('link');
    // A mouse that drags a link starts the browser's own drag, which takes the pointer: refused.
    const started = new Event('dragstart', { bubbles: true, cancelable: true });
    link.dispatchEvent(started);
    expect(started.defaultPrevented).toBe(true);
    // Outside the row a drag is the browser's as ever.
    const elsewhere = new Event('dragstart', { bubbles: true, cancelable: true });
    document.body.dispatchEvent(elsewhere);
    expect(elsewhere.defaultPrevented).toBe(false);
  });

  it('the release of a mouse that slid the row does not follow its link', async () => {
    const testID = STATES.queueItem.testID;
    draw(STATES.queueItem);
    const link = screen.getByRole('link');
    const followed = vi.fn((event: Event) => {
      event.preventDefault();
    });
    link.addEventListener('click', followed);
    /** A click of a pointer, as a browser sends one. */
    const press = (): MouseEvent => {
      const click = new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 });
      link.dispatchEvent(click);
      return click;
    };
    // A browser sends the release that ends a mouse drag to the link the mouse went down on.
    await swipe(-100);
    const release = press();
    expect(followed).not.toHaveBeenCalled();
    expect(release.defaultPrevented).toBe(true);
    expect(offsetOf(testID)).toBe(-TWO);
    // Only that one: once the row is closed again a press on it is a press.
    act(() => {
      pan().config.onBegin?.(at(0));
    });
    await answer();
    fireEvent.click(screen.getByTestId(`${testID}-cover`));
    await land();
    expect(offsetOf(testID)).toBe(0);
    act(() => {
      pan().config.onBegin?.(at(0));
    });
    await answer();
    press();
    expect(followed).toHaveBeenCalledTimes(1);

    // A press of the keyboard is never the end of a drag: it follows the link even right after one.
    await swipe(-60);
    link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 0 }));
    expect(followed).toHaveBeenCalledTimes(2);
  });

  it('a mouse let go off the row takes its press back', () => {
    draw(STATES.queueItem);
    const link = screen.getByRole('link');
    const followed = vi.fn((event: Event) => {
      event.preventDefault();
    });
    link.addEventListener('click', followed);
    // The row is 300 by 64 at the corner of the window.
    const box = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockReturnValue(new DOMRect(0, 0, 300, 64));
    /** A click of a pointer let go at a point of the window. */
    const press = (clientX: number, clientY: number): void => {
      link.dispatchEvent(
        new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1, clientX, clientY }),
      );
    };
    // The row holds the pointer, so a browser sends it the click of a mouse let go anywhere.
    press(40, 140);
    press(340, 30);
    expect(followed).not.toHaveBeenCalled();
    // Let go on the row, it is a press.
    press(40, 30);
    expect(followed).toHaveBeenCalledTimes(1);
    box.mockRestore();
  });

  it('accessibility actions', () => {
    const onRemove = vi.fn();
    const onDismiss = vi.fn();
    draw({
      ...STATES.queueItem,
      actions: [
        { ...STATES.queueItem.actions[0], onSelect: onRemove },
        { ...STATES.queueItem.actions[1], onSelect: onDismiss },
      ],
    });
    const view = actionsView();
    expect(view.accessibilityActions).toEqual([
      { name: 'remove', label: 'Remove' },
      { name: 'dismiss', label: 'Dismiss' },
    ]);
    const dispatch = view.onAccessibilityAction;
    if (typeof dispatch !== 'function') {
      throw new Error('the row takes no action');
    }
    act(() => {
      dispatch({ nativeEvent: { actionName: 'dismiss' } });
    });
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(onRemove).not.toHaveBeenCalled();
    act(() => {
      dispatch({ nativeEvent: { actionName: 'remove' } });
    });
    expect(onRemove).toHaveBeenCalledTimes(1);
    // The row never slid: the action was reached without a swipe.
    expect(offsetOf(STATES.queueItem.testID)).toBe(0);
  });

  it('registry ids', () => {
    draw(STATES.registryIds);
    const blocks = blocksOf(STATES.registryIds.testID);
    expect(blocks.map((block) => block.getAttribute('data-testid'))).toEqual([
      'gallery.admin-action-remove',
      'gallery.admin-action-dismiss',
    ]);
    expect(screen.getByTestId('gallery.admin-action-remove').getAttribute('aria-label')).toBe(
      'Remove',
    );
    expect(screen.queryByTestId('gallery.swipe-row-registry-ids-remove')).toBeNull();
  });

  it('two at most', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const three: SwipeRowProps = {
      ...STATES.queueItem,
      actions: [
        ...STATES.queueItem.actions,
        { id: 'hold', label: 'Hold', emphasis: 'secondary', onSelect: () => undefined },
      ],
    };
    expect(() => draw(three)).toThrow(/two actions at most/);
    errors.mockRestore();
    expect(space.x2).toBeGreaterThan(0);
  });
});
