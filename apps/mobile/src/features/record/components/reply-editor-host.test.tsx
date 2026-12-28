import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import type { JSX } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';

import type { ReplyEditorState } from '../view-models/record-section.types';

import { ReplyEditorHost } from './reply-editor-host';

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

const EDITOR = 'record.reply-editor';
const DIALOG = 'record.reply-remove-dialog';
const SAVED = 'A saved reply.';
const NAMES: Readonly<Record<string, string>> = {
  'topic-a': 'Fixture topic A',
  'topic-b': 'Fixture topic B',
};

function topicName(issueId: string): string {
  return NAMES[issueId] ?? '';
}

/** The owner's editor, open on topic A with a saved reply unless stated. */
function editor(over: Partial<ReplyEditorState> = {}): ReplyEditorState {
  return {
    issueId: 'topic-a',
    text: SAVED,
    status: 'idle',
    errorCode: null,
    otherTopics: [],
    onOpen: vi.fn<(issueId: string) => void>(),
    onSave: vi.fn<(text: string) => void>(),
    onRemove: vi.fn<() => void>(),
    onClose: vi.fn<() => void>(),
    ...over,
  };
}

function frame(state: ReplyEditorState | null, hasReply = true): JSX.Element {
  return <ReplyEditorHost state={state} topicName={topicName} hasReply={hasReply} />;
}

/** Lets a sheet or a dialog finish opening or closing. */
function settle(): void {
  act(() => {
    vi.advanceTimersByTime(2_000);
  });
}

function field(): HTMLTextAreaElement {
  const input = screen.getByTestId(EDITOR).querySelector('textarea');
  if (input === null) {
    throw new Error('the editor draws no field');
  }
  return input;
}

beforeEach(() => {
  setViewport(390, 844);
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('ReplyEditorHost', () => {
  it('draws nothing while no topic is open', () => {
    cleanup();
    const { container, rerender } = renderWithProviders(frame(null));
    expect(container.textContent).toBe('');
    rerender(frame(editor({ issueId: null })));
    settle();
    expect(screen.queryByTestId(EDITOR)).toBeNull();
    expect(screen.queryByTestId(DIALOG)).toBeNull();
  });

  it('starts from the saved reply each time a topic is opened', () => {
    cleanup();
    const state = editor();
    const view = renderWithProviders(frame(state));
    settle();
    expect(screen.getByRole('dialog', { name: 'Reply on Fixture topic A' })).toBe(
      screen.getByTestId(EDITOR),
    );
    expect(field().value).toBe(SAVED);
    expect(field().maxLength).toBe(500);
    // What is typed is held here, and sent as typed when Save is pressed.
    fireEvent.change(field(), { target: { value: 'A new reply.' } });
    expect(field().value).toBe('A new reply.');
    fireEvent.click(screen.getByTestId(`${EDITOR}-save`));
    expect(state.onSave).toHaveBeenCalledWith('A new reply.');
    // Nothing shows as saved before the server answers: the text stays where it is.
    view.rerender(frame({ ...state, status: 'saving' }));
    expect(field().value).toBe('A new reply.');
    expect(screen.getByTestId(`${EDITOR}-save`).getAttribute('aria-busy')).toBe('true');
    fireEvent.click(screen.getByTestId(`${EDITOR}-save`));
    expect(state.onSave).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId(`${EDITOR}-remove`).getAttribute('aria-disabled')).toBe('true');
    // Another topic: the text typed for the first is gone, and this one starts empty.
    view.rerender(frame(editor({ issueId: 'topic-b', text: '' }), false));
    settle();
    expect(screen.getByRole('dialog', { name: 'Reply on Fixture topic B' })).toBeDefined();
    expect(field().value).toBe('');
    expect(screen.queryByTestId(`${EDITOR}-remove`)).toBeNull();
  });

  it('remove asks first', () => {
    cleanup();
    const state = editor();
    renderWithProviders(frame(state));
    settle();
    fireEvent.click(screen.getByTestId(`${EDITOR}-remove`));
    settle();
    // The dialog takes the editor's place: one overlay at a time.
    const dialog = screen.getByTestId(DIALOG);
    expect(within(dialog).getByText('Remove this reply?')).toBeDefined();
    expect(within(dialog).getByText('It is taken off this topic for every reader.')).toBeDefined();
    expect(screen.queryByTestId(EDITOR)).toBeNull();
    expect(state.onRemove).not.toHaveBeenCalled();
    // Cancel puts the editor back with the text as it was.
    fireEvent.click(screen.getByTestId(`${DIALOG}-cancel`));
    settle();
    expect(screen.queryByTestId(DIALOG)).toBeNull();
    expect(field().value).toBe(SAVED);
    expect(state.onRemove).not.toHaveBeenCalled();
    // Confirming removes, last of the dialog's two actions.
    fireEvent.click(screen.getByTestId(`${EDITOR}-remove`));
    settle();
    const actions = within(screen.getByTestId(DIALOG)).getAllByRole('button');
    expect(actions.at(-1)?.getAttribute('data-testid')).toBe(`${DIALOG}-confirm`);
    expect(actions.at(-1)?.textContent).toBe('Remove reply');
    fireEvent.click(screen.getByTestId(`${DIALOG}-confirm`));
    expect(state.onRemove).toHaveBeenCalledTimes(1);
    expect(state.onSave).not.toHaveBeenCalled();
  });

  it('a refusal about the text stands under the field, any other above the buttons', () => {
    cleanup();
    const view = renderWithProviders(
      frame(editor({ status: 'error', errorCode: 'text_not_allowed' })),
    );
    settle();
    expect(within(screen.getByTestId(EDITOR)).getByRole('alert').textContent).toContain(
      "That text can't be used. Change it and try again.",
    );
    expect(screen.queryByTestId(`${EDITOR}-error`)).toBeNull();
    view.rerender(frame(editor({ status: 'error', errorCode: 'internal' })));
    const notice = screen.getByTestId(`${EDITOR}-error`);
    expect(notice.textContent.length).toBeGreaterThan(5);
    expect(notice.textContent).not.toContain("That text can't be used");
    // The text is kept through a refusal, so it can be changed and sent again.
    expect(field().value).toBe(SAVED);
  });

  it('closes through its state', () => {
    cleanup();
    const state = editor();
    renderWithProviders(frame(state));
    settle();
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.keyUp(document.activeElement ?? document.body, { key: 'Escape' });
    expect(state.onClose).toHaveBeenCalledTimes(1);
  });
});
