import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { size, space } from '@/ui/tokens';

import { QuietRow } from './quiet-row';
import type { QuietRowProps } from './quiet-row';
import { STATES } from './quiet-row.fixtures';

vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('an interface icon loads no asset');
  },
}));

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
  it('is a button that says its label and its words, a full target high', () => {
    const row = draw(STATES.row);
    expect(row.getAttribute('role')).toBe('button');
    expect(row.getAttribute('aria-label')).toBe('Job: Certified public accountant');
    expect(row.textContent).toBe('Job Certified public accountant');
    expect((row.firstElementChild as HTMLElement).style.minHeight).toBe(`${String(size.target)}px`);
    expect(draw(STATES.hover).getAttribute('aria-label')).toBe(
      'Military service Captain, Fixture Coast Guard Reserve, 2001',
    );
  });

  it('has its age under its words where it is given one', () => {
    const row = draw(STATES.lineNote);
    expect(row.textContent).toBe('Board president Last confirmed Fri, Feb 3, 2023.');
    expect(row.getAttribute('aria-label')).toBe(
      'Board president. Last confirmed Fri, Feb 3, 2023.',
    );
  });

  it('is a full target high as a line, over its own side of the room it is given', () => {
    for (const state of [STATES.line, STATES.lineNote]) {
      const reach = (draw(state).firstElementChild as HTMLElement).style;
      expect(reach.position).toBe('absolute');
      expect(-Number.parseFloat(reach.top)).toBe(space.x1);
    }
  });

  it('opens its source on a press', () => {
    const onPress = vi.fn();
    fireEvent.click(draw({ ...STATES.line, onPress }));
    expect(onPress).toHaveBeenCalledExactlyOnceWith();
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
    for (const state of [STATES.longText, STATES.line]) {
      draw(state);
      expect(screen.getByText(state.text).style.webkitLineClamp).toBe('');
      expect(screen.getByText(state.text).style.textOverflow).toBe('');
    }
  });
});
