import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { useState } from 'react';
import type { JSX } from 'react';
import { describe, expect, it, vi } from 'vitest';

import type * as WebHead from '@/platform/head/index.web';
import { renderWithProviders, setViewport } from '@/test/render';

import { Button } from './button';
import { Dialog } from './dialog';
import { Popover } from './popover';
import { Sheet } from './sheet';

// Overlays stacked on the web: a sheet opened from inside a dialog. Here the head module is its real
// web file, so the modal stack is what a browser gets.
vi.mock('@/platform/head', async () => {
  const web = await vi.importActual<typeof WebHead>('@/platform/head/index.web');
  return { head: web.head };
});
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('an interface icon loads no asset');
  },
}));

const DIALOG = 'post.create-dialog';
const SHEET = 'post.tag-sheet';
const OPENER = 'post.tag-row';

function Stack(): JSX.Element {
  const [sheetOpen, setSheetOpen] = useState(false);
  return (
    <>
      <Dialog
        open={true}
        onClose={() => undefined}
        size="lg"
        title="Fixture dialog"
        testID={DIALOG}
      >
        <Button
          variant="secondary"
          label="Fixture opener"
          onPress={() => {
            setSheetOpen(true);
          }}
          testID={OPENER}
        />
      </Dialog>
      <Sheet
        open={sheetOpen}
        onClose={() => {
          setSheetOpen(false);
        }}
        title="Fixture sheet"
        testID={SHEET}
      >
        <Button
          variant="secondary"
          label="Fixture row"
          onPress={() => undefined}
          testID="post.tag-office"
        />
      </Sheet>
    </>
  );
}

/** Every dialog of the page a screen reader can meet: one that is not inert, by role or by mark. */
function dialogsInReach(): Element[] {
  return [
    ...document.querySelectorAll('[role="dialog"], [role="alertdialog"], [aria-modal]'),
  ].filter((node) => node.closest('[inert]') === null);
}

/** Every element of the page that says it is modal without the role that allows it. */
function strayModals(): Element[] {
  return [...document.querySelectorAll('[aria-modal]')].filter(
    (node) => !['dialog', 'alertdialog'].includes(node.getAttribute('role') ?? ''),
  );
}

async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

describe('a sheet over a dialog on the web', () => {
  it('only the top overlay is modal, and the one under it is inert until it is on top again', async () => {
    cleanup();
    setViewport(1440, 900);
    renderWithProviders(<Stack />);
    await settle();
    expect(strayModals()).toEqual([]);
    expect(document.querySelector('[inert]')).toBeNull();

    fireEvent.click(screen.getByTestId(OPENER));
    await settle();
    expect(screen.getByTestId(SHEET)).toBeTruthy();
    expect(strayModals()).toEqual([]);
    const inert = [...document.querySelectorAll('[inert]')];
    expect(inert).toHaveLength(1);
    expect(inert[0]?.contains(screen.getByTestId(DIALOG))).toBe(true);
    expect(inert[0]?.contains(screen.getByTestId(SHEET))).toBe(false);
    expect(inert[0]?.hasAttribute('aria-modal')).toBe(false);
    expect(dialogsInReach()).toEqual([screen.getByTestId(SHEET)]);
    expect(screen.getByTestId(SHEET).getAttribute('aria-modal')).toBe('true');

    fireEvent.keyUp(document.activeElement ?? document.body, { key: 'Escape' });
    await settle();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1000));
    });
    expect(screen.queryByTestId(SHEET)).toBeNull();
    expect(document.querySelector('[inert]')).toBeNull();
    expect(strayModals()).toEqual([]);
    expect(dialogsInReach()).toEqual([screen.getByTestId(DIALOG)]);
    expect(screen.getByTestId(DIALOG).getAttribute('aria-modal')).toBe('true');
  });
});

describe('one overlay on the web', () => {
  const close = (): undefined => undefined;
  const row = (
    <Button variant="secondary" label="Fixture row" onPress={close} testID="post.tag-office" />
  );
  const anchor = { current: null };
  it.each([
    {
      what: 'a sheet',
      draw: (title: string) => (
        <Sheet open={true} onClose={close} title={title} testID={SHEET}>
          {row}
        </Sheet>
      ),
    },
    {
      what: 'a dialog',
      draw: (title: string) => (
        <Dialog open={true} onClose={close} title={title} testID={SHEET}>
          {row}
        </Dialog>
      ),
    },
    {
      what: 'a popover',
      draw: (title: string) => (
        <Popover open={true} onClose={close} anchor={anchor} label={title} testID={SHEET}>
          {row}
        </Popover>
      ),
    },
  ])(
    '$what is one dialog, by its own name, and stays so when it is drawn again',
    async ({ draw }) => {
      for (const [width, height] of [
        [390, 844],
        [1440, 900],
      ] as const) {
        cleanup();
        setViewport(width, height);
        const view = renderWithProviders(draw('First name'));
        await settle();
        for (const title of ['First name', 'Second name']) {
          view.rerender(draw(title));
          await settle();
          const frame = screen.getByTestId(SHEET);
          expect(dialogsInReach(), title).toEqual([frame]);
          expect(screen.getAllByRole('dialog'), title).toEqual([frame]);
          expect(screen.getByRole('dialog', { name: title })).toBe(frame);
          expect(frame.getAttribute('aria-modal')).toBe('true');
        }
        // The focus went into the overlay.
        expect(screen.getByTestId(SHEET).contains(document.activeElement)).toBe(true);
      }
    },
  );
});

describe('a sheet on its way out on the web', () => {
  it.each([
    { what: 'a phone sheet', width: 390, height: 844 },
    { what: 'its dialog', width: 1440, height: 900 },
  ] as const)(
    '$what can take no focus back from the screen a press on it opened',
    async ({ width, height }) => {
      cleanup();
      setViewport(width, height);
      const sheet = (open: boolean): JSX.Element => (
        <Sheet open={open} onClose={() => undefined} title="Fixture sheet" testID={SHEET}>
          <Button
            variant="secondary"
            label="Fixture row"
            onPress={() => undefined}
            testID="post.tag-office"
          />
        </Sheet>
      );
      const view = renderWithProviders(sheet(true));
      await settle();
      expect(document.querySelector('[inert]')).toBeNull();

      view.rerender(sheet(false));
      expect(screen.getByTestId(SHEET).closest('[inert]')).not.toBeNull();
      // Opened again before it has gone, it takes the focus as before.
      view.rerender(sheet(true));
      expect(document.querySelector('[inert]')).toBeNull();
    },
  );
});
