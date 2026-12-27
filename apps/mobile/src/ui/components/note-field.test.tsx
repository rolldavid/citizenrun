import { cleanup, fireEvent, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';

import { NoteField } from './note-field';

function draw(value: string, onChange: (text: string) => void = () => undefined): HTMLElement {
  renderWithProviders(
    <NoteField
      value={value}
      onChange={onChange}
      label="Say something"
      maxLength={50}
      testID="note"
    />,
  );
  return screen.getByTestId('note');
}

describe('NoteField', () => {
  it('takes several lines, says what it is for and leaves the focus where it is', () => {
    const field = draw('');
    expect(field.tagName).toBe('TEXTAREA');
    expect(field.getAttribute('aria-label')).toBe('Say something');
    expect(document.activeElement).not.toBe(field);
  });

  it('hands on what is typed', () => {
    const onChange = vi.fn();
    fireEvent.change(draw('', onChange), { target: { value: 'Worth a look.' } });
    expect(onChange).toHaveBeenCalledWith('Worth a look.');
  });

  it('is as tall as an unseen copy of its words, up to four lines', () => {
    const row = draw('One\nTwo').parentElement as HTMLElement; // the row of the copy and the field
    const { minHeight, maxHeight } = getComputedStyle(row);
    expect(parseFloat(maxHeight)).toBe(parseFloat(minHeight) * 4);
    expect(row.firstElementChild?.getAttribute('aria-hidden')).toBe('true');
  });

  it('counts the last letters that fit', () => {
    const said = (): string => document.body.textContent;
    draw('Short');
    expect(said()).not.toContain('50');
    cleanup();
    draw('Twelve words');
    expect(said()).toMatch(/12.*50/u);
  });
});
