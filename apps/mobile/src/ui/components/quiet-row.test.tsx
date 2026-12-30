import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';

import { QuietRow } from './quiet-row';
import type { QuietRowProps } from './quiet-row';
import { STATES } from './quiet-row.fixtures';

function draw(props: QuietRowProps, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(<QuietRow {...props} />, options);
  return screen.getByTestId(props.testID);
}

/** The box of the label, whose width makes the column. */
const labelWidth = (label: string): string =>
  screen.getByText(label).parentElement?.style.width ?? '';

afterEach(() => {
  setViewport(390, 844);
});

describe('C-QuietRow', () => {
  it('is read as one line, the label first, and nothing in it can be pressed', () => {
    const row = draw(STATES.row);
    expect(row.textContent).toBe('Job Certified public accountant');
    expect(row.getAttribute('role')).toBeNull();
    expect(row.querySelector('a, button, [role="button"], [tabindex="0"], svg')).toBeNull();
  });

  it('has the labels in a column where there is room, and over the words with larger text', () => {
    setViewport(390, 844);
    draw(STATES.row);
    expect(labelWidth('Job')).toBe('');
    setViewport(820, 1180);
    draw(STATES.row);
    expect(labelWidth('Job')).not.toBe('');
    draw(STATES.row, { textScale: 1.3 });
    expect(labelWidth('Job')).toBe('');
  });

  it('never cuts its words', () => {
    draw(STATES.longText);
    expect(screen.getByText(STATES.longText.text).style.webkitLineClamp).toBe('');
    expect(screen.getByText(STATES.longText.text).style.textOverflow).toBe('');
  });
});
