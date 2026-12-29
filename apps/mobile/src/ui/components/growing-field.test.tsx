import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { createRef, useState } from 'react';
import type { JSX, RefObject } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';

import { GrowingField } from './growing-field';
import type { FieldKey, GrowingFieldHandle } from './growing-field';

// The build that draws real svg elements on the web; an interface icon loads no asset.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('an interface icon loads no asset');
  },
}));

function Host({
  handle,
  start,
  onKey,
  onFocusChange,
}: {
  handle: RefObject<GrowingFieldHandle | null>;
  start: string;
  onKey?: (key: FieldKey) => boolean;
  onFocusChange?: (focused: boolean) => void;
}): JSX.Element {
  const [value, setValue] = useState(start);
  return (
    <>
      <GrowingField
        ref={handle}
        value={value}
        onChangeText={setValue}
        placeholder="Message"
        lines={5}
        describedBy="line"
        testID="ui.growing"
        {...(onKey === undefined ? {} : { onKey })}
        {...(onFocusChange === undefined ? {} : { onFocusChange })}
      />
      <button
        type="button"
        onClick={() => {
          handle.current?.placeCaret(3);
          setValue('Yes, please');
        }}
      >
        put in
      </button>
      <button
        type="button"
        onClick={() => {
          setValue('');
        }}
      >
        empty
      </button>
    </>
  );
}

function draw(
  start: string,
  more: { onKey?: (key: FieldKey) => boolean; onFocusChange?: (focused: boolean) => void } = {},
): { handle: GrowingFieldHandle; input: HTMLTextAreaElement } {
  const handle = createRef<GrowingFieldHandle>();
  renderWithProviders(<Host handle={handle} start={start} {...more} />);
  if (handle.current === null) throw new Error('no handle');
  return { handle: handle.current, input: screen.getByTestId<HTMLTextAreaElement>('ui.growing') };
}

afterEach(cleanup);

describe('GrowingField', () => {
  it('is one text field with its name and its line, and the copy that sizes it is not read', () => {
    const { input } = draw('Two\nlines');
    expect(screen.getAllByRole('textbox')).toEqual([input]);
    expect(input.getAttribute('aria-label')).toBe('Message');
    expect(input.getAttribute('aria-describedby')).toBe('line');
    expect(input.placeholder).toBe('Message');
    const copy = [...document.querySelectorAll('[aria-hidden="true"]')].find(
      (element) => element.textContent === 'Two\nlines\u200B',
    );
    expect(copy).toBeTruthy();
  });

  it('knows where the caret stands, also after the focus has left', () => {
    const { handle, input } = draw('Yes please');
    // Never touched: what is put in goes to the end.
    expect(handle.selection()).toEqual({ start: 10, end: 10 });
    act(() => {
      handle.focus();
    });
    expect(handle.isFocused()).toBe(true);
    input.setSelectionRange(1, 3);
    expect(handle.selection()).toEqual({ start: 1, end: 3 });
    // The focus it has already moves no caret.
    act(() => {
      handle.focus();
    });
    expect([input.selectionStart, input.selectionEnd]).toEqual([1, 3]);
    input.setSelectionRange(3, 3);
    act(() => {
      handle.blur();
    });
    expect(handle.isFocused()).toBe(false);
    expect(handle.selection()).toEqual({ start: 3, end: 3 });
    act(() => {
      handle.focus();
    });
    expect(input.selectionStart).toBe(3);
  });

  it('puts the caret behind what was put in, and takes no focus for it', () => {
    const { handle, input } = draw('Yes please');
    fireEvent.click(screen.getByText('put in'));
    expect(input.value).toBe('Yes, please');
    expect(document.activeElement).not.toBe(input);
    expect(handle.selection()).toEqual({ start: 3, end: 3 });
    act(() => {
      handle.focus();
    });
    expect(input.selectionStart).toBe(3);
    // A text that was emptied in between has no such place.
    act(() => {
      handle.blur();
    });
    fireEvent.click(screen.getByText('empty'));
    act(() => {
      handle.focus();
    });
    expect(input.selectionStart).toBe(0);
  });

  it('hands every key on, and a key that is taken makes no text', () => {
    const onKey = vi.fn((key: FieldKey) => key.key === 'Enter');
    const { input } = draw('', { onKey });
    expect(fireEvent.keyDown(input, { key: 'Enter' })).toBe(false);
    expect(fireEvent.keyDown(input, { key: 'a' })).toBe(true);
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true, isComposing: true });
    expect(onKey.mock.calls.map(([key]) => [key.key, key.shiftKey, key.isComposing])).toEqual([
      ['Enter', false, false],
      ['a', false, false],
      ['Enter', true, true],
    ]);
  });

  it('says when the focus comes and goes', () => {
    const onFocusChange = vi.fn();
    const { handle } = draw('', { onFocusChange });
    act(() => {
      handle.focus();
    });
    act(() => {
      handle.blur();
    });
    expect(onFocusChange.mock.calls).toEqual([[true], [false]]);
  });
});
