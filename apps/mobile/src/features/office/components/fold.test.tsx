import type { TFunction } from '@citizenrun/shared';
import { cleanup, fireEvent, screen } from '@testing-library/react';
import type { JSX } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { getI18n } from '@/lib/i18n';
import { renderWithProviders } from '@/test/render';
import { Text } from '@/ui/components/text';

import { FoldControl, useFold } from './fold';

// react-native-svg names its CommonJS build as `main`, which loads the phone files; the module build is
// the one that draws on the web, and it looks an asset up through a module only the bundler provides.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a button loads no asset');
  },
}));

function List({ total }: { total: number }): JSX.Element {
  const fold = useFold(total, 3);
  return (
    <>
      {Array.from({ length: fold.shown }, (_, index) => (
        <Text key={index} role="body">
          {`row ${String(index + 1)}`}
        </Text>
      ))}
      <FoldControl
        fold={fold}
        total={String(total)}
        t={getI18n().getFixedT('en') as unknown as TFunction}
        testID="list-show-all"
      />
    </>
  );
}

const rows = (): number => screen.getAllByText(/^row \d+$/u).length;

describe('a folded list', () => {
  afterEach(cleanup);

  it('shows one or two rows more at once: a press for them would be a press too many', () => {
    for (const total of [3, 4, 5]) {
      cleanup();
      renderWithProviders(<List total={total} />);
      expect(rows()).toBe(total);
      expect(screen.queryByTestId('list-show-all')).toBeNull();
    }
  });

  it('folds a longer one, says how many there are, and opens and closes', () => {
    renderWithProviders(<List total={6} />);
    expect(rows()).toBe(3);
    const control = screen.getByTestId('list-show-all');
    expect(control.textContent).toBe('Show all 6');
    fireEvent.click(control);
    expect(rows()).toBe(6);
    expect(screen.getByTestId('list-show-all').textContent).toBe('Show fewer');
    fireEvent.click(screen.getByTestId('list-show-all'));
    expect(rows()).toBe(3);
  });
});
