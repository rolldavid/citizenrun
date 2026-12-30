import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { createElement, useState } from 'react';
import type { JSX, ReactElement } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { hapticsFake } from '@/test/platform/haptics';
import { linksFake } from '@/test/platform/links';
import { renderWithProviders, setViewport } from '@/test/render';
import { color } from '@/ui/tokens';

import { fixtureChosen } from '../view-models/__fixtures__/attachments';
import type { ChosenAttachment } from '../view-models/thread.types';

import { cellAfterKey } from './emoji-panel';
import { loadEmojiPanel } from './emoji-panel-loader';
import { COUNT_FROM_END, MessageBar, resetMessageBarForTests } from './message-bar';
import type { MessageBarProps } from './message-bar';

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
vi.mock('expo-image', () => ({ Image: (): ReactElement => createElement('div') }));

const MOST = 2000;
const PHOTO = fixtureChosen({ previewUri: 'data:image/png;base64,fixture' });
const AGENDA = fixtureChosen({
  kind: 'file',
  name: 'Meeting agenda.pdf',
  contentType: 'application/pdf',
  size: 1_250_000,
});
const THUMB = '\u{1F44D}';

function props(changed: Partial<MessageBarProps> = {}): MessageBarProps {
  return {
    draft: '',
    onDraftChange: vi.fn(),
    placeholder: 'Message',
    takesFocus: false,
    most: MOST,
    attach: ['photo'],
    onAttach: vi.fn(),
    attachment: null,
    onRetryAttachment: vi.fn(),
    onRemoveAttachment: vi.fn(),
    shared: null,
    dragging: false,
    onSend: vi.fn(),
    ...changed,
  };
}

function draw(changed: Partial<MessageBarProps> = {}): MessageBarProps {
  cleanup();
  const given = props(changed);
  renderWithProviders(<MessageBar {...given} />);
  return given;
}

function field(): HTMLTextAreaElement {
  return screen.getByTestId<HTMLTextAreaElement>('messages.composer');
}

function type(text: string): void {
  fireEvent.change(field(), { target: { value: text } });
}

function arrow(): HTMLElement | null {
  return screen.queryByTestId('messages.send');
}

/** Lets a loaded part be drawn and measured, and what waits for the next frame happen. */
async function settle(): Promise<void> {
  for (let round = 0; round < 3; round += 1) {
    await act(async () => {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 0);
      });
    });
  }
}

/** jsdom measures nothing: this one says once, for each element, that it has a size. */
class Sizes {
  readonly #said: (entries: { target: Element }[]) => void;
  constructor(said: (entries: { target: Element }[]) => void) {
    this.#said = said;
  }
  observe(target: Element): void {
    setTimeout(() => {
      this.#said([{ target }]);
    }, 0);
  }
  unobserve(): void {}
  disconnect(): void {}
}

async function openEmojis(): Promise<HTMLElement> {
  fireEvent.click(screen.getByTestId('messages.emoji'));
  // The list of emojis is loaded with the first panel, which takes as long as it takes.
  await screen.findAllByTestId('messages.emoji-item', {}, { timeout: 30_000 });
  await settle();
  return screen.getByTestId('messages.emoji-panel');
}

/** Presses an emoji by its name. */
function press(name: string): void {
  fireEvent.click(screen.getByRole('menuitem', { name }));
}

beforeAll(async () => {
  vi.stubGlobal('ResizeObserver', Sizes);
  await loadEmojiPanel();
}, 60_000);

beforeEach(() => {
  setViewport(1440, 900);
  linksFake.setFinePointer(true);
  hapticsFake.reset();
  // jsdom lays nothing out: the emojis are told a width as a browser would tell them.
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(352);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(300);
});

afterEach(() => {
  cleanup();
  resetMessageBarForTests();
  linksFake.reset();
  vi.restoreAllMocks();
});

afterAll(() => {
  vi.unstubAllGlobals();
});

describe('the arrow', () => {
  it('is there with words or an emoji, and otherwise nothing is: no button, no focus stop', () => {
    draw();
    const stops = (): string[] =>
      [
        ...document.querySelectorAll<HTMLElement>(
          '[role="button"], button, textarea, [tabindex="0"]',
        ),
      ].flatMap((stop) => stop.dataset['testid'] ?? []);
    // In the order they stand on the screen, which is also the order they are read and reached in.
    const empty = ['messages.attach', 'messages.emoji', 'messages.composer'];
    expect(stops()).toEqual(empty);
    for (const nothing of ['   ', '\n\n', '\u200B', '\uFE0F', '']) {
      type(nothing);
      expect(stops(), JSON.stringify(nothing)).toEqual(empty);
    }
    for (const something of ['a', ' ? ', THUMB, '\u2764\uFE0F']) {
      type(something);
      expect(stops(), something).toEqual([...empty, 'messages.send']);
    }
    type('');
    expect(stops()).toEqual(empty);
  });

  it('sends the words once and leaves with them, and the next words begin in the field', () => {
    const { onSend, onDraftChange } = draw();
    type('Fixture ping.');
    const button = screen.getByTestId('messages.send');
    expect(button.getAttribute('aria-label')).toBe('Send');
    button.focus();
    fireEvent.click(button);
    expect(vi.mocked(onSend).mock.calls).toEqual([['Fixture ping.']]);
    expect(vi.mocked(onDraftChange).mock.calls).toEqual([['Fixture ping.'], ['']]);
    expect(field().value).toBe('');
    expect(arrow()).toBeNull();
    expect(document.activeElement).toBe(field());
    expect(hapticsFake.calls).toHaveLength(1);
  });

  it('on a touch screen the send brings up no keyboard that was away', () => {
    linksFake.setFinePointer(false);
    draw({ draft: 'Fixture ping.' });
    fireEvent.click(screen.getByTestId('messages.send'));
    expect(document.activeElement).not.toBe(field());
  });

  it('a press on it takes no focus from the field, so the keyboard stays', () => {
    draw({ draft: 'Fixture ping.' });
    field().focus();
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    screen.getByTestId('messages.send').dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
  });
});

describe('the bar that takes the place of the one a first message was sent from', () => {
  /** A bar that another takes the place of, as the page of a new conversation does. */
  function Places(given: MessageBarProps): JSX.Element {
    const [place, setPlace] = useState(1);
    return (
      <>
        <MessageBar key={place} {...given} />
        <button
          data-testid="next"
          onClick={() => {
            setPlace(place + 1);
          }}
        />
      </>
    );
  }
  function sendAndMove({ fine = false, sends = true, writing = true, isFirst = true } = {}): void {
    linksFake.setFinePointer(fine);
    cleanup();
    renderWithProviders(<Places {...props({ isFirst })} />);
    act(() => {
      field().focus();
    });
    type('Fixture ping.');
    if (sends) fireEvent.click(screen.getByTestId('messages.send'));
    if (!writing) {
      act(() => {
        field().blur();
      });
    }
    fireEvent.click(screen.getByTestId('next'));
  }

  it.each([true, false])('has the focus of whoever is writing, with a mouse: %s', (fine) => {
    sendAndMove({ fine });
    expect(document.activeElement).toBe(field());
  });

  it('takes no focus nobody had, and none for a thread where nothing was sent', () => {
    sendAndMove({ writing: false });
    expect(document.activeElement).not.toBe(field());
    sendAndMove({ sends: false });
    expect(document.activeElement).not.toBe(field());
  });

  it('takes no focus in another chat after a message in one that was there before', () => {
    sendAndMove({ isFirst: false });
    expect(document.activeElement).not.toBe(field());
    // The bar of every other kind of chat says nothing of it.
    draw({ draft: 'Fixture ping.' });
    field().focus();
    linksFake.setFinePointer(false);
    fireEvent.click(screen.getByTestId('messages.send'));
    draw();
    expect(document.activeElement).not.toBe(field());
  });

  it('may take a moment to come, and is one bar, not a later one', () => {
    vi.useFakeTimers();
    try {
      const sendAndLeave = (): void => {
        sendAndMove();
        // The bar that took the place sends too, and goes: the blocks of a page being read stand there.
        type('Fixture ping.');
        fireEvent.click(screen.getByTestId('messages.send'));
        cleanup();
      };
      linksFake.setFinePointer(false);
      sendAndLeave();
      vi.advanceTimersByTime(2_000);
      renderWithProviders(<MessageBar {...props()} />);
      expect(document.activeElement).toBe(field());
      cleanup();
      renderWithProviders(<MessageBar {...props()} />);
      expect(document.activeElement).not.toBe(field());

      sendAndLeave();
      vi.advanceTimersByTime(4_000);
      renderWithProviders(<MessageBar {...props()} />);
      expect(document.activeElement).not.toBe(field());
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('the Enter key', () => {
  it('sends on a computer; with Shift, or for a word that is not finished, it does not', () => {
    const { onSend } = draw();
    type('Fixture ping.');
    fireEvent.keyDown(field(), { key: 'Enter', shiftKey: true });
    fireEvent.keyDown(field(), { key: 'Enter', isComposing: true });
    fireEvent.keyDown(field(), { key: 'Enter', keyCode: 229 });
    expect(onSend).not.toHaveBeenCalled();
    expect(field().value).toBe('Fixture ping.');
    // A held key and a second press find nothing left to send.
    expect(fireEvent.keyDown(field(), { key: 'Enter' })).toBe(false);
    fireEvent.keyDown(field(), { key: 'Enter' });
    expect(vi.mocked(onSend).mock.calls).toEqual([['Fixture ping.']]);
  });

  it("makes a line on a phone's keyboard", () => {
    linksFake.setFinePointer(false);
    const { onSend } = draw({ draft: 'Fixture ping.' });
    expect(fireEvent.keyDown(field(), { key: 'Enter' })).toBe(true);
    expect(onSend).not.toHaveBeenCalled();
  });
});

describe('a message that is answered, and a pause between two', () => {
  it('Escape puts the emojis away first, then what is answered', async () => {
    const onEscape = vi.fn();
    draw({ over: <div>Replying</div>, onEscape });
    await openEmojis();
    fireEvent.keyDown(field(), { key: 'Escape' });
    await settle();
    expect(screen.queryByTestId('messages.emoji-panel')).toBeNull();
    expect(onEscape).not.toHaveBeenCalled();
    fireEvent.keyDown(field(), { key: 'Escape' });
    expect(onEscape).toHaveBeenCalledTimes(1);
  });

  it('while the pause runs nothing goes, by the arrow or by Enter, and the words stay', () => {
    const { onSend } = draw({ draft: 'Fixture ping.', wait: 'You can send again in 0:12' });
    expect(screen.getByTestId('messages.composer-wait').textContent).toBe(
      'You can send again in 0:12',
    );
    expect(arrow()).toBeNull();
    fireEvent.keyDown(field(), { key: 'Enter' });
    expect(onSend).not.toHaveBeenCalled();
    expect(field().value).toBe('Fixture ping.');
  });
});

describe('the length', () => {
  it('the count comes near the end; past it nothing is cut, the arrow goes and the bar says why', () => {
    const { onSend } = draw();
    type('a'.repeat(MOST - COUNT_FROM_END - 1));
    expect(screen.queryByTestId('messages.composer-count')).toBeNull();
    type('a'.repeat(MOST));
    expect(screen.getByTestId('messages.composer-count').textContent).toBe('2000 / 2000');
    expect(arrow()).not.toBeNull();
    type('a'.repeat(MOST + 1_200));
    expect(field().value).toHaveLength(MOST + 1_200);
    expect(screen.getByTestId('messages.composer-count').textContent).toBe(
      '1,200 characters too many',
    );
    expect(arrow()).toBeNull();
    fireEvent.keyDown(field(), { key: 'Enter' });
    expect(onSend).not.toHaveBeenCalled();
    type('a'.repeat(MOST + 1));
    expect(screen.getByTestId('messages.composer-count').textContent).toBe('1 character too many');
    // An emoji counts as one, as the server counts it.
    type(THUMB.repeat(MOST));
    expect(arrow()).not.toBeNull();
  });
});

describe('"+"', () => {
  it('offers a photo, a video and a file, and asks for the one that is chosen', async () => {
    const { onAttach } = draw({ attach: ['file', 'photo', 'video'] });
    const plus = screen.getByTestId('messages.attach');
    expect(plus.getAttribute('aria-label')).toBe('Add a file, photo or video');
    for (const kind of ['photo', 'video', 'file'] as const) {
      fireEvent.click(plus);
      await settle();
      const menu = screen.getByRole('menu');
      expect(
        within(menu)
          .getAllByRole('menuitem')
          .map((row) => row.textContent),
      ).toEqual(['Photo', 'Video', 'File']);
      fireEvent.click(screen.getByTestId(`messages.attach-menu-${kind}`));
      // In the press itself: a browser opens its picker at no other time.
      expect(onAttach).toHaveBeenLastCalledWith(kind);
      await settle();
    }
    expect(onAttach).toHaveBeenCalledTimes(3);
  });

  it('where photos are all, it opens the photos at once; where words are all, it is not there', () => {
    const { onAttach } = draw({ attach: ['photo'] });
    const plus = screen.getByTestId('messages.attach');
    expect(plus.getAttribute('aria-label')).toBe('Add a photo');
    fireEvent.click(plus);
    expect(vi.mocked(onAttach).mock.calls).toEqual([['photo']]);
    draw({ attach: [] });
    expect(screen.queryByTestId('messages.attach')).toBeNull();
  });
});

describe('what is sent with the words', () => {
  it('shows a name, a kind and a size, and goes by the arrow without a word written', () => {
    const { onSend, onRemoveAttachment } = draw({ attachment: AGENDA });
    expect(screen.getByTestId('messages.attachment-name').textContent).toBe('Meeting agenda.pdf');
    expect(screen.getByTestId('messages.attachment-size').textContent).toBe('PDF · 1.3 MB');
    expect(screen.queryByText(/^Send/)).toBeNull();
    expect(arrow()?.getAttribute('aria-label')).toBe('Send');
    // Spaces are no words.
    type('  ');
    fireEvent.click(screen.getByTestId('messages.send'));
    expect(vi.mocked(onSend).mock.calls).toEqual([['']]);
    expect(document.activeElement).toBe(field());
    const remove = screen.getByTestId('messages.attachment-remove');
    expect(remove.getAttribute('aria-label')).toBe('Remove file');
    fireEvent.click(remove);
    expect(onRemoveAttachment).toHaveBeenCalledTimes(1);
  });

  it('with words the same arrow sends both', () => {
    const { onSend } = draw({ attachment: PHOTO });
    expect(screen.getByTestId('messages.attachment-name').textContent).toBe('Photo');
    expect(screen.getByTestId('messages.attachment-size').textContent).toBe('412 KB');
    type('The sheet.');
    fireEvent.click(screen.getByTestId('messages.send'));
    expect(vi.mocked(onSend).mock.calls).toEqual([['The sheet.']]);
  });

  it('Enter sends it on a computer, and a shared item goes by the arrow as well', () => {
    const { onSend } = draw({ attachment: AGENDA });
    fireEvent.keyDown(field(), { key: 'Enter' });
    expect(vi.mocked(onSend).mock.calls).toEqual([['']]);
    const share = draw({ shared: <div>City Council, Ward 3</div> });
    expect(screen.queryByText(/^Send/)).toBeNull();
    fireEvent.click(screen.getByTestId('messages.send'));
    expect(vi.mocked(share.onSend).mock.calls).toEqual([['']]);
    // Too many words hold it back too.
    type('a'.repeat(MOST + 1));
    expect(arrow()).toBeNull();
  });

  it('nothing goes while it is on its way up or after that failed', () => {
    const uploading: ChosenAttachment = { ...PHOTO, status: 'uploading', progress: 0.257 };
    draw({ attachment: uploading, draft: 'The sheet.' });
    expect(arrow()).toBeNull();
    expect(screen.getByTestId('messages.attachment-status').textContent).toBe('Uploading, 26%');
    expect(screen.getByRole('progressbar').getAttribute('aria-label')).toBe('Uploading');
    // Red is for Run alone.
    const red = document.createElement('div');
    red.style.backgroundColor = color.light.accent;
    const fills = [...screen.getByRole('progressbar').querySelectorAll<HTMLElement>('div')];
    expect(fills.length).toBeGreaterThan(1);
    expect(fills.map((fill) => fill.style.backgroundColor)).not.toContain(
      red.style.backgroundColor,
    );
    draw({ attachment: { ...uploading, progress: null } });
    expect(arrow()).toBeNull();
    expect(screen.getByTestId('messages.attachment-status').textContent).toBe('Uploading');
    const { onRetryAttachment } = draw({
      attachment: { ...PHOTO, status: 'failed' },
      draft: 'The sheet.',
    });
    expect(arrow()).toBeNull();
    fireEvent.click(screen.getByTestId('messages.attachment-retry'));
    expect(onRetryAttachment).toHaveBeenCalledTimes(1);
  });

  it('what is on its way can be stopped, and says how it stands', () => {
    const status = (): string | null | undefined =>
      screen.queryByTestId('messages.attachment-status')?.textContent;
    const button = (): string | null =>
      screen.getByTestId('messages.attachment-remove').getAttribute('aria-label');
    const { onRemoveAttachment } = draw({
      attachment: { ...AGENDA, status: 'preparing', progress: 0.3 },
    });
    expect(status()).toBe('Getting ready, 30%');
    expect(button()).toBe('Stop uploading');
    fireEvent.click(screen.getByTestId('messages.attachment-remove'));
    expect(onRemoveAttachment).toHaveBeenCalledTimes(1);
    draw({ attachment: { ...AGENDA, status: 'waiting' } });
    expect(status()).toBe('Waiting for a connection. It goes on by itself.');
    expect(button()).toBe('Stop uploading');
    draw({ attachment: { ...AGENDA, status: 'stopped' } });
    expect(status()).toBe('Stopped.');
    expect(button()).toBe('Remove file');
    expect(screen.getByTestId('messages.attachment-retry')).toBeTruthy();
    expect(arrow()).toBeNull();
  });

  it.each([
    [{ kind: 'file', problem: 'tooLarge' }, 'This file is too large. Files can be up to 25 MB.'],
    [
      { kind: 'file', problem: 'fileType' },
      'This kind of file cannot be sent. Choose a PDF, text, CSV, Word, Excel or PowerPoint file.',
    ],
    [
      { kind: 'video', problem: 'tooLong' },
      'This video is too long. Videos can be up to 60 seconds.',
    ],
    [{ kind: 'video', problem: 'upload_invalid' }, 'This could not be opened. Choose another one.'],
  ] as const)('what cannot be sent says why in one sentence, and only goes: %o', (more, text) => {
    draw({ attachment: fixtureChosen({ ...more, status: 'refused' }), draft: 'With words.' });
    expect(screen.getByTestId('messages.attachment-status').textContent).toBe(text);
    expect(screen.queryByTestId('messages.attachment-retry')).toBeNull();
    expect(screen.getByTestId('messages.attachment-remove')).toBeTruthy();
    expect(arrow()).toBeNull();
  });
});

describe('the emojis', () => {
  it('go in where the caret stands and leave the focus in the field', async () => {
    const { onDraftChange } = draw({ draft: 'Yes please' });
    field().focus();
    field().setSelectionRange(3, 3);
    const panel = await openEmojis();
    expect(within(panel).getAllByRole('menuitem').length).toBeGreaterThan(10);
    expect(document.activeElement).toBe(field());
    press('grinning face');
    press('smiling eyes');
    expect(field().value).toBe('Yes\u{1F600}\u{1F604} please');
    expect([field().selectionStart, field().selectionEnd]).toEqual([7, 7]);
    // In place of what is selected.
    field().setSelectionRange(0, 7);
    press('beaming face');
    expect(field().value).toBe('\u{1F601} please');
    expect(onDraftChange).toHaveBeenLastCalledWith('\u{1F601} please');
    expect(screen.getByTestId('messages.emoji-panel')).toBeTruthy();
  });

  it('one alone brings the arrow, and is sent as it is', async () => {
    const { onSend } = draw();
    await openEmojis();
    press('grinning face');
    fireEvent.click(screen.getByTestId('messages.send'));
    expect(vi.mocked(onSend).mock.calls).toEqual([['\u{1F600}']]);
  });

  it('are found by a word, by their groups and by the arrow keys', async () => {
    draw();
    const panel = await openEmojis();
    fireEvent.change(screen.getByTestId('messages.emoji-search'), {
      target: { value: 'handshake' },
    });
    expect(
      within(panel)
        .getAllByRole('menuitem')
        .map((cell) => cell.getAttribute('aria-label')),
    ).toEqual(['handshake']);
    fireEvent.change(screen.getByTestId('messages.emoji-search'), { target: { value: 'zzzz' } });
    expect(screen.getByTestId('messages.emoji-none').textContent).toBe(
      'Nothing found. Try another word.',
    );
    fireEvent.change(screen.getByTestId('messages.emoji-search'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('tab', { name: 'Hands and people' }));
    const first = screen.getByRole('menuitem', { name: 'waving hand' });
    // The emojis are one stop of the Tab key.
    expect(
      within(panel)
        .getAllByRole('menuitem')
        .filter((cell) => cell.getAttribute('tabindex') === '0'),
    ).toEqual([first]);
    first.focus();
    fireEvent.keyDown(first, { key: 'ArrowRight' });
    expect(document.activeElement?.getAttribute('aria-label')).toBe('thumbs up');
  });

  it('Escape, the button and a press beside the bar put them away', async () => {
    draw();
    await openEmojis();
    fireEvent.keyDown(field(), { key: 'Escape' });
    expect(screen.queryByTestId('messages.emoji-panel')).toBeNull();
    expect(document.activeElement).toBe(field());

    await openEmojis();
    screen.getAllByRole('menuitem')[0]?.focus();
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Escape' });
    expect(screen.queryByTestId('messages.emoji-panel')).toBeNull();
    expect(document.activeElement).toBe(field());

    await openEmojis();
    expect(screen.getByTestId('messages.emoji').getAttribute('aria-label')).toBe('Close emojis');
    fireEvent.click(screen.getByTestId('messages.emoji'));
    expect(screen.queryByTestId('messages.emoji-panel')).toBeNull();

    await openEmojis();
    fireEvent.mouseDown(screen.getByTestId('messages.emoji-panel'));
    expect(screen.getByTestId('messages.emoji-panel')).toBeTruthy();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByTestId('messages.emoji-panel')).toBeNull();
  });

  it('on a touch screen a press beside the bar puts them away where they lie over the thread', async () => {
    linksFake.setFinePointer(false);
    for (const [width, height, open] of [
      [820, 1180, false],
      [390, 844, true],
    ] as const) {
      setViewport(width, height);
      draw();
      await openEmojis();
      fireEvent.mouseDown(document.body);
      expect(screen.queryByTestId('messages.emoji-panel') !== null, String(width)).toBe(open);
    }
  });

  it("on a touch screen they take the keyboard's place, and give it back", async () => {
    linksFake.setFinePointer(false);
    setViewport(390, 844);
    draw({ draft: 'Yes please' });
    field().focus();
    field().setSelectionRange(3, 3);
    fireEvent.select(field());
    await openEmojis();
    expect(document.activeElement).not.toBe(field());
    // A phone's keyboard has a search of its own.
    expect(screen.queryByTestId('messages.emoji-search')).toBeNull();
    press('grinning face');
    expect(field().value).toBe('Yes\u{1F600} please');
    expect(document.activeElement).not.toBe(field());
    fireEvent.click(screen.getByTestId('messages.emoji'));
    expect(document.activeElement).toBe(field());
    expect(field().selectionStart).toBe(5);
    // The keyboard that comes back puts them away as well.
    act(() => {
      field().blur();
    });
    await openEmojis();
    act(() => {
      field().focus();
    });
    expect(screen.queryByTestId('messages.emoji-panel')).toBeNull();
  });
});

it('keys lead through the emojis in rows', () => {
  const at = (key: string, from: number): number | null => cellAfterKey(key, from, 20, 8);
  expect([at('ArrowRight', 0), at('ArrowLeft', 0), at('ArrowLeft', 3)]).toEqual([1, 0, 2]);
  expect([at('ArrowDown', 3), at('ArrowDown', 15), at('ArrowUp', 12), at('ArrowUp', 4)]).toEqual([
    11, 15, 4, 4,
  ]);
  expect([at('Home', 9), at('End', 9), at('ArrowRight', 19), at('a', 3)]).toEqual([
    0,
    19,
    19,
    null,
  ]);
  expect(cellAfterKey('ArrowRight', 0, 0, 8)).toBeNull();
});

it('a file held over the window is asked for in the field', () => {
  draw({ dragging: true });
  expect(screen.getByTestId('messages.composer-drop').textContent).toBe('Drop it here to add it');
});

it('is drawn again without losing the words or the focus', () => {
  function Host(): JSX.Element {
    const [count, setCount] = useState(0);
    return (
      <>
        <button
          type="button"
          onClick={() => {
            setCount(count + 1);
          }}
        >
          again
        </button>
        <MessageBar {...props({ draft: `Draft ${String(count)}`, takesFocus: count === 0 })} />
      </>
    );
  }
  renderWithProviders(<Host />);
  expect(document.activeElement).toBe(field());
  type('Mine');
  fireEvent.click(screen.getByText('again'));
  expect(field().value).toBe('Mine');
});
