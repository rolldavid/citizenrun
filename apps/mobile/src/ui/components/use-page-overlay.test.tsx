import { act, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import type { JSX } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import { resetRouterMock, routerModule } from '@/test/router-mock';

import { Dialog } from './dialog';
import type { DialogProps } from './dialog';
import { Sheet } from './sheet';

vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('an interface icon loads no asset');
  },
}));

// A phone keeps the screen under a new page mounted, and a sheet or a dialog stands in a window over
// both, so the page that a link or a notification opens would be covered by it.
function openPage(path: string): void {
  act(() => {
    routerModule.router.push(path);
  });
}

function fixtureDialog(props: Partial<DialogProps>, onClose: () => void): JSX.Element {
  return (
    <Dialog open={true} onClose={onClose} title="Fixture dialog" testID="fixture.dialog" {...props}>
      {null}
    </Dialog>
  );
}

beforeEach(() => {
  resetRouterMock();
});

describe('an overlay and the page under it', () => {
  it('a sheet closes when another page opens, and not before', () => {
    const onClose = vi.fn();
    renderWithProviders(
      <Sheet open={true} onClose={onClose} title="Fixture sheet" testID="fixture.sheet">
        {null}
      </Sheet>,
    );
    expect(screen.getByTestId('fixture.sheet')).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    openPage('/office/fixture');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('a dialog closes when another page opens', () => {
    const onClose = vi.fn();
    renderWithProviders(fixtureDialog({}, onClose));
    openPage('/office/fixture');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('a sheet opened on the new page stays', () => {
    const onClose = vi.fn();
    const sheet = (open: boolean): JSX.Element => (
      <Sheet open={open} onClose={onClose} title="Fixture sheet" testID="fixture.sheet">
        {null}
      </Sheet>
    );
    const { rerender } = renderWithProviders(sheet(false));
    openPage('/office/fixture');
    rerender(sheet(true));
    expect(onClose).not.toHaveBeenCalled();
  });

  it.each<[string, Partial<DialogProps>]>([
    ['must be answered', { dismissible: false }],
    ['is Create', { size: 'media' }],
  ])('a dialog that %s stays', (_, props) => {
    const onClose = vi.fn();
    renderWithProviders(fixtureDialog(props, onClose));
    openPage('/office/fixture');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('the focus goes to the page that opened, and not to what opened the dialog', async () => {
    function App(): JSX.Element {
      const [open, setOpen] = useState(true);
      const covered = routerModule.usePathname() !== '/';
      return (
        <>
          <div style={covered ? { display: 'none' } : {}}>
            <h1 tabIndex={-1}>Fixture home</h1>
          </div>
          {covered ? <h1 tabIndex={-1}>Fixture office</h1> : null}
          {fixtureDialog({ open }, () => {
            setOpen(false);
          })}
        </>
      );
    }
    renderWithProviders(<App />);
    openPage('/office/fixture');
    await waitFor(() => {
      expect(screen.queryByTestId('fixture.dialog')).toBeNull();
    });
    await waitFor(() => {
      expect(document.activeElement?.textContent).toBe('Fixture office');
    });
  });
});
