import {
  act,
  cleanup,
  createEvent,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { createElement } from 'react';
import type { ReactElement } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import * as fixtures from '@/features/post/view-models/create.fixtures';
import type { PostStudio, PostStudioViewModel } from '@/features/post/view-models/create.types';
import { markNavigationReady, resetNavigationState } from '@/lib/navigation';
import { NowOverrideContext } from '@/lib/now';
import { linksFake } from '@/test/platform/links';
import { videoFake } from '@/test/platform/video';
import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { resetRouterMock } from '@/test/router-mock';
import { ToastHost } from '@/ui/components/toast';
import { rule, size, space } from '@/ui/tokens';

import { CreateScreenView } from './create-screen';
import { StudioFailed, StudioWaiting } from '../components/studio-arrival';
import { loadStudio } from '../components/studio-loader';

// The image library does not load in this environment: this stands in for the view a photo is
// drawn with.
vi.mock('expo-image', () => ({
  Image: (props: Record<string, unknown>): ReactElement =>
    createElement('div', { 'data-photo': props['recyclingKey'] }),
}));

// The screen frame asks the router whether it is in front.
vi.mock('expo-router', async () => {
  const { routerModule } = await import('@/test/router-mock');
  const { TestLink, useTestIsFocused, useTestNavigation } = await import('@/test/router');
  return {
    ...routerModule,
    Link: TestLink,
    useIsFocused: useTestIsFocused,
    useNavigation: useTestNavigation,
  };
});

// react-native-safe-area-context 5.11.1 names its CommonJS build as `main`. The test resolver picks
// that build, and it loads the phone's React Native; the module build is the one that runs on the web:
// https://github.com/AppAndFlow/react-native-safe-area-context/blob/v5.11.1/package.json
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
// A drawing of the app loads no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

const FIXTURES: Readonly<Record<string, PostStudioViewModel>> = fixtures;
const NAMES = Object.keys(FIXTURES);
/** Noon on Sunday, November 15 in New York: the time the fixtures are written for. */
const NOW = new Date('2026-11-15T17:00:00.000Z');
const COMPACT = [430, 932] as const;
const MEDIUM = [820, 1180] as const;
const EXPANDED = [1440, 900] as const;
/** The screen's own ids, the shell's, and the toast's. */
const TEST_ID = /^(?:post|shell|toast)\.?[a-z0-9-]*$/u;
/** A catalog key that reached the screen untranslated. */
const KEY = /\b(?:post|common|errors|office|cards):[a-z]/u;
const FOLLOWING = Node.DOCUMENT_POSITION_FOLLOWING;

const BY_NAME: Readonly<Record<keyof typeof fixtures, PostStudioViewModel>> = fixtures;

function fixture(name: keyof typeof fixtures): PostStudioViewModel {
  return BY_NAME[name];
}

/** A fixture with something of its studio replaced. */
function withStudio(name: keyof typeof fixtures, over: Partial<PostStudio>): PostStudioViewModel {
  const vm = fixture(name);
  return { ...vm, studio: { ...vm.studio, ...over } };
}

/** The screen from one view-model, as it is handed to the page. */
function screenOf(vm: PostStudioViewModel): ReactElement {
  return (
    <NowOverrideContext.Provider value={NOW}>
      <ToastHost>
        <CreateScreenView vm={vm} />
      </ToastHost>
    </NowOverrideContext.Provider>
  );
}

type Drawn = { root: HTMLElement; redraw: (vm: PostStudioViewModel) => void };

/** Renders the screen from one view-model, in place of whatever was drawn before. */
async function draw(
  vm: PostStudioViewModel,
  options: RenderWithProvidersOptions = {},
  viewport: readonly [number, number] = vm.presentation === 'dialog' ? EXPANDED : COMPACT,
): Promise<Drawn> {
  cleanup();
  setViewport(viewport[0], viewport[1]);
  const view = renderWithProviders(screenOf(vm), options);
  // A busy machine may take more than the usual second to draw it.
  await screen.findByTestId('post.studio', {}, { timeout: 4000 });
  return {
    root: screen.getByTestId(vm.presentation === 'dialog' ? 'post.create-dialog' : 'post.create'),
    redraw: (next) => {
      view.rerender(screenOf(next));
    },
  };
}

/** What a screen reader calls an element: its label, or the words in it. */
function nameOf(element: Element): string {
  return (element.getAttribute('aria-label') ?? element.textContent).trim();
}

/** Every control drawn, in the screen and in what stands over it. */
function controls(): HTMLElement[] {
  return ['button', 'link', 'checkbox', 'radio', 'textbox', 'searchbox', 'slider', 'tab'].flatMap(
    (role) => screen.queryAllByRole(role),
  );
}

/** A press and release of Escape, as a key press sends them to the page. */
function pressEscape(target: Element | Document = document): void {
  fireEvent.keyDown(target, { key: 'Escape' });
  fireEvent.keyUp(target, { key: 'Escape' });
}

// The studio arrives on demand: loaded first, every case draws it at once.
beforeAll(async () => {
  await loadStudio();
}, 60_000);

beforeEach(() => {
  markNavigationReady();
  videoFake.reset();
});

afterEach(() => {
  resetRouterMock();
  resetNavigationState();
});

/** The roles of everything a person can press, tick, choose, slide or type in. */
const CONTROL_ROLES = [
  'button',
  'link',
  'checkbox',
  'radio',
  'switch',
  'textbox',
  'tab',
  'slider',
] as const;

/** Every control on the page has a name a screen reader says. */
function expectNamedControls(said: string): void {
  for (const role of CONTROL_ROLES) {
    expect(
      screen.queryAllByRole(role, { name: /\S/u }),
      `${said}: a ${role} with no name`,
    ).toHaveLength(screen.queryAllByRole(role).length);
  }
}

describe('CreateScreenView', () => {
  it('the fixtures cover the three stages in both forms', () => {
    const stages = new Set(
      Object.values(FIXTURES).map((vm) => `${vm.presentation} ${vm.studio.stage}`),
    );
    expect([...stages].sort()).toEqual([
      'dialog details',
      'dialog start',
      'screen details',
      'screen edit',
      'screen start',
    ]);
  });

  it('the words of a starter are never broken, and stay inside their tile', async () => {
    await draw(fixture('createStart'), {}, COMPACT);
    const whole = [
      'Big news',
      'Vote Tuesday',
      'SHOW UP',
      'A thought',
      'note to self',
      'thank you!',
    ];
    for (const [index, words] of whole.entries()) {
      const tile = screen.getByTestId(`post.starter-${String(index + 1)}`);
      // The picture lies under the button and never in it; the name says its words.
      const picture = tile.parentElement?.parentElement;
      const lines = [...(picture?.querySelectorAll('text') ?? [])].map((line) =>
        line.textContent.trim(),
      );
      expect(lines.join(' ')).toBe(words);
      expect(nameOf(tile)).toContain(words);
    }
  });

  it.each([
    ['createStartDialog', 'post.close'],
    ['createDialogDetails', 'post.back'],
    ['createDialogDetails', 'post.close'],
    ['createDetails', 'post.back'],
  ] as const)(
    '%s has its way out while the studio loads and when it cannot be fetched',
    (name, wayOut) => {
      const onWayOut = vi.fn();
      const onRetry = vi.fn();
      const handler = wayOut === 'post.close' ? 'onLeave' : 'onBack';
      const vm = { ...fixture(name), [handler]: onWayOut };
      const [width, height] = vm.presentation === 'dialog' ? EXPANDED : COMPACT;
      setViewport(width, height);

      const waiting = renderWithProviders(<StudioWaiting vm={vm} />);
      expect(screen.getAllByRole('progressbar')).toHaveLength(1);
      fireEvent.click(screen.getByTestId(wayOut));
      expect(onWayOut).toHaveBeenCalledTimes(1);
      waiting.unmount();

      renderWithProviders(<StudioFailed vm={vm} onRetry={onRetry} />);
      expect(screen.queryByRole('progressbar')).toBeNull();
      fireEvent.click(screen.getByTestId(wayOut));
      expect(onWayOut).toHaveBeenCalledTimes(2);
      fireEvent.click(screen.getByTestId('post.studio-retry'));
      expect(onRetry).toHaveBeenCalledTimes(1);
    },
  );

  it('the name of every control holds the words in it, in every state', async () => {
    const plain = (text: string): string =>
      text
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim();
    // A word that is faded out, as the other half of a crossfade is, is not shown.
    const shownIn = (element: Element): string =>
      getComputedStyle(element).opacity === '0'
        ? ''
        : [...element.childNodes]
            .map((node) => (node instanceof Element ? shownIn(node) : (node.textContent ?? '')))
            .join('');
    for (const [name, vm] of Object.entries(BY_NAME)) {
      await draw(vm);
      for (const control of controls()) {
        const label = control.getAttribute('aria-label');
        if (label === null || control.matches('input, textarea')) continue;
        // One letter alone is a drawing: what the words look like on a plate.
        const shown = plain(shownIn(control));
        if (shown.length < 2) continue;
        expect(plain(label), `${name}: ${label}`).toContain(shown);
      }
    }
  });

  it('the strip is a list whose every slide, and the way to add one, is an item', async () => {
    await draw(fixture('createPhotoMany'));
    const strip = screen.getByRole('list', { name: 'Slides' });
    expect(strip.children.length).toBeGreaterThan(1);
    for (const item of strip.children) {
      expect(item.getAttribute('role') ?? item.tagName.toLowerCase()).toMatch(/^(listitem|li)$/);
    }
  });

  it('the slide of the details stands where it stood while it was made, with its dots under it', async () => {
    await draw(fixture('createDialogDetails'), {}, EXPANDED);
    const dots = screen.getByTestId('post.details-preview-dots').parentElement;
    const slide = dots?.previousElementSibling;
    expect(dots?.style.position).toBe('absolute');
    expect(Number.parseFloat(dots?.style.top ?? '')).toBe(
      Number.parseFloat((slide as HTMLElement).style.height) + space.x3,
    );
  });

  it('the slides of the details show the focus of the keyboard inside their edge', async () => {
    await draw(fixture('createDialogDetails'), {}, EXPANDED);
    const slides = screen.getByTestId('post.details-preview-slides');
    const line = (): HTMLElement | null =>
      screen.queryByTestId('post.details-preview-slides-focus-ring');
    expect(line()).toBeNull();
    act(() => {
      slides.focus();
    });
    expect(line()?.style.borderTopWidth).toBe(`${String(rule.focus)}px`);
    expect(line()?.style.marginTop).toBe(`${String(rule.focusGap)}px`);
    act(() => {
      slides.blur();
    });
    expect(line()).toBeNull();
  });

  it('in the pane beside a slide the way out of a failure goes under its sentence', async () => {
    const row = (): string | undefined =>
      screen.getByTestId('post.failure-settings').closest<HTMLElement>('[role="alert"]')?.style
        .flexDirection;
    await draw({ ...fixture('createFailedPhotosBlocked'), presentation: 'dialog' }, {}, EXPANDED);
    expect(row()).not.toBe('row');
  });

  it('on a phone the slide runs from edge to edge, under a title of the size of every bar', async () => {
    await draw(fixture('createTextSelected'), {}, COMPACT);
    let box: HTMLElement | null = screen.getByTestId('post.canvas');
    while (box !== null && box.dataset['testid'] !== 'post.create') {
      expect(box.style.paddingLeft).toBe('');
      expect(box.style.paddingRight).toBe('');
      box = box.parentElement;
    }
    expect(screen.getByRole('heading', { level: 1, name: 'New post' }).style.fontSize).toBe('16px');
  });

  it.each(NAMES)('renders %s', async (name) => {
    const vm = FIXTURES[name];
    if (vm === undefined) throw new Error(`no fixture ${name}`);
    const errors = vi.spyOn(console, 'error');
    for (const [form, viewport] of [
      ['screen', COMPACT],
      ['dialog', MEDIUM],
      ['dialog', EXPANDED],
    ] as const) {
      const { root } = await draw({ ...vm, presentation: form }, {}, viewport);
      const where = `${name} ${String(viewport[0])}`;
      const words = document.body.textContent;
      // Every word comes from the catalog: no key and no unfilled slot reaches the screen.
      expect(words, where).not.toContain('{{');
      expect(words, where).not.toMatch(KEY);
      expect(screen.getAllByRole('heading', { name: 'New post' }), where).toHaveLength(1);
      if (form === 'dialog') {
        expect(root.getAttribute('role'), where).toBe('dialog');
        expect(root.getAttribute('aria-label'), where).toBe('New post');
      }
      // Every control has a role, a name and an id a test can find it by.
      expectNamedControls(where);
      const drawn = controls();
      expect(drawn.length, where).toBeGreaterThan(0);
      for (const control of drawn) {
        expect(nameOf(control), `${where}: ${String(control.dataset['testid'])}`).not.toBe('');
        expect(control.getAttribute('data-testid') ?? '', `${where}: ${nameOf(control)}`).toMatch(
          TEST_ID,
        );
      }
      // Each stage draws its own parts and none of another's.
      const { stage } = vm.studio;
      expect(screen.queryByTestId('post.start-card') !== null, where).toBe(stage === 'start');
      expect(screen.queryByTestId('post.canvas') !== null, where).toBe(stage === 'edit');
      expect(screen.queryByTestId('post.caption-field') !== null, where).toBe(stage === 'details');
    }
    cleanup();
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it('begins with photos or with words', async () => {
    const onChoose = vi.fn();
    const onStartText = vi.fn();
    for (const name of ['createStart', 'createStartDialog'] as const) {
      const vm = withStudio(name, { onStartText });
      await draw({ ...vm, onChoose });
      fireEvent.click(screen.getByTestId('post.file-input'));
      expect(onChoose, name).toHaveBeenCalledTimes(1);
      onChoose.mockClear();
      fireEvent.click(screen.getByTestId('post.starter-1'));
      expect(onStartText, name).toHaveBeenCalledTimes(1);
      onStartText.mockClear();
      expect(screen.queryByTestId('post.crop-confirm'), name).toBeNull();
      expect(screen.queryByTestId('post.submit'), name).toBeNull();
    }
  });

  it('the camera is offered only where the device has one', async () => {
    const onCapture = vi.fn();
    await draw({ ...fixture('createStart'), onCapture });
    fireEvent.click(screen.getByTestId('post.capture'));
    expect(onCapture).toHaveBeenLastCalledWith('photo');
    fireEvent.click(screen.getByRole('button', { name: 'Take a video' }));
    expect(onCapture).toHaveBeenLastCalledWith('video');

    await draw({ ...fixture('createStart'), capabilities: { capture: false, drop: false } });
    expect(screen.queryByTestId('post.capture')).toBeNull();
    expect(screen.queryByTestId('post.capture-video')).toBeNull();
  });

  it('a file held over the page says that it can be dropped', async () => {
    await draw(fixture('createStartDialog'));
    expect(screen.queryByTestId('post.drop-overlay')).toBeNull();
    await draw(fixture('createStartDragging'));
    expect(screen.getByTestId('post.drop-overlay').textContent).toBe('Drop to add');
  });

  it('a paused switch is told in a banner and closes the ways in', async () => {
    const onChoose = vi.fn();
    const onStartText = vi.fn();
    await draw({ ...withStudio('createPaused', { onStartText }), onChoose });
    const banner = screen.getByTestId('post.paused-banner');
    expect(banner.getAttribute('role')).toBe('status');
    expect(banner.textContent).toBe('Posting is paused for maintenance.');
    const choose = screen.getByTestId('post.file-input');
    expect(nameOf(choose)).toBe('Posting is paused');
    expect(choose.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(choose);
    fireEvent.click(screen.getByTestId('post.starter-1'));
    expect(onChoose).not.toHaveBeenCalled();
    expect(onStartText).not.toHaveBeenCalled();
    expect(screen.queryByTestId('post.capture')).toBeNull();
  });

  it('paused web video is said once and choosing stays open', async () => {
    const onChoose = vi.fn();
    await draw({ ...fixture('createWebVideoPaused'), onChoose });
    const words = screen.getByTestId('post.paused-banner').textContent;
    expect(words).not.toBe('');
    expect(screen.queryByTestId('post.failure')).toBeNull();
    expect(document.body.textContent.split(words)).toHaveLength(2);
    fireEvent.click(screen.getByTestId('post.file-input'));
    expect(onChoose).toHaveBeenCalledTimes(1);
  });

  it('the header and its way back come before the slide, at every width', async () => {
    for (const [form, viewport] of [
      ['screen', COMPACT],
      ['dialog', MEDIUM],
      ['dialog', EXPANDED],
    ] as const) {
      const onBack = vi.fn();
      const onNext = vi.fn();
      const vm = { ...fixture('createTextIdle'), presentation: form, onBack, onNext };
      await draw(vm, {}, viewport);
      const back = screen.getByTestId('post.back');
      const canvas = screen.getByTestId('post.canvas');
      expect(back.compareDocumentPosition(canvas) & FOLLOWING).toBe(FOLLOWING);
      fireEvent.click(back);
      expect(onBack).toHaveBeenCalledTimes(1);
      fireEvent.click(screen.getByTestId('post.crop-confirm'));
      expect(onNext).toHaveBeenCalledTimes(1);
    }
  });

  it.each([
    ['createStartDialog', EXPANDED],
    ['createTextTyping', EXPANDED],
    ['createTextSelected', MEDIUM],
    ['createPhotoOne', MEDIUM],
    ['createPreparing', EXPANDED],
    ['createDialogDetails', EXPANDED],
    ['createDialogDetails', MEDIUM],
    ['createDetailsVideo', EXPANDED],
  ] as const)('one press outside %s leaves, as the X does', async (name, viewport) => {
    const never = vi.fn();
    const onLeave = vi.fn();
    const vm = withStudio(name, { onEndTyping: never, onSelectBox: never });
    await draw({ ...vm, presentation: 'dialog', onBack: never, onLeave }, {}, viewport);
    fireEvent.click(screen.getByTestId('post.create-dialog-scrim'));
    expect(onLeave).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('post.close'));
    expect(onLeave).toHaveBeenCalledTimes(2);
    expect(never).not.toHaveBeenCalled();
  });

  it('on a phone one sign stands at the left: an X at the start, and Back after it', async () => {
    const onLeave = vi.fn();
    await draw({ ...fixture('createStart'), onLeave });
    fireEvent.click(screen.getByTestId('post.close'));
    expect(onLeave).toHaveBeenCalledTimes(1);
    await draw(fixture('createPhotoOne'));
    expect(screen.queryByTestId('post.close')).toBeNull();
    expect(screen.getByTestId('post.back')).toBeDefined();
    await draw(fixture('createDetails'));
    expect(screen.queryByTestId('post.close')).toBeNull();
    expect(screen.getByTestId('post.back')).toBeDefined();
  });

  it('the header leaves the focus in the words typed on a slide or in the caption', async () => {
    await draw({ ...fixture('createTextTyping'), presentation: 'dialog' });
    expect(fireEvent.mouseDown(screen.getByTestId('post.close'))).toBe(false);
    await draw(fixture('createDialogDetails'));
    expect(fireEvent.mouseDown(screen.getByTestId('post.close'))).toBe(false);
    await draw({ ...fixture('createTextIdle'), presentation: 'dialog' });
    expect(fireEvent.mouseDown(screen.getByTestId('post.close'))).toBe(true);
  });

  it('next is busy while the slides are drawn', async () => {
    const onNext = vi.fn();
    await draw({ ...fixture('createPreparing'), onNext });
    const next = screen.getByTestId('post.crop-confirm');
    expect(next.getAttribute('aria-busy')).toBe('true');
    fireEvent.click(next);
    expect(onNext).not.toHaveBeenCalled();
  });

  it('each text of a slide is a stop with its words, and the keys move, turn, scale and remove it', async () => {
    const onBoxChange = vi.fn();
    const onRemoveBox = vi.fn();
    const onStartTyping = vi.fn();
    const onSelectBox = vi.fn();
    await draw(
      withStudio('createTextSelected', { onBoxChange, onRemoveBox, onStartTyping, onSelectBox }),
    );
    const { slides, boxId, slideId } = fixture('createTextSelected').studio;
    const boxes = slides.find((slide) => slide.id === slideId)?.boxes ?? [];
    const drawn = boxes.map((_box, index) =>
      screen.getByTestId(`post.canvas-box-${String(index)}`),
    );
    for (const [index, box] of boxes.entries()) {
      expect(nameOf(drawn[index] as HTMLElement).replace(/\s+/gu, ' ')).toContain(
        box.text.replace(/\s+/gu, ' '),
      );
    }
    const at = boxes.findIndex((box) => box.id === boxId);
    const chosen = drawn[at] as HTMLElement;
    const before = boxes[at];
    if (before === undefined) throw new Error('the fixture selects a box');
    act(() => {
      chosen.focus();
    });
    fireEvent.keyDown(chosen, { key: 'ArrowRight' });
    const moved = onBoxChange.mock.lastCall as [string, { x: number }];
    expect(moved[0]).toBe(before.id);
    expect(moved[1].x).toBeGreaterThan(before.x);
    fireEvent.keyDown(chosen, { key: 'Enter' });
    expect(onStartTyping).toHaveBeenCalledWith(before.id);
    fireEvent.keyDown(chosen, { key: 'Delete' });
    expect(onRemoveBox).toHaveBeenCalledWith(before.id);
  });

  it('a text is typed where it stands, and Done ends it on a phone', async () => {
    const onBoxChange = vi.fn();
    const onEndTyping = vi.fn();
    const vm = withStudio('createTextTyping', { onBoxChange, onEndTyping });
    await draw(vm);
    const field = screen.getByTestId('post.canvas-typing');
    fireEvent.change(field, { target: { value: 'Town hall tonight' } });
    expect(onBoxChange).toHaveBeenCalledWith(vm.studio.typingBoxId, { text: 'Town hall tonight' });
    // The next stage is one press away from the words, too.
    expect(screen.getByTestId('post.crop-confirm')).toBeDefined();
    fireEvent.click(screen.getByTestId('post.typing-done'));
    expect(onEndTyping).toHaveBeenCalledTimes(1);
  });

  it('a text put down on a phone keeps nothing round it, though the focus comes back to it', async () => {
    const onSelectBox = vi.fn();
    const vm = withStudio('createTextTyping', { onSelectBox });
    const { redraw } = await draw(vm);
    const { slides, slideId, typingBoxId } = vm.studio;
    redraw({ ...vm, studio: { ...vm.studio, typingBoxId: null } });
    // A finger has the slide: what it leaves is let go.
    expect(onSelectBox).toHaveBeenCalledWith(null);
    expect(screen.queryByTestId('post.canvas-frame')).toBeNull();
    const at = slides
      .find((slide) => slide.id === slideId)
      ?.boxes.findIndex((box) => box.id === typingBoxId);
    const stop = screen.getByTestId(`post.canvas-box-${String(at)}`);
    expect(document.activeElement).toBe(stop);
    expect(stop.style.outlineWidth).toBe('0px');
  });

  it('in a dialog the stickers stay within one press while a text is selected', async () => {
    await draw({ ...fixture('createTextSelected'), presentation: 'dialog' }, {}, EXPANDED);
    screen.getByTestId('post.font');
    fireEvent.click(screen.getByTestId('post.add-sticker'));
    expect(await screen.findByTestId('post.stickers')).not.toBeNull();
  });

  it('Escape steps out of a dialog one thing at a time', async () => {
    const onEndTyping = vi.fn();
    const onSelectBox = vi.fn();
    const onBack = vi.fn();
    const over = { onEndTyping, onSelectBox };
    const as = (name: keyof typeof fixtures): PostStudioViewModel => ({
      ...withStudio(name, over),
      presentation: 'dialog',
      onBack,
    });
    await draw(as('createTextTyping'));
    pressEscape(screen.getByTestId('post.canvas-typing'));
    expect(onEndTyping).toHaveBeenCalledTimes(1);
    expect(onSelectBox).not.toHaveBeenCalled();
    await draw(as('createTextSelected'));
    pressEscape();
    expect(onSelectBox).toHaveBeenCalledExactlyOnceWith(null);
    expect(onBack).not.toHaveBeenCalled();
    await draw(as('createTextIdle'));
    pressEscape();
    expect(onBack).toHaveBeenCalledTimes(1);
    // With nothing to lose there is nothing to step through.
    const onLeave = vi.fn();
    await draw({ ...as('createTextNew'), losesNothing: true, onLeave });
    pressEscape(screen.getByTestId('post.canvas-typing'));
    expect(onLeave).toHaveBeenCalledTimes(1);
    expect(onEndTyping).toHaveBeenCalledTimes(1);
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('a removed text can be put back from its toast', async () => {
    const onUndo = vi.fn();
    const vm = fixture('createTextRemovedToast');
    const undo = vm.studio.undo;
    if (undo === null) throw new Error('the fixture has something to put back');
    // The app stands before a text is taken away.
    const { redraw } = await draw(withStudio('createTextRemovedToast', { undo: null }));
    redraw(withStudio('createTextRemovedToast', { undo: { ...undo, onUndo } }));
    expect(screen.getByTestId('post.undo-toast').textContent).toContain('Text removed.');
    fireEvent.click(screen.getByTestId('post.undo'));
    expect(onUndo).toHaveBeenCalledTimes(1);
  });

  it('a slide with no words is told of beside the tools', async () => {
    await draw(fixture('createEmptySlideNotice'));
    expect(screen.getByTestId('post.empty-slide').textContent).toContain(
      'has no words yet. Add some or remove it.',
    );
  });

  it('the strip lists the slides, chooses one, moves and removes it', async () => {
    const onSelectSlide = vi.fn();
    const onMoveSlide = vi.fn();
    const onRemoveSlide = vi.fn();
    const vm = withStudio('createPhotoMany', { onSelectSlide, onMoveSlide, onRemoveSlide });
    const { slides, slideId } = vm.studio;
    await draw({ ...vm, presentation: 'dialog' });
    const list = screen.getByRole('list', { name: 'Slides' });
    // The way to remove a slide stands on the slide in view, among them.
    const names = within(list).getAllByRole('button').map(nameOf);
    expect(names.filter((name) => name.startsWith('Slide'))).toEqual(
      slides.map(
        (slide, index) =>
          `Slide ${String(index + 1)} of ${String(slides.length)}, ${slide.kind === 'text' ? 'text' : 'photo'}`,
      ),
    );
    fireEvent.click(within(list).getAllByRole('button')[0] as HTMLElement);
    expect(onSelectSlide).toHaveBeenCalledWith(slides[0]?.id);
    const place = slides.findIndex((slide) => slide.id === slideId) + 1;
    fireEvent.click(screen.getByRole('button', { name: `Move slide ${String(place)} earlier` }));
    expect(onMoveSlide).toHaveBeenCalledWith(slideId, place - 2);
    fireEvent.click(screen.getByRole('button', { name: `Remove slide ${String(place)}` }));
    expect(onRemoveSlide).toHaveBeenCalledWith(slideId);
  });

  it('ten slides is the most: nothing more can be added', async () => {
    await draw(fixture('createStripFull'));
    expect(screen.queryByRole('button', { name: 'Add a slide' })).toBeNull();
  });

  it('a photo has a zoom and the shape of the post; a text has fonts, colors and a plate', async () => {
    const onRatioChange = vi.fn();
    await draw({ ...fixture('createPhotoOne'), onRatioChange });
    // A pinch and a wheel zoom; the slider is there for who has neither.
    expect(screen.queryByRole('slider', { name: 'Zoom' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Zoom' }));
    expect(screen.getByRole('slider', { name: 'Zoom' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Make the post square' }));
    expect(onRatioChange).toHaveBeenCalledExactlyOnceWith('square');
    expect(screen.queryByTestId('post.color')).toBeNull();
    const onBoxChange = vi.fn();
    const vm = withStudio('createTextSelected', { onBoxChange });
    await draw({ ...vm, presentation: 'dialog' });
    fireEvent.click(screen.getByRole('radio', { name: 'Marker' }));
    expect(onBoxChange).toHaveBeenLastCalledWith(vm.studio.boxId, { font: 'caveat-brush' });
    fireEvent.click(screen.getByRole('radio', { name: 'Green' }));
    expect(onBoxChange).toHaveBeenLastCalledWith(vm.studio.boxId, { tone: 'green' });
    // The plate steps on with each press: this one was solid.
    fireEvent.click(screen.getByRole('button', { name: 'Plate: Solid' }));
    expect(onBoxChange).toHaveBeenLastCalledWith(vm.studio.boxId, { plate: 'veil' });
  });

  it('a sticker is one press in the tray, which closes; a word finds one', async () => {
    const onAddSticker = vi.fn();
    for (const form of ['screen', 'dialog'] as const) {
      onAddSticker.mockClear();
      await draw({ ...withStudio('createStickers', { onAddSticker }), presentation: form });
      const open = async (): Promise<HTMLElement> => {
        fireEvent.click(screen.getByTestId('post.add-sticker'));
        return screen.findByTestId('post.stickers');
      };
      fireEvent.click(within(await open()).getByRole('button', { name: 'Open seat' }));
      expect(onAddSticker, form).toHaveBeenLastCalledWith('open-seat', 'Open seat');
      await waitFor(() => {
        expect(screen.queryByTestId('post.stickers'), form).toBeNull();
      });
      await open();
      fireEvent.change(await screen.findByTestId('post.sticker-search'), {
        target: { value: 'ballot box' },
      });
      fireEvent.click(await screen.findByTestId('post.sticker-found-emoji'));
      expect(onAddSticker, form).toHaveBeenLastCalledWith('emoji', '\u{1F5F3}\uFE0F');
    }
  });

  it('a mention and a place are found among the tags, each among its own', async () => {
    const onAddTagSticker = vi.fn(() => true);
    const { tagPicker } = fixture('createTagPickerPeople');
    const found = { ...tagPicker, onQueryChange: vi.fn() };
    const vm = withStudio('createStickers', { onAddTagSticker });
    const { redraw } = await draw(vm);
    fireEvent.click(screen.getByTestId('post.add-sticker'));
    fireEvent.click(await screen.findByTestId('post.sticker-place'));
    fireEvent.change(screen.getByTestId('post.sticker-name'), { target: { value: 'treasurer' } });
    redraw({ ...vm, tagPicker: found });
    const office = await screen.findByTestId('post.sticker-name-office');
    expect(screen.queryByTestId('post.sticker-name-person')).toBeNull();
    expect(screen.queryByTestId('post.sticker-name-user')).toBeNull();
    fireEvent.click(office);
    const chosen = tagPicker.results.find((result) => result.kind === 'office');
    expect(onAddTagSticker).toHaveBeenCalledExactlyOnceWith(chosen?.office.id);
  });

  it('a mention picks from the people the author follows before a name is typed', async () => {
    const onAddTagSticker = vi.fn(() => true);
    const onMention = vi.fn();
    const vm = withStudio('createStickers', { onAddTagSticker, onMention });
    const { redraw } = await draw(vm);
    fireEvent.click(screen.getByTestId('post.add-sticker'));
    fireEvent.click(await screen.findByTestId('post.sticker-mention'));
    expect(onMention).toHaveBeenCalledOnce();
    expect(vm.studio.followed.length).toBeGreaterThan(1);
    const shown = (): number =>
      screen.queryAllByTestId(/^post\.sticker-name-(user|person)$/).length;
    expect(shown()).toBe(vm.studio.followed.length);
    expect(screen.getByTestId('post.sticker-name').getAttribute('autocomplete')).toBe('off');
    // The search's own answer stands in their place.
    redraw({ ...vm, tagPicker: { ...vm.tagPicker, status: 'empty' } });
    expect(shown()).toBe(0);
    redraw(vm);
    const [first] = vm.studio.followed;
    if (first?.kind !== 'user') throw new Error('an account');
    fireEvent.click(screen.getAllByTestId('post.sticker-name-user')[0] as HTMLElement);
    expect(onAddTagSticker).toHaveBeenCalledExactlyOnceWith(first.user.id);
  });

  it("on a phone the system's Back closes the stickers, and nothing else", async () => {
    const onBack = vi.fn();
    await draw({ ...fixture('createStickers'), onBack });
    fireEvent.click(screen.getByTestId('post.add-sticker'));
    await screen.findByTestId('post.stickers');
    act(() => {
      expect(linksFake.pressBack()).toBe(true);
    });
    await waitFor(() => {
      expect(screen.queryByTestId('post.stickers')).toBeNull();
    });
    expect(onBack).not.toHaveBeenCalled();
    act(() => {
      linksFake.pressBack();
    });
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('a press outside the stickers closes them, and they open on the stickers again', async () => {
    const vm = fixture('createStickers');
    const onQueryChange = vi.fn();
    await draw({ ...vm, tagPicker: { ...vm.tagPicker, onQueryChange } });
    fireEvent.click(screen.getByTestId('post.add-sticker'));
    fireEvent.click(await screen.findByTestId('post.sticker-mention'));
    fireEvent.click(screen.getByTestId('post.stickers-scrim'));
    await waitFor(() => {
      expect(screen.queryByTestId('post.stickers')).toBeNull();
    });
    expect(onQueryChange).toHaveBeenLastCalledWith('');
    fireEvent.click(screen.getByTestId('post.add-sticker'));
    expect(await screen.findByTestId('post.sticker-search')).toBeDefined();
    expect(screen.queryByTestId('post.sticker-name')).toBeNull();
  });

  it('the search for a name says what it finds and has the focus', async () => {
    for (const [naming, asks] of [
      ['mention', 'Search people'],
      ['place', 'Search offices and places'],
    ] as const) {
      await draw(fixture('createStickers'));
      fireEvent.click(screen.getByTestId('post.add-sticker'));
      fireEvent.click(await screen.findByTestId(`post.sticker-${naming}`));
      const field = screen.getByTestId('post.sticker-name');
      expect(field.getAttribute('aria-label') ?? field.getAttribute('placeholder')).toBe(asks);
      expect(document.activeElement).toBe(field);
    }
  });

  it('the focus stays on the slide when what held it is taken away', async () => {
    for (const form of ['screen', 'dialog'] as const) {
      const vm = { ...fixture('createStickerSelected'), presentation: form };
      const { redraw } = await draw(vm);
      const stop = screen.getByRole('button', { name: 'Vote' });
      act(() => {
        stop.focus();
      });
      const slides = vm.studio.slides.map((slide) => ({
        ...slide,
        boxes: slide.boxes.filter((box) => box.id !== vm.studio.boxId),
      }));
      redraw({ ...vm, studio: { ...vm.studio, slides, boxId: null } });
      expect(document.activeElement, form).toBe(screen.getByTestId('post.canvas'));
    }
  });

  it('Escape closes the steps first, and their button has the focus again', async () => {
    const onTogglePosition = vi.fn();
    const onSelectBox = vi.fn();
    const vm: PostStudioViewModel = {
      ...withStudio('createTextPosition', { onTogglePosition, onSelectBox }),
      presentation: 'dialog',
    };
    for (const viewport of [MEDIUM, EXPANDED]) {
      onTogglePosition.mockClear();
      const { redraw } = await draw(vm, {}, viewport);
      const step = within(screen.getByTestId('post.position')).getAllByRole('button')[0];
      act(() => {
        step?.focus();
      });
      pressEscape(step);
      expect(onTogglePosition).toHaveBeenCalledTimes(1);
      expect(onSelectBox).not.toHaveBeenCalled();
      redraw({ ...vm, studio: { ...vm.studio, positionOpen: false } });
      expect(document.activeElement).toBe(screen.getByTestId('post.position-toggle'));
    }
  });

  it.each([
    ['Enter', 'Enter'],
    ['Space', ' '],
  ])(
    '%s opens a text at its end, and the release of the key does not end it',
    async (_name, key) => {
      const onStartTyping = vi.fn();
      const onEndTyping = vi.fn();
      const vm: PostStudioViewModel = {
        ...withStudio('createTextSelected', { onStartTyping, onEndTyping }),
        presentation: 'dialog',
      };
      const { redraw } = await draw(vm, {}, EXPANDED);
      const { slides, slideId, boxId } = vm.studio;
      const at = slides
        .find((slide) => slide.id === slideId)
        ?.boxes.findIndex((box) => box.id === boxId);
      const stop = screen.getByTestId(`post.canvas-box-${String(at)}`);
      act(() => {
        stop.focus();
      });
      fireEvent.keyDown(stop, { key });
      expect(onStartTyping).toHaveBeenCalledTimes(1);
      redraw({ ...vm, studio: { ...vm.studio, typingBoxId: boxId } });
      const field = screen.getByTestId<HTMLTextAreaElement>('post.canvas-typing');
      expect(document.activeElement).toBe(field);
      fireEvent.keyUp(field, { key });
      await act(async () => {
        await new Promise((done) => setTimeout(done, 50));
      });
      expect(onEndTyping).not.toHaveBeenCalled();
      expect(onStartTyping).toHaveBeenCalledTimes(1);
      expect(field.value).not.toBe('');
      expect(field.selectionStart).toBe(field.value.length);
    },
  );

  it('a text that a finger opens keeps the focus: no mouse press follows the touch', async () => {
    const vm: PostStudioViewModel = { ...withStudio('createTextSelected', {}) };
    const { redraw } = await draw(vm, {}, COMPACT);
    const { slides, slideId, boxId } = vm.studio;
    const at = slides
      .find((slide) => slide.id === slideId)
      ?.boxes.findIndex((box) => box.id === boxId);
    const stop = screen.getByTestId(`post.canvas-box-${String(at)}`);
    const finger = { identifier: 1, target: stop, clientX: 0, clientY: 0, force: 1 };
    fireEvent.touchStart(stop, { touches: [finger], changedTouches: [finger] });
    redraw({ ...vm, studio: { ...vm.studio, typingBoxId: boxId } });
    // The box that was pressed is gone as the finger leaves, and hears of it all the same.
    expect(stop.isConnected).toBe(false);
    expect(fireEvent.touchEnd(stop, { changedTouches: [finger] })).toBe(false);
    // The field is no part of the slide: a finger in it puts the caret where it presses.
    const field = screen.getByTestId('post.canvas-typing');
    const inField = { ...finger, target: field };
    fireEvent.touchStart(field, { touches: [inField], changedTouches: [inField] });
    expect(fireEvent.touchEnd(field, { changedTouches: [inField] })).toBe(true);
  });

  it('a touch that the browser lets nobody end is left alone', async () => {
    await draw(withStudio('createTextSelected', {}), {}, COMPACT);
    const canvas = screen.getByTestId('post.canvas');
    const finger = { identifier: 1, target: canvas, clientX: 0, clientY: 0, force: 1 };
    fireEvent.touchStart(canvas, { touches: [finger], changedTouches: [finger] });
    const end = createEvent.touchEnd(canvas, { changedTouches: [finger], cancelable: false });
    const cancel = vi.spyOn(end, 'preventDefault');
    fireEvent(canvas, end);
    expect(cancel).not.toHaveBeenCalled();
  });

  it.each([
    ['a phone', COMPACT, 1],
    ['a tablet', MEDIUM, 0],
    ['a wide window', EXPANDED, 0],
  ] as const)(
    'height that comes and goes ends typing where it is the keyboard: %s',
    async (_name, viewport, times) => {
      const [width, height] = viewport;
      const page = { width, height: height as number, offsetTop: 0, scale: 1 };
      const view = Object.assign(new EventTarget(), page);
      vi.stubGlobal('visualViewport', view);
      try {
        const onEndTyping = vi.fn();
        const vm = withStudio('createTextSelected', { onEndTyping });
        const typing = { ...vm.studio, typingBoxId: vm.studio.boxId };
        const presentation = viewport === COMPACT ? 'screen' : 'dialog';
        await draw({ ...vm, presentation, studio: typing }, {}, viewport);
        for (const now of [height - 200, height]) {
          act(() => {
            view.height = now;
            view.dispatchEvent(new Event('resize'));
          });
        }
        await act(async () => {
          await new Promise((done) => setTimeout(done, 400));
        });
        expect(onEndTyping).toHaveBeenCalledTimes(times);
      } finally {
        vi.unstubAllGlobals();
      }
    },
  );

  it('a press on the ground round the slide puts the words down on a phone', async () => {
    const onEndTyping = vi.fn();
    const vm = withStudio('createTextSelected', { onEndTyping });
    const { redraw } = await draw(vm, {}, COMPACT);
    expect(screen.queryByTestId('post.ground')).toBeNull();
    redraw({ ...vm, studio: { ...vm.studio, typingBoxId: vm.studio.boxId } });
    // A screen reader has one "Done", the bar's.
    expect(screen.getAllByRole('button', { name: 'Done' })).toHaveLength(1);
    fireEvent.click(screen.getByTestId('post.ground'));
    expect(onEndTyping).toHaveBeenCalledTimes(1);
    // A hand on the size leaves the focus, and with it the keyboard, where it is.
    expect(fireEvent.mouseDown(screen.getByTestId('post.size'))).toBe(false);
  });

  it('a text that had the focus after typing takes it no second time by itself', async () => {
    const vm = withStudio('createTextSelected', {});
    const { boxId } = vm.studio;
    const typing = { ...vm, studio: { ...vm.studio, typingBoxId: boxId } };
    const { redraw } = await draw(typing, {}, COMPACT);
    redraw(vm);
    const stopOf = (): HTMLElement => {
      const { slides, slideId } = vm.studio;
      const boxes = slides.find((slide) => slide.id === slideId)?.boxes ?? [];
      const at = boxes.findIndex((box) => box.id === boxId);
      return screen.getByTestId(`post.canvas-box-${String(at)}`);
    };
    expect(document.activeElement).toBe(stopOf());
    redraw(typing);
    // A finger beside the words leaves nothing selected.
    redraw({ ...vm, studio: { ...vm.studio, boxId: null } });
    expect(document.activeElement).not.toBe(stopOf());
  });

  it('words that lost the focus to nothing are put down', async () => {
    const onEndTyping = vi.fn();
    const vm = withStudio('createTextSelected', { onEndTyping });
    await draw({ ...vm, studio: { ...vm.studio, typingBoxId: vm.studio.boxId } }, {}, COMPACT);
    act(() => {
      screen.getByTestId('post.canvas-typing').blur();
    });
    await waitFor(() => {
      expect(onEndTyping).toHaveBeenCalledTimes(1);
    });
  });

  it('a sticker is a stop too: the keys move and remove it, and nothing opens it for typing', async () => {
    const onBoxChange = vi.fn();
    const onRemoveBox = vi.fn();
    const onStartTyping = vi.fn();
    const vm = withStudio('createStickerSelected', { onBoxChange, onRemoveBox, onStartTyping });
    await draw({ ...vm, presentation: 'dialog' });
    const stop = screen.getByRole('button', { name: 'Vote' });
    expect(stop.getAttribute('aria-roledescription')).toBe('sticker');
    act(() => {
      stop.focus();
    });
    fireEvent.keyDown(stop, { key: 'ArrowRight' });
    expect(onBoxChange).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(stop, { key: 'Enter' });
    expect(onStartTyping).not.toHaveBeenCalled();
    fireEvent.keyDown(stop, { key: 'Delete' });
    expect(onRemoveBox).toHaveBeenCalledExactlyOnceWith(vm.studio.boxId);
    expect(screen.queryByTestId('post.font')).toBeNull();
    expect(screen.getByRole('button', { name: 'Remove sticker' })).toBeDefined();
  });

  it('the caption is typed on the screen and posted as typed', async () => {
    const onPost = vi.fn();
    const onCaptionChange = vi.fn();
    const details = fixture('createDetails');
    await draw({ ...details, onPost, onCaptionChange });
    const field = screen.getByTestId<HTMLTextAreaElement>('post.caption-field');
    expect(field.value).toBe(details.draftCaption);
    expect(screen.getByLabelText('Caption')).toBe(field);
    fireEvent.change(field, { target: { value: 'Signed at the clerk today.' } });
    expect(onCaptionChange).toHaveBeenLastCalledWith('Signed at the clerk today.');
    fireEvent.click(screen.getByTestId('post.submit'));
    expect(onPost).toHaveBeenCalledExactlyOnceWith('Signed at the clerk today.');
  });

  it('a draft that arrives late is taken up until something is typed', async () => {
    const details = { ...fixture('createDetails'), draftCaption: '' };
    const { redraw } = await draw(details);
    const value = (): string => screen.getByTestId<HTMLTextAreaElement>('post.caption-field').value;
    expect(value()).toBe('');
    redraw({ ...details, draftCaption: 'A saved draft.' });
    expect(value()).toBe('A saved draft.');
    fireEvent.change(screen.getByTestId('post.caption-field'), { target: { value: 'Typed.' } });
    redraw({ ...details, draftCaption: 'Another draft.' });
    expect(value()).toBe('Typed.');
  });

  it('a video plays on demand in the preview', async () => {
    await draw(fixture('createDetailsVideo'));
    expect(videoFake.calls[0]).toMatchObject({ op: 'mount', muted: true, playing: false });
    fireEvent.click(screen.getByTestId('post.details-preview-play'));
    expect(videoFake.calls.at(-1)).toMatchObject({ playing: true });
  });

  it('post says why while an earlier post is still being sent', async () => {
    const onPost = vi.fn();
    await draw({ ...fixture('createUploadBusy'), onPost });
    const post = screen.getByTestId('post.submit');
    expect(nameOf(post)).toBe('Post');
    expect(screen.getByTestId('post.waits').textContent).toBe(
      'Finish or discard the post being sent',
    );
    expect(post.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(post);
    expect(onPost).not.toHaveBeenCalled();
  });

  it('the tag row opens the picker and lists what is tagged', async () => {
    await draw(fixture('createDetailsTags'));
    const chosen = screen.getByTestId('post.tags-chosen');
    for (const tag of fixture('createDetailsTags').tags) {
      expect(chosen.textContent).toContain(tag.label);
    }
    expect(screen.queryByTestId('post.tag-office-search')).toBeNull();
    fireEvent.click(screen.getByTestId('post.tag-row'));
    expect(screen.getByLabelText('Search offices and people')).toBeTruthy();
  });

  it('the picker lists offices and accounts and searches as typed', async () => {
    const onQueryChange = vi.fn();
    const onToggle = vi.fn();
    const picker = fixture('createTagPicker');
    await draw({ ...picker, tagPicker: { ...picker.tagPicker, onQueryChange, onToggle } });
    const sheet = screen.getByTestId('post.tag-sheet');
    const rows = within(sheet).getAllByRole('checkbox');
    expect(rows).toHaveLength(4);
    expect(sheet.textContent).toContain('City Council, Ward 3');
    expect(sheet.textContent).toContain('Bell Fixture');
    expect(sheet.textContent).toContain('@test_bell');
    fireEvent.click(rows[2] as HTMLElement);
    expect(onToggle).toHaveBeenCalledTimes(1);
    fireEvent.change(screen.getByLabelText('Search offices and people'), {
      target: { value: 'ward' },
    });
    expect(onQueryChange).toHaveBeenLastCalledWith('ward');

    await draw(fixture('createTagPickerEmpty'));
    expect(screen.getByTestId('post.tag-sheet').textContent).toContain('No matches.');
    await draw(fixture('createTagPickerLoading'));
    expect(within(screen.getByTestId('post.tag-sheet')).queryAllByRole('checkbox')).toHaveLength(0);
  });

  it('lists people in the tag picker', async () => {
    const onToggle = vi.fn();
    const picker = fixture('createTagPickerPeople');
    await draw({ ...picker, tagPicker: { ...picker.tagPicker, onToggle } });
    const sheet = screen.getByTestId('post.tag-sheet');
    const rows = within(sheet).getAllByRole('checkbox');
    // The view-model's order: the office, the two people, the account.
    expect(rows.map((row) => row.getAttribute('data-testid'))).toEqual([
      'post.tag-office-office',
      'post.tag-office-person',
      'post.tag-office-person',
      'post.tag-office-user',
    ]);
    const [office, lee, ortiz, account] = rows;
    if (office === undefined || lee === undefined || ortiz === undefined || account === undefined) {
      throw new Error('the picker lists four rows');
    }
    // A person is named by the name alone: nothing is known here of an office or a party.
    expect(nameOf(lee)).toBe('Fixture Candidate Lee');
    expect(nameOf(ortiz)).toBe('Fixture Candidate Ortiz');
    expect(nameOf(account)).toContain('Bell Fixture');
    const text = sheet.textContent;
    const at = (words: string): number => text.indexOf(words);
    expect(at('Fixture Candidate Lee')).toBeGreaterThan(at(nameOf(office).split('.')[0] ?? ''));
    expect(at('Fixture Candidate Ortiz')).toBeGreaterThan(at('Fixture Candidate Lee'));
    expect(at('Bell Fixture')).toBeGreaterThan(at('Fixture Candidate Ortiz'));
    // No photo: the row leads with the person's initials, and nobody is chosen yet.
    expect(sheet.querySelector('img')).toBeNull();
    expect(rows.map((row) => row.getAttribute('aria-checked'))).toEqual([
      'false',
      'false',
      'false',
      'false',
    ]);
    expect(sheet.querySelector('[data-testid^="post.tag-office-chosen-"]')).toBeNull();
    // A press hands the person's id to the view-model, which makes the tag.
    fireEvent.click(lee);
    expect(onToggle).toHaveBeenCalledExactlyOnceWith('01890000-0000-7000-8000-000000000921');
  });

  it('shows a chosen person as a chip', async () => {
    const onToggle = vi.fn();
    const picker = fixture('createTagPickerPersonChosen');
    await draw({ ...picker, tagPicker: { ...picker.tagPicker, onToggle } });
    const sheet = screen.getByTestId('post.tag-sheet');
    const id = '01890000-0000-7000-8000-000000000921';
    const chip = within(sheet).getByTestId(`post.tag-office-chosen-${id}`);
    expect(chip.textContent).toBe('Fixture Candidate Lee');
    // The chip's close control is a target of its own, named by the person it removes.
    const remove = within(sheet).getByTestId(`post.tag-office-chosen-${id}-remove`);
    expect(remove.getAttribute('role')).toBe('button');
    expect(nameOf(remove)).toBe('Remove Fixture Candidate Lee');
    // The person's row under it is checked, and the other rows are not.
    expect(
      within(sheet)
        .getAllByRole('checkbox')
        .map((row) => row.getAttribute('aria-checked')),
    ).toEqual(['false', 'true', 'false', 'false']);
    fireEvent.click(remove);
    expect(onToggle).toHaveBeenCalledExactlyOnceWith(id);
    // One tag, counted on the row that opens the picker.
    expect(screen.getByTestId('post.tag-row').textContent).toContain('1 tag');
    expect(screen.queryByTestId('post.tag-limit')).toBeNull();
  });

  it('five tags is the most, and the line under the picker says so', async () => {
    await draw(fixture('createTagLimit'));
    expect(screen.getByTestId('post.tag-limit').textContent).toBe('5 tags is the most.');
    await draw(fixture('createTagPicker'));
    expect(screen.queryByTestId('post.tag-limit')).toBeNull();
  });

  it('the discard question ends in the destructive action, which is not focused', async () => {
    const onDiscard = vi.fn();
    const onKeepEditing = vi.fn();
    await draw({ ...fixture('createDiscard'), onDiscard, onKeepEditing });
    const dialog = screen.getByTestId('post.discard-dialog');
    expect(dialog.getAttribute('role')).toBe('alertdialog');
    expect(dialog.textContent).toContain('Your slides and caption will not be saved.');
    expect(within(dialog).getAllByRole('button').map(nameOf)).toEqual(['Keep editing', 'Discard']);
    expect(document.activeElement).not.toBe(screen.getByTestId('post.discard'));
    fireEvent.click(screen.getByTestId('post.keep'));
    expect(onKeepEditing).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('post.discard'));
    expect(onDiscard).toHaveBeenCalledTimes(1);
  });

  it('the question standing over the dialog does not close it', async () => {
    const onBack = vi.fn();
    const onLeave = vi.fn();
    const details = { ...fixture('createDialogDetails'), onBack, onLeave };
    const { redraw } = await draw(details);
    redraw({ ...details, confirmDiscard: true });
    expect(screen.getByTestId('post.discard-dialog')).toBeTruthy();
    fireEvent.click(screen.getByTestId('post.create-dialog-scrim'));
    expect(onLeave).not.toHaveBeenCalled();
    redraw(details);
    fireEvent.click(screen.getByTestId('post.create-dialog-scrim'));
    expect(onLeave).toHaveBeenCalledTimes(1);
    expect(onBack).not.toHaveBeenCalled();
  });

  it('a stage change in the dialog leaves the focus in the dialog, at the start of the stage', async () => {
    const { root, redraw } = await draw(fixture('createStartDialog'));
    const studio = screen.getByTestId('post.studio');
    // It has the focus from the start, so no button opens its tooltip by itself.
    expect(document.activeElement).toBe(studio);
    act(() => {
      screen.getByTestId('post.file-input').focus();
    });
    expect(studio.hasAttribute('tabindex')).toBe(false);
    redraw({ ...fixture('createPhotoMany'), presentation: 'dialog' });
    expect(document.activeElement).toBe(studio);
    act(() => {
      screen.getByTestId('post.crop-confirm').focus();
    });
    expect(studio.hasAttribute('tabindex')).toBe(false);
    redraw(fixture('createDialogDetails'));
    expect(root.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(screen.getByTestId('post.submit'));
  });

  it('the dialog holds the picture at the left and the pane at the right', async () => {
    await draw(fixture('createDialogDetails'));
    const field = screen.getByTestId('post.caption-field');
    const pane = field.closest<HTMLElement>(`[style*="width: ${String(size.messagesList)}px"]`);
    expect(pane?.contains(screen.getByTestId('post.submit'))).toBe(true);
    expect(pane?.contains(screen.getByTestId('post.details-preview'))).toBe(false);
    expect(pane?.parentElement?.style.flexDirection).toBe('row-reverse');
  });

  it('a failure is one sentence with the one way to put it right', async () => {
    const onOpenSettings = vi.fn();
    const onCapture = vi.fn();
    await draw({ ...fixture('createFailedPhotosBlocked'), onOpenSettings });
    expect(screen.getByTestId('post.failure').textContent).toContain(
      'Photo access is off for this app. Allow it in Settings to choose photos.',
    );
    fireEvent.click(screen.getByTestId('post.failure-settings'));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
    // A camera that was not allowed is asked for again, for what was being taken.
    await draw({ ...fixture('createFailedCameraDenied'), onCapture });
    fireEvent.click(screen.getByTestId('post.capture-video'));
    fireEvent.click(screen.getByTestId('post.failure-allow'));
    expect(onCapture).toHaveBeenCalledTimes(2);
    expect(onCapture).toHaveBeenLastCalledWith('video');
    for (const [name, sentence] of [
      ['createFailedPhotosOrVideo', 'Choose up to 10 photos or one video.'],
      ['createFailedVideoTooLong', 'Videos can be up to 60 seconds. Choose a shorter clip.'],
      ['createFailedPhotoTooLarge', 'This photo is too large to post.'],
      ['createFailedPrepareFailed', "We couldn't prepare this file. Try another one."],
      ['createFailedLinksNotAllowed', "New accounts can't include links yet."],
    ] as const) {
      await draw(fixture(name));
      const notice = screen.getByTestId('post.failure');
      expect(notice.textContent, name).toContain(sentence);
      expect(notice.getAttribute('role'), name).toBe('alert');
      expect(within(notice).queryAllByRole('button'), name).toHaveLength(0);
    }
  });
});
