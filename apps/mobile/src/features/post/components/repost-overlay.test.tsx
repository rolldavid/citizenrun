import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import type { RenderResult } from '@testing-library/react';
import type { JSX } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';
import { ToastHost } from '@/ui/components/toast';

import type { RepostFlow } from '../view-models/repost-flow.types';

import { RepostOverlay } from './repost-overlay';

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
// An interface icon loads no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('an interface icon loads no asset');
  },
}));

const POST_ID = '01890000-0000-7000-8000-000000002001';
const OFFICE_ID = '01890000-0000-7000-8000-000000002002';
const POST = { kind: 'post', postId: POST_ID } as const;
const OFFICE = { kind: 'office', officeId: OFFICE_ID } as const;
const DIALOG = 'post.repost-dialog';

const CLOSED: RepostFlow = {
  target: null,
  status: 'idle',
  errorCode: null,
  notice: null,
  onOpen: () => undefined,
  onConfirm: () => undefined,
  onClose: () => undefined,
};

function Page({ flow }: { flow: RepostFlow }): JSX.Element {
  return (
    <ToastHost>
      <RepostOverlay flow={flow} />
    </ToastHost>
  );
}

/** Renders the overlay from one flow, in place of whatever was drawn before, and lets it arrive. */
function draw(flow: Partial<RepostFlow>): RenderResult {
  cleanup();
  const view = renderWithProviders(<Page flow={{ ...CLOSED, ...flow }} />);
  settle();
  return view;
}

function settle(): void {
  act(() => {
    vi.advanceTimersByTime(500);
  });
}

function note(): HTMLTextAreaElement | HTMLInputElement {
  const input = screen.getByTestId('post.repost-note');
  if (!(input instanceof HTMLTextAreaElement) && !(input instanceof HTMLInputElement)) {
    throw new Error('the line is not a text field');
  }
  return input;
}

function type(text: string): void {
  fireEvent.change(note(), { target: { value: text } });
}

beforeEach(() => {
  vi.useFakeTimers();
  setViewport(430, 932);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('RepostOverlay', () => {
  it('closed when target is null', () => {
    draw({});
    expect(screen.queryByTestId(DIALOG)).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByTestId('post.repost-note')).toBeNull();
    expect(document.body.textContent).toBe('');
  });

  it('titled for a post and for an office', () => {
    draw({ target: POST });
    expect(screen.getByRole('dialog', { name: 'Repost to your followers?' })).toBe(
      screen.getByTestId(DIALOG),
    );
    expect(screen.getByLabelText('Add a line (optional)')).toBe(note());
    draw({ target: OFFICE });
    expect(screen.getByRole('dialog', { name: 'Share this office with your followers?' })).toBe(
      screen.getByTestId(DIALOG),
    );
    // The same one field, whatever is shared.
    expect(screen.getByLabelText('Add a line (optional)')).toBe(note());
  });

  it('the confirm label is Repost for a post and Share for an office', () => {
    draw({ target: POST });
    const buttons = (): (string | null)[] =>
      within(screen.getByTestId(DIALOG))
        .getAllByRole('button')
        .map((button) => button.textContent);
    // The primary action comes last.
    expect(buttons()).toEqual(['Cancel', 'Repost']);
    draw({ target: OFFICE });
    expect(buttons()).toEqual(['Cancel', 'Share']);
  });

  it('a dialog that is closing keeps its question', () => {
    const view = draw({ target: OFFICE });
    view.rerender(<Page flow={CLOSED} />);
    // Still drawn while it leaves, and still the office's question.
    expect(screen.getByTestId('post.repost-confirm').textContent).toBe('Share');
    settle();
    expect(screen.queryByTestId(DIALOG)).toBeNull();
  });

  it('the field is limited to 280 characters and shows its count near the limit', () => {
    draw({ target: POST });
    expect(note().maxLength).toBe(280);
    expect(note().value).toBe('');
    // No count while the line is short.
    type('A line');
    expect(screen.queryByText(/\/ 280$/)).toBeNull();
    type('a'.repeat(259));
    expect(screen.queryByText(/\/ 280$/)).toBeNull();
    // Within 20 characters of the limit the field counts.
    type('a'.repeat(260));
    expect(screen.getByText('260 / 280')).toBeDefined();
    type('a'.repeat(280));
    expect(screen.getByText('280 / 280')).toBeDefined();
  });

  it('Repost sends the typed line, and an empty line as null', () => {
    const onConfirm = vi.fn();
    draw({ target: POST, onConfirm });
    type('A line');
    fireEvent.click(screen.getByTestId('post.repost-confirm'));
    expect(onConfirm.mock.calls).toEqual([['A line']]);
    type('   ');
    fireEvent.click(screen.getByTestId('post.repost-confirm'));
    expect(onConfirm.mock.calls).toEqual([['A line'], [null]]);
    // Nothing typed at all is no line either.
    draw({ target: OFFICE, onConfirm });
    fireEvent.click(screen.getByTestId('post.repost-confirm'));
    expect(onConfirm.mock.calls).toEqual([['A line'], [null], [null]]);
  });

  it('the line starts empty each time the dialog opens', () => {
    const view = draw({ target: POST });
    type('A line for the first post');
    view.rerender(<Page flow={CLOSED} />);
    settle();
    view.rerender(<Page flow={{ ...CLOSED, target: POST }} />);
    settle();
    expect(note().value).toBe('');
    // A refusal keeps the dialog open, and what was typed stays.
    type('See https://example.test');
    view.rerender(
      <Page flow={{ ...CLOSED, target: POST, status: 'error', errorCode: 'links_not_allowed' }} />,
    );
    expect(note().value).toBe('See https://example.test');
  });

  it('sending makes the confirm busy and Cancel does nothing', () => {
    const onConfirm = vi.fn();
    const onClose = vi.fn();
    draw({ target: POST, status: 'sending', onConfirm, onClose });
    const confirm = screen.getByTestId('post.repost-confirm');
    expect(confirm.getAttribute('aria-busy')).toBe('true');
    // It keeps its words and its place.
    expect(confirm.textContent).toBe('Repost');
    fireEvent.click(confirm);
    expect(onConfirm).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('post.repost-cancel'));
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(screen.queryByTestId(`${DIALOG}-scrim`)).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId(DIALOG)).toBeDefined();

    // At rest Cancel and the scrim close it.
    draw({ target: POST, onClose });
    fireEvent.click(screen.getByTestId('post.repost-cancel'));
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId(`${DIALOG}-scrim`));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['links_not_allowed', "New accounts can't include links yet."],
    ['daily_limit_reached', "You've reached today's limit for this. Try again later."],
    ['repost_not_allowed', "This can't be reposted."],
  ] as const)(
    'an error shows its errors catalog sentence inside the dialog: %s',
    (errorCode, sentence) => {
      draw({ target: POST, status: 'error', errorCode });
      const dialog = screen.getByTestId(DIALOG);
      const notice = within(dialog).getByTestId('post.repost-error');
      expect(notice.textContent).toBe(sentence);
      // Under the field, and the confirm can be pressed again.
      expect(
        note().compareDocumentPosition(notice) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(screen.getByTestId('post.repost-confirm').getAttribute('aria-busy')).not.toBe('true');
      // No toast says it a second time.
      expect(screen.queryByTestId('toast')).toBeNull();
    },
  );

  it('no error is shown at rest or while sending', () => {
    draw({ target: POST });
    expect(screen.queryByTestId('post.repost-error')).toBeNull();
    draw({ target: POST, status: 'sending' });
    expect(screen.queryByTestId('post.repost-error')).toBeNull();
  });

  it('a new notice seq shows the success toast once', () => {
    // A notice that stands at the first draw is not said again.
    const view = draw({ notice: { seq: 1, kind: 'officeShared' } });
    expect(screen.queryByTestId('toast')).toBeNull();
    view.rerender(<Page flow={{ ...CLOSED, notice: { seq: 2, kind: 'officeShared' } }} />);
    expect(screen.getByTestId('toast').textContent).toBe('Shared with your followers.');
    // The same notice drawn again says nothing more.
    settle();
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(screen.queryByTestId('toast')).toBeNull();
    view.rerender(<Page flow={{ ...CLOSED, notice: { seq: 2, kind: 'officeShared' } }} />);
    expect(screen.queryByTestId('toast')).toBeNull();
    // A finished repost has no notice, and says nothing.
    const post = draw({ target: POST, status: 'sending' });
    post.rerender(<Page flow={CLOSED} />);
    settle();
    expect(screen.queryByTestId('toast')).toBeNull();
  });

  it('ids: post.repost-note, post.repost-confirm, post.repost-cancel', () => {
    draw({ target: POST });
    const dialog = screen.getByTestId(DIALOG);
    for (const id of ['post.repost-note', 'post.repost-confirm', 'post.repost-cancel']) {
      expect(within(dialog).getByTestId(id), id).toBeDefined();
    }
    // The field takes the focus as the dialog opens.
    expect(document.activeElement).toBe(note());
  });

  it('gives the focus back to what opened it', () => {
    cleanup();
    const view = renderWithProviders(
      <>
        <button type="button" data-testid="probe.opener" />
        <Page flow={CLOSED} />
      </>,
    );
    const opener = screen.getByTestId('probe.opener');
    opener.focus();
    const show = (flow: Partial<RepostFlow>): void => {
      view.rerender(
        <>
          <button type="button" data-testid="probe.opener" />
          <Page flow={{ ...CLOSED, ...flow }} />
        </>,
      );
      settle();
    };
    show({ target: POST });
    // The line has the focus while the dialog stands.
    expect(document.activeElement).toBe(note());
    show({ target: null });
    expect(screen.queryByTestId(DIALOG)).toBeNull();
    expect(document.activeElement).toBe(opener);
  });
});
