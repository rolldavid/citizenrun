import { act, screen } from '@testing-library/react';
import { useState } from 'react';
import type { JSX } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';

import { BareField } from './bare-field';
import { WritingField } from './writing-field';

const WORDS = 'Town hall';

function Bare({
  caret,
  waits = false,
  onLeave,
}: {
  caret?: number;
  waits?: boolean;
  onLeave?: () => void;
}): JSX.Element {
  const [value, setValue] = useState(WORDS);
  return (
    <BareField
      value={value}
      onChange={setValue}
      {...(caret === undefined ? {} : { caret })}
      {...(onLeave === undefined ? {} : { onLeave })}
      placeholder=""
      label="Words"
      onEscape={null}
      waits={waits}
      color="white"
      style={{}}
      testID="field"
    />
  );
}
afterEach(() => {
  vi.restoreAllMocks();
});

const frames = async (): Promise<void> => {
  await act(async () => {
    await new Promise((done) => setTimeout(done, 50));
  });
};
const field = (): HTMLTextAreaElement => screen.getByTestId('field');
const caretOf = ({ selectionStart, selectionEnd }: HTMLTextAreaElement): number[] => [
  selectionStart,
  selectionEnd,
];

it('words that are opened again are typed on at their end', async () => {
  const placed = vi.spyOn(HTMLTextAreaElement.prototype, 'setSelectionRange');
  renderWithProviders(<Bare />);
  expect(placed).toHaveBeenCalledExactlyOnceWith(WORDS.length, WORDS.length);
  await frames();
  expect(document.activeElement).toBe(field());
  expect(caretOf(field())).toEqual([WORDS.length, WORDS.length]);
});

it('the field has the focus as soon as it is there: a phone gives its keyboard to no later one', () => {
  renderWithProviders(<Bare />);
  expect(document.activeElement).toBe(field());
});

it('says that the focus left the words for nothing', async () => {
  const onLeave = vi.fn();
  renderWithProviders(<Bare onLeave={onLeave} />);
  await frames();
  act(() => {
    field().blur();
  });
  await frames();
  expect(onLeave).toHaveBeenCalledTimes(1);
});

it('and not where something else has it, a question stands over it or it is drawn anew', async () => {
  const onLeave = vi.fn();
  const page = (waits: boolean, key: string): JSX.Element => (
    <>
      <Bare key={key} waits={waits} onLeave={onLeave} />
      <button type="button">Other</button>
    </>
  );
  const { rerender } = renderWithProviders(page(false, 'one'));
  await frames();
  act(() => {
    screen.getByRole('button').focus();
  });
  await frames();
  rerender(page(false, 'two'));
  await frames();
  expect(document.activeElement).toBe(field());
  rerender(page(true, 'two'));
  act(() => {
    field().blur();
  });
  await frames();
  expect(onLeave).not.toHaveBeenCalled();
});

it('or where they were pressed', async () => {
  renderWithProviders(<Bare caret={4} />);
  await frames();
  expect(caretOf(field())).toEqual([4, 4]);
});

it('a question over the words leaves the caret where the person had it', async () => {
  const { rerender } = renderWithProviders(<Bare />);
  await frames();
  field().setSelectionRange(2, 2);
  rerender(<Bare waits={true} />);
  act(() => {
    field().blur();
  });
  rerender(<Bare />);
  await frames();
  expect(document.activeElement).toBe(field());
  expect(caretOf(field())).toEqual([2, 2]);
});

it('a field on the page itself is ready behind its words, one that came late too', async () => {
  const written = (value: string): JSX.Element => (
    <WritingField
      value={value}
      onChange={() => undefined}
      label="Caption"
      placeholder=""
      maxLength={100}
      lines={2}
      testID="field"
    />
  );
  const { rerender } = renderWithProviders(written(''));
  rerender(written(WORDS));
  field().setSelectionRange(0, 0);
  await frames();
  expect(document.activeElement).toBe(field());
  expect(caretOf(field())).toEqual([WORDS.length, WORDS.length]);
});
