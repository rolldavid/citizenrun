import { cleanup, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';
import { space } from '@/ui/tokens';

import { OfficeResultWords } from './office-result-year';

describe('OfficeResultWords', () => {
  it('keeps room above and below words that wrap in their cell', () => {
    for (const viewport of [
      [430, 932],
      [820, 1180],
      [1440, 900],
    ] as const) {
      setViewport(viewport[0], viewport[1]);
      for (const textScale of [1, 1.3]) {
        cleanup();
        renderWithProviders(
          <OfficeResultWords text="Fixture Holder, Democratic" testID="probe.words" />,
          { textScale },
        );
        const words = screen.getByTestId('probe.words');
        // The words wrap, and are never cut.
        expect(window.getComputedStyle(words).whiteSpace).not.toBe('nowrap');
        // Two lines fill a row of the table's least height: the box round them keeps them off the
        // rows on either side.
        expect(words.parentElement?.style.paddingTop).toBe(`${String(space.x1)}px`);
        expect(words.parentElement?.style.paddingBottom).toBe(`${String(space.x1)}px`);
      }
    }
  });
});
