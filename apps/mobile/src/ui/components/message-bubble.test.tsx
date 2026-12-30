import { LINK_REL } from '@citizenrun/shared';
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { createElement } from 'react';
import type { ReactElement } from 'react';
import { StyleSheet } from 'react-native';
import type * as ReactNative from 'react-native';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { clearOncePerItem, motion } from '@/ui/motion';
import type * as Motion from '@/ui/motion';
import { color, gesture, radius, rule, size, space } from '@/ui/tokens';
import { typography } from '@/ui/typography';

import { MessageBubble, ThreadStamp } from './message-bubble';
import type { MessageBubbleProps } from './message-bubble';
import { GROUND, PREVIEW, STATES, THREAD_STAMP_STATES } from './message-bubble.fixtures';
import { InteractionPreview } from './pressable';
import type { InteractionPreviewState } from './pressable';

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

// The image library draws nothing in jsdom.
vi.mock('expo-image', () => ({
  Image: (props: Record<string, unknown>): ReactElement =>
    createElement('div', { 'data-photo': props['recyclingKey'] }),
}));

// The props each View and each press target receives: the page carries neither a bubble's
// accessibility actions nor a long press.
const drawn = vi.hoisted(() => {
  const state: { views: Record<string, unknown>[]; targets: Record<string, unknown>[] } = {
    views: [],
    targets: [],
  };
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
    Pressable: (props: ReactNative.PressableProps): ReactElement => {
      drawn.targets.push({ ...props });
      return createElement(actual.Pressable, props);
    },
  };
});

// Each call of the rise: whether it plays, how far and for how long. The page does not carry a
// transition's length.
const rise = vi.hoisted(() => {
  const state: { calls: [boolean, number, number][] } = { calls: [] };
  return state;
});

vi.mock('@/ui/motion', async (importOriginal) => {
  const actual = await importOriginal<typeof Motion>();
  return {
    ...actual,
    useRise: (play: boolean, distance: number, durationMs: number) => {
      rise.calls.push([play, distance, durationMs]);
      return actual.useRise(play, distance, durationMs);
    },
  };
});

type StateName = keyof typeof STATES;

const STATE_NAMES = [
  'theirsSent',
  'yoursSent',
  'pending',
  'failed',
  'processing',
  'blocked',
  'removedTheirs',
  'removedYours',
  'collapsed',
  'photoTheirs',
  'photoYours',
  'photoWithText',
  'sharedOffice',
  'sharedWithText',
  'linksClickable',
  'linksClickableYours',
  'linksPlain',
  'longText',
  'enterSent',
  'enterIncoming',
  'withMenu',
] as const;

const ALL: Readonly<Record<StateName, MessageBubbleProps>> = STATES;
const PREVIEWS: Readonly<Partial<Record<StateName, InteractionPreviewState>>> = PREVIEW;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
/** Longer than one frame of the page. */
const A_FRAME_MS = 20;

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/** Renders one bubble, in place of whatever was drawn before, and gives back its one element. */
function draw(
  props: MessageBubbleProps,
  options: RenderWithProvidersOptions = {},
  preview?: InteractionPreviewState,
): HTMLElement {
  cleanup();
  drawn.views = [];
  drawn.targets = [];
  rise.calls = [];
  const bubble = <MessageBubble {...props} />;
  renderWithProviders(
    preview === undefined ? (
      bubble
    ) : (
      <InteractionPreview state={preview}>{bubble}</InteractionPreview>
    ),
    options,
  );
  return screen.getByTestId(props.testID);
}

/** The props of the last View drawn under a testID. */
function viewOf(testID: string): Record<string, unknown> {
  const view = drawn.views.findLast((props) => props.testID === testID);
  if (view === undefined) {
    throw new Error(`no view is drawn as ${testID}`);
  }
  return view;
}

/** The props of the last press target drawn under a testID, or undefined. */
function targetOf(testID: string): Record<string, unknown> | undefined {
  return drawn.targets.findLast((props) => props.testID === testID);
}

/** The colored box the words of a message stand in. */
function boxOf(words: HTMLElement): HTMLElement {
  const box = words.parentElement;
  if (!(box instanceof HTMLElement)) {
    throw new Error('the words stand in no box');
  }
  return box;
}

afterEach(() => {
  vi.useRealTimers();
  clearOncePerItem();
});

describe('MessageBubble', () => {
  it.each([
    ['renders every state', 'light', 1],
    ['renders every state in the dark at large text', 'dark', 1.3],
  ] as const)('%s', (_case, theme, scale) => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const state of STATE_NAMES) {
      clearOncePerItem();
      const fixture = ALL[state];
      const group = draw(fixture, { theme, textScale: scale }, PREVIEWS[state]);
      const name = `${state} ${theme} ${String(scale)}`;
      const yours = fixture.side === 'yours';
      const whole = ['sent', 'pending', 'failed'].includes(fixture.state);
      // The row keeps the gutter at its sides and a step of room under it.
      const row = group.parentElement;
      expect(row?.style.paddingBottom, name).toBe(`${String(space.x2)}px`);
      expect(row?.style.paddingLeft, name).not.toBe('');
      const text = screen.queryByTestId(`${fixture.testID}-text`);
      if (fixture.text === null || !(whole || fixture.state === 'processing')) {
        expect(text, name).toBeNull();
        continue;
      }
      if (text === null) {
        throw new Error(`${name} draws no words`);
      }
      // The words in body, in a bubble with the row's corner and 8 by 12 of padding, never wider
      // than its share of the thread.
      expect(text.textContent, name).toBe(fixture.text);
      expect(text.style.fontFamily, name).toBe(typography.body.style.fontFamily);
      const box = boxOf(text);
      expect(box.style.borderRadius, name).toBe(`${String(radius.row)}px`);
      expect(box.style.paddingTop, name).toBe(`${String(space.x2)}px`);
      expect(box.style.paddingLeft, name).toBe(`${String(space.x3)}px`);
      expect(box.parentElement?.style.maxWidth, name).toBe('78%');
      // Theirs is a raised surface at the start; yours is the brand color at the end.
      expect(box.style.backgroundColor, name).toBe(
        written(yours ? color[theme].brand : color[theme].surface),
      );
      expect(text.style.color, name).toBe(
        written(yours ? color[theme].onBrand : color[theme].text),
      );
      expect(box.style.boxShadow === '', name).toBe(yours);
      expect(box.parentElement?.parentElement?.style.flexDirection, name).toBe(
        yours ? 'row-reverse' : 'row',
      );
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the fixtures hold the twenty-one states and the two stamps', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    for (const state of STATE_NAMES) {
      expect(ALL[state].testID, state).toBe(`gallery.message-bubble-${kebab(state)}`);
      expect(ALL[state].enterKey, state).toBe(`fixture-message-${kebab(state)}`);
    }
    expect(STATES.photoTheirs.photo.height).toBeGreaterThan(STATES.photoTheirs.photo.width);
    expect(STATES.photoYours.photo.height).toBe(STATES.photoYours.photo.width);
    expect(STATES.photoTheirs.photo.url).toMatch(/^data:image\/png;base64,/);
    expect(Array.from(STATES.longText.text)).toHaveLength(2000);
    expect(STATES.linksPlain.linksClickable).toBe(false);
    expect(STATES.enterSent.enter).toBe('sent');
    expect(STATES.enterIncoming.enter).toBe('incoming');
    expect(Object.keys(THREAD_STAMP_STATES)).toEqual(['dayStamp', 'seen']);
    expect(THREAD_STAMP_STATES.dayStamp).toMatchObject({ text: 'Today, 4:12 PM', align: 'center' });
    expect(THREAD_STAMP_STATES.seen).toMatchObject({ text: 'Seen', align: 'end' });
    expect(PREVIEW).toEqual({ withMenu: { hovered: true } });
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const group = draw(fixture);
      // One element, named by the caller's sentence.
      expect(group.getAttribute('role'), state).toBe('group');
      expect(group.getAttribute('aria-label'), state).toBe(fixture.accessibilityLabel);
      expect(viewOf(fixture.testID).accessible, state).toBe(true);
      // Every button says what it does, and every link is named.
      for (const button of within(group).queryAllByRole('button', { hidden: true })) {
        expect(button.getAttribute('aria-label') ?? button.textContent, state).not.toBe('');
      }
      for (const link of within(group).queryAllByRole('link')) {
        expect(link.getAttribute('aria-label'), state).not.toBeNull();
      }
    }
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const group = draw(fixture);
      expect(fixture.testID, state).toMatch(TEST_ID);
      expect(group.getAttribute('data-testid'), state).toBe(fixture.testID);
      for (const control of group.querySelectorAll('a, [role="link"], [role="button"]')) {
        expect(control.getAttribute('data-testid') ?? '', state).toMatch(TEST_ID);
      }
    }
    draw(STATES.failed);
    expect(screen.getByTestId('gallery.message-bubble-failed-retry')).toBeDefined();
    expect(screen.getByTestId('gallery.message-bubble-failed-discard')).toBeDefined();
    draw(STATES.collapsed);
    for (const part of ['show', 'block', 'report']) {
      expect(screen.getByTestId(`gallery.message-bubble-collapsed-${part}`)).toBeDefined();
    }
  });

  it('respects reduced motion', () => {
    vi.useFakeTimers();
    for (const state of ['enterSent', 'enterIncoming'] as const) {
      clearOncePerItem();
      const group = draw(ALL[state], { reducedMotion: true });
      // The one short fade: it comes in from clear, and nothing rises.
      expect(group.style.opacity, state).toBe('0');
      expect(group.style.transform, state).toBe('');
      act(() => {
        vi.advanceTimersByTime(A_FRAME_MS);
      });
      expect(group.style.opacity, state).toBe('1');
      expect(group.style.transform, state).toBe('');
    }
    // A message of the history never moves, with reduced motion or without.
    for (const reducedMotion of [true, false]) {
      const group = draw(STATES.theirsSent, { reducedMotion });
      for (const part of [group, ...group.querySelectorAll<HTMLElement>('*')]) {
        expect(part.style.transform).toBe('');
        expect(part.style.transition).toBe('');
      }
    }
  });

  it('enter plays once', () => {
    vi.useFakeTimers();
    clearOncePerItem();
    const sent = draw(STATES.enterSent);
    // The first frame is the start of the rise: clear, 12 points low, on its way over 180 ms.
    expect(sent.style.opacity).toBe('0');
    expect(sent.style.transform).toBe(`translateY(${String(motion.distance.riseSent)}px)`);
    expect(rise.calls.some(([play]) => play)).toBe(false);
    act(() => {
      vi.advanceTimersByTime(A_FRAME_MS);
    });
    expect(sent.style.opacity).toBe('1');
    expect(sent.style.transform).toBe('translateY(0px)');
    // The rise plays: 12 points over 180 ms.
    expect(rise.calls.at(-1)).toEqual([true, motion.distance.riseSent, motion.duration.rise]);

    // The same message drawn again, as a cell scrolled away and back draws it, is still.
    const again = draw(STATES.enterSent);
    expect(again.style.opacity).toBe('');
    expect(again.style.transform).toBe('');
    expect(again.style.transition).toBe('');
    act(() => {
      vi.advanceTimersByTime(A_FRAME_MS);
    });
    expect(again.style.opacity).toBe('');
    expect(rise.calls.some(([play]) => play)).toBe(false);

    // An incoming message rises 8 points over 120 ms.
    const incoming = draw(STATES.enterIncoming);
    expect(incoming.style.transform).toBe(`translateY(${String(motion.distance.riseIncoming)}px)`);
    act(() => {
      vi.advanceTimersByTime(A_FRAME_MS);
    });
    expect(rise.calls.at(-1)).toEqual([true, motion.distance.riseIncoming, motion.duration.fade]);

    // The history never plays, whatever its key.
    clearOncePerItem();
    const history = draw({ ...STATES.enterSent, enter: null });
    expect(history.style.opacity).toBe('');
    expect(history.style.transform).toBe('');
    act(() => {
      vi.advanceTimersByTime(A_FRAME_MS);
    });
    expect(rise.calls.some(([play]) => play)).toBe(false);
    // And it leaves the message free to rise when it does arrive.
    expect(draw(STATES.enterSent).style.opacity).toBe('0');
  });

  it('failed actions', () => {
    const onRetry = vi.fn();
    const onDiscard = vi.fn();
    const group = draw({ ...STATES.failed, onRetry, onDiscard });
    // The words are unchanged; under them the warning icon and the reason, in the danger color.
    expect(screen.getByTestId('gallery.message-bubble-failed-text').textContent).toBe(
      STATES.failed.text,
    );
    const reason = within(group).getByText('Not sent. Check your connection.');
    expect(reason.style.fontFamily).toBe(typography.caption.style.fontFamily);
    expect(reason.style.color).toBe(written(color.light.danger));
    expect(reason.parentElement?.parentElement?.querySelectorAll('svg')).toHaveLength(1);
    // Retry and Discard, small, 8 apart.
    const retry = screen.getByRole('button', { name: 'Retry' });
    const discard = screen.getByRole('button', { name: 'Discard' });
    expect(retry.getAttribute('data-testid')).toBe('gallery.message-bubble-failed-retry');
    expect(discard.getAttribute('data-testid')).toBe('gallery.message-bubble-failed-discard');
    fireEvent.click(retry);
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(onDiscard).not.toHaveBeenCalled();
    fireEvent.click(discard);
    expect(onDiscard).toHaveBeenCalledTimes(1);
    // A message that went through draws neither.
    draw(STATES.yoursSent);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('collapsed actions', () => {
    const onReveal = vi.fn();
    const onBlock = vi.fn();
    const onReport = vi.fn();
    const group = draw({ ...STATES.collapsed, onReveal, onBlock, onReport });
    // The sentence, quiet, in a bubble of theirs; the message's own words are not drawn.
    const sentence = within(group).getByText('Hidden message');
    expect(sentence.style.color).toBe(written(color.light.textSecondary));
    expect(boxOf(sentence).style.backgroundColor).toBe(written(color.light.surface));
    expect(screen.queryByText(STATES.collapsed.text)).toBeNull();
    expect(screen.queryByTestId('gallery.message-bubble-collapsed-text')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show' }));
    expect(onReveal).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Block' }));
    expect(onBlock).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Report' }));
    expect(onReport).toHaveBeenCalledTimes(1);
    expect(onReveal).toHaveBeenCalledTimes(1);
  });

  it('pending says Sending', () => {
    const group = draw(STATES.pending);
    const sending = within(group).getByText('Sending');
    expect(sending.style.fontFamily).toBe(typography.meta.style.fontFamily);
    expect(sending.style.color).toBe(written(color.light.textSecondary));
    // The bubble is at full strength the moment it is sent.
    const box = boxOf(screen.getByTestId('gallery.message-bubble-pending-text'));
    expect(box.style.opacity).toBe('');
    expect(box.style.backgroundColor).toBe(written(color.light.brand));
    expect(within(draw(STATES.yoursSent)).queryByText('Sending')).toBeNull();
  });

  it('processing says Processing', () => {
    const group = draw(STATES.processing);
    // A skeleton in the photo's place, with the word under it, and no photo yet.
    expect(within(group).getByRole('progressbar')).toBeDefined();
    const words = within(group).getByText('Processing');
    expect(words.style.fontFamily).toBe(typography.caption.style.fontFamily);
    expect(group.querySelector('[data-photo]')).toBeNull();
    // Words sent with the photo are a bubble under the skeleton.
    const withText = draw({ ...STATES.processing, text: 'The line at the clerk.' });
    const text = screen.getByTestId('gallery.message-bubble-processing-text');
    expect(text.textContent).toBe('The line at the clerk.');
    expect(
      within(withText).getByRole('progressbar').compareDocumentPosition(text) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('blocked shows only its sentence', () => {
    for (const theme of ['light', 'dark'] as const) {
      const group = draw(
        { ...STATES.blocked, text: 'Never drawn', photo: STATES.photoYours.photo },
        { theme },
      );
      expect(group.textContent, theme).toBe('This photo could not be sent.');
      const sentence = within(group).getByText('This photo could not be sent.');
      expect(sentence.style.fontFamily, theme).toBe(typography.caption.style.fontFamily);
      // A well block at the control radius.
      const block = boxOf(sentence);
      expect(block.style.backgroundColor, theme).toBe(written(color[theme].well));
      expect(block.style.borderRadius, theme).toBe(`${String(radius.control)}px`);
      expect(group.querySelectorAll('[role="button"], a')).toHaveLength(0);
      expect(screen.queryByTestId('gallery.message-bubble-blocked-photo')).toBeNull();
    }
  });

  it('removed shows only its sentence', () => {
    for (const state of ['removedTheirs', 'removedYours'] as const) {
      const fixture = ALL[state];
      const group = draw({ ...fixture, text: 'Never drawn', photo: STATES.photoYours.photo });
      expect(group.textContent, state).toBe('Message removed');
      const sentence = within(group).getByText('Message removed');
      expect(sentence.style.color, state).toBe(written(color.light.textSecondary));
      // An outline and no fill.
      const outline = boxOf(sentence);
      expect(outline.style.borderWidth, state).toBe(`${String(rule.hairline)}px`);
      expect(outline.style.borderColor, state).toBe(written(color.light.ruleSoft));
      expect(outline.style.backgroundColor, state).toBe('');
      expect(outline.style.boxShadow, state).toBe('');
      expect(screen.queryByTestId(`${fixture.testID}-photo`), state).toBeNull();
    }
  });

  it('links clickable or plain', () => {
    const clickable = draw(STATES.linksClickable);
    // One link for the https address, and none for the http one, which stays text.
    const links = within(clickable).getAllByRole('link');
    expect(links).toHaveLength(1);
    expect(links[0]?.getAttribute('href')).toBe('https://example.test/filing');
    expect(links[0]?.textContent).toBe('https://example.test/filing');
    // A link a person wrote says so on the web.
    expect(links[0]?.getAttribute('rel')).toBe(LINK_REL);
    expect(links[0]?.getAttribute('target')).toBe('_blank');
    expect(clickable.textContent).toContain('http://example.test/old');
    expect(clickable.querySelectorAll('a')).toHaveLength(1);

    // Inside a request nothing can be pressed: the whole text is plain.
    const plain = draw(STATES.linksPlain);
    expect(within(plain).queryAllByRole('link')).toHaveLength(0);
    expect(plain.querySelectorAll('a, [href]')).toHaveLength(0);
    expect(screen.getByTestId('gallery.message-bubble-links-plain-text').textContent).toBe(
      STATES.linksPlain.text,
    );
  });

  it('inverse links in yours', () => {
    for (const theme of ['light', 'dark'] as const) {
      const yours = within(draw(STATES.linksClickableYours, { theme })).getByRole('link');
      expect(yours.style.textDecorationColor, theme).toBe(written(color[theme].onBrand));
      expect(yours.style.color, theme).toBe(written(color[theme].onBrand));
      const theirs = within(draw(STATES.linksClickable, { theme })).getByRole('link');
      expect(theirs.style.textDecorationColor, theme).toBe(written(color[theme].linkText));
    }
  });

  it('photo keeps its shape', () => {
    const shapeOf = (props: MessageBubbleProps): ReactNative.ViewStyle => {
      draw(props);
      const style = StyleSheet.flatten(
        viewOf(`${props.testID}-photo`).style as ReactNative.StyleProp<ReactNative.ViewStyle>,
      );
      if (style === null || style === undefined) {
        throw new Error('the photo has no box');
      }
      return style;
    };
    // Every photo stands in its own shape; one whose size nobody says is square.
    expect(shapeOf(STATES.photoTheirs).aspectRatio).toBe(4 / 5);
    expect(shapeOf(STATES.photoYours).aspectRatio).toBe(1);
    const photo = STATES.photoTheirs.photo;
    expect(
      shapeOf({ ...STATES.photoTheirs, photo: { ...photo, width: 1350, height: 1080 } })
        .aspectRatio,
    ).toBe(1350 / 1080);
    // One nobody could recognize, being so narrow or so flat, is cut.
    for (const [width, height, ratio] of [
      [100, 2_000, 9 / 20],
      [4_000, 100, 3],
    ] as const) {
      expect(
        shapeOf({ ...STATES.photoTheirs, photo: { ...photo, width, height } }).aspectRatio,
      ).toBe(ratio);
    }
    expect(
      shapeOf({ ...STATES.photoTheirs, photo: { ...photo, width: null, height: null } })
        .aspectRatio,
    ).toBe(1);
    // Square corners, a soft keyline, and never inside a colored bubble.
    const shape = shapeOf(STATES.photoWithText);
    expect(shape.borderRadius).toBe(radius.none);
    expect(shape.borderWidth).toBe(rule.hairline);
    expect(shape.borderColor).toBe(color.light.ruleSoft);
    expect(shape.opacity).toBeUndefined();
    const box = screen.getByTestId('gallery.message-bubble-photo-with-text-photo');
    expect(box.parentElement?.style.width).toBe('78%');
    // The words sent with it are a bubble under it, and nothing is drawn over the photo.
    const text = screen.getByTestId('gallery.message-bubble-photo-with-text-text');
    expect(box.contains(text)).toBe(false);
    expect(box.compareDocumentPosition(text) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(box.textContent).toBe('');
  });

  it('a shared item takes its share of the thread', () => {
    const group = draw(STATES.sharedWithText);
    const card = screen.getByTestId('gallery.message-bubble-shared-with-text-card');
    expect(card.getAttribute('role')).toBe('link');
    expect(card.parentElement?.style.maxWidth).toBe('86%');
    // Its words are a bubble under it.
    const text = screen.getByTestId('gallery.message-bubble-shared-with-text-text');
    expect(card.compareDocumentPosition(text) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(group.contains(card)).toBe(true);
  });

  it('accessibility actions', () => {
    const onRetry = vi.fn();
    const onDiscard = vi.fn();
    const onOpenMenu = vi.fn();
    const group = draw({ ...STATES.failed, onRetry, onDiscard, onOpenMenu });
    expect(group.getAttribute('aria-label')).toBe(STATES.failed.accessibilityLabel);
    const view = viewOf(STATES.failed.testID);
    expect(view.accessibilityActions).toEqual([
      { name: 'retry', label: 'Retry' },
      { name: 'discard', label: 'Discard' },
      { name: 'menu', label: 'More actions' },
    ]);
    const dispatch = view.onAccessibilityAction;
    if (typeof dispatch !== 'function') {
      throw new Error('the bubble takes no action');
    }
    act(() => {
      dispatch({ nativeEvent: { actionName: 'retry' } });
    });
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(onDiscard).not.toHaveBeenCalled();
    act(() => {
      dispatch({ nativeEvent: { actionName: 'menu' } });
    });
    expect(onOpenMenu).toHaveBeenCalledTimes(1);

    // What can be pressed inside of it is one of its actions too.
    const run = vi.fn();
    draw({ ...STATES.theirsSent, inside: [{ name: 'author', label: 'View profile', run }] });
    const inner = viewOf(STATES.theirsSent.testID);
    const press = inner.onAccessibilityAction;
    if (typeof press !== 'function') throw new Error('the bubble takes no action');
    expect(inner.accessibilityActions).toEqual([{ name: 'author', label: 'View profile' }]);
    act(() => {
      press({ nativeEvent: { actionName: 'author' } });
    });
    expect(run).toHaveBeenCalledTimes(1);

    // Only what the bubble can do.
    draw(STATES.collapsed);
    expect(viewOf(STATES.collapsed.testID).accessibilityActions).toEqual([
      { name: 'show', label: 'Show' },
      { name: 'block', label: 'Block' },
      { name: 'report', label: 'Report' },
    ]);
    draw(STATES.theirsSent);
    expect(viewOf(STATES.theirsSent.testID).accessibilityActions).toBeUndefined();
    expect(viewOf(STATES.theirsSent.testID).onAccessibilityAction).toBeUndefined();
  });

  it('menu button', () => {
    const onOpenMenu = vi.fn();
    const fixture = { ...STATES.withMenu, onOpenMenu };
    draw(fixture);
    // A long press on the bubble opens the menu, after the long press's own wait.
    const hold = targetOf(`${fixture.testID}-hold`);
    expect(hold?.delayLongPress).toBe(gesture.longPressMs);
    const longPress = hold?.onLongPress;
    if (typeof longPress !== 'function') {
      throw new Error('the bubble takes no long press');
    }
    // The press target hands its handler the event of the long press: the caller is given none.
    act(() => {
      longPress({ nativeEvent: { pageX: 1, pageY: 1 } });
    });
    expect(onOpenMenu.mock.calls).toEqual([[]]);
    // The surface that takes it is no button and no Tab stop.
    const surface = screen.getByTestId(`${fixture.testID}-hold`);
    expect(surface.getAttribute('role')).toBeNull();
    expect(surface.getAttribute('tabindex')).toBe('-1');

    // The more button is always there for the keyboard, and drawn only under a pointer or with
    // the keyboard on it: a swap of its opacity, with no transition.
    const more = screen.getByTestId(`${fixture.testID}-more`);
    expect(more.getAttribute('role')).toBe('button');
    expect(more.getAttribute('aria-label')).toBe('More actions');
    expect(more.getAttribute('tabindex')).not.toBe('-1');
    const shown = (): HTMLElement | null => more.closest<HTMLElement>('[style*="opacity"]');
    expect(shown()?.style.opacity).toBe('0');
    expect(shown()?.style.transition).toBe('');
    act(() => {
      more.focus();
    });
    expect(shown()?.style.opacity).toBe('1');
    act(() => {
      more.blur();
    });
    expect(shown()?.style.opacity).toBe('0');
    fireEvent.click(more);
    expect(onOpenMenu).toHaveBeenCalledTimes(2);

    // Under a pointer it shows.
    draw(fixture, {}, { hovered: true });
    expect(
      screen.getByTestId(`${fixture.testID}-more`).closest<HTMLElement>('[style*="opacity"]')?.style
        .opacity,
    ).toBe('1');

    // A shared item's card takes the long press too, and without a menu there is nothing to hold.
    draw({ ...STATES.sharedOffice, onOpenMenu });
    onOpenMenu.mockClear();
    const cardLongPress = targetOf('gallery.message-bubble-shared-office-card')?.onLongPress;
    if (typeof cardLongPress !== 'function') {
      throw new Error('the shared card takes no long press');
    }
    act(() => {
      cardLongPress({ nativeEvent: { pageX: 1, pageY: 1 } });
    });
    expect(onOpenMenu.mock.calls).toEqual([[]]);
    draw(STATES.theirsSent);
    expect(screen.queryByTestId('gallery.message-bubble-theirs-sent-more')).toBeNull();
    expect(targetOf('gallery.message-bubble-theirs-sent-hold')).toBeUndefined();
    draw(STATES.sharedOffice);
    expect(targetOf('gallery.message-bubble-shared-office-card')?.onLongPress).toBeUndefined();
  });

  it('names its author with the way to the profile, or without one', () => {
    draw({ ...STATES.theirsSent, author: { name: 'Morgan Vale', href: '/u/morgan.vale' } });
    expect(screen.getByRole('link', { name: 'Morgan Vale' }).getAttribute('href')).toBe(
      '/u/morgan.vale',
    );
    draw({ ...STATES.theirsSent, author: { name: 'Deleted account', href: null } });
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByText('Deleted account')).toBeTruthy();
  });

  it('holds what it answers over its words, as a way there where there is one', () => {
    const onPress = vi.fn();
    const { testID } = STATES.theirsSent;
    draw({
      ...STATES.theirsSent,
      quote: { author: 'Lee Fixture', text: 'Is it at seven?', onPress },
    });
    const quoted = screen.getByRole('button', { name: 'Lee Fixture. Is it at seven?' });
    // The shown words are the words of the name, each apart, so voice control finds the button.
    expect(quoted.textContent).toBe('Lee Fixture Is it at seven?');
    fireEvent.click(quoted);
    expect(onPress).toHaveBeenCalledTimes(1);
    draw({
      ...STATES.theirsSent,
      quote: { author: null, text: 'This message is not available.', onPress: null },
    });
    expect(screen.getByTestId(`${testID}-quote`).textContent).toBe(
      'This message is not available.',
    );
    expect(screen.queryByRole('button', { name: 'This message is not available.' })).toBeNull();
  });

  it('thread stamp', () => {
    for (const theme of ['light', 'dark'] as const) {
      cleanup();
      renderWithProviders(<ThreadStamp {...THREAD_STAMP_STATES.dayStamp} />, { theme });
      const day = screen.getByTestId('gallery.thread-stamp-day-stamp');
      expect(day.textContent).toBe('Today, 4:12 PM');
      expect(day.style.fontFamily).toBe(typography.meta.style.fontFamily);
      expect(day.style.color, theme).toBe(written(color[theme].textSecondary));
      expect(day.style.textAlign).toBe('center');
      expect(day.parentElement?.style.paddingTop).toBe(`${String(space.x2)}px`);
      expect(day.parentElement?.style.paddingBottom).toBe(`${String(space.x2)}px`);
    }
    cleanup();
    renderWithProviders(<ThreadStamp {...THREAD_STAMP_STATES.seen} />);
    const seen = screen.getByTestId('gallery.thread-stamp-seen');
    expect(seen.textContent).toBe('Seen');
    expect(seen.style.textAlign).toBe('right');
    // Without an id the stamp is its words alone.
    cleanup();
    renderWithProviders(<ThreadStamp text="Yesterday, 9:05 AM" align="center" />);
    expect(screen.getByText('Yesterday, 9:05 AM').getAttribute('data-testid')).toBeNull();
    expect(size.bubbleMaxShare).toBe(0.78);
    expect(size.shareCardMaxShare).toBe(0.86);
  });
});
