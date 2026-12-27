import { act, screen } from '@testing-library/react';
import type { JSX } from 'react';
import { Text } from 'react-native';
import { expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';

import { Dialog } from './components/dialog';
import { Sheet } from './components/sheet';
import { showToast, ToastHost } from './components/toast';
import { DarkScope, useTheme } from './theme';
import { color } from './tokens';

// Both libraries name their CommonJS build as `main`, which loads the phone's files; the module
// build is the one that runs on the web.
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('an interface icon loads no asset');
  },
}));

function Probe({ id }: { id: string }): JSX.Element {
  return <Text testID={id}>{useTheme().name}</Text>;
}

/** #RRGGBB as the rgb() form a computed style reports. */
function rgb(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16));
  return `rgb(${String(r)}, ${String(g)}, ${String(b)})`;
}

it('what opens over a dark part of a light app is dark too: a dialog, a sheet and a toast', async () => {
  renderWithProviders(
    <ToastHost>
      <Probe id="fixture.around" />
      <DarkScope>
        <Dialog open={true} size="sm" title="Dialog" onClose={vi.fn()} testID="fixture.dialog">
          <Probe id="fixture.in-dialog" />
        </Dialog>
        <Sheet open={true} title="Sheet" onClose={vi.fn()} testID="fixture.sheet">
          <Probe id="fixture.in-sheet" />
        </Sheet>
      </DarkScope>
    </ToastHost>,
  );
  expect(screen.getByTestId('fixture.around').textContent).toBe('light');
  expect(screen.getByTestId('fixture.in-dialog').textContent).toBe('dark');
  expect(screen.getByTestId('fixture.in-sheet').textContent).toBe('dark');
  act(() => {
    showToast({ kind: 'info', text: 'Said', testID: 'fixture.toast' });
  });
  const toast = await screen.findByTestId('fixture.toast');
  expect(window.getComputedStyle(toast).backgroundColor).toBe(rgb(color.dark.inverseBg));
});
