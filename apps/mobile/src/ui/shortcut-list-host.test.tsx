import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import type { JSX } from 'react';
import { beforeAll, beforeEach, expect, it, vi } from 'vitest';

import { linksFake } from '@/test/platform/links';
import { renderWithProviders } from '@/test/render';
import { resetRouterMock, routerModule } from '@/test/router-mock';

import { ShortcutListHost } from './shortcut-list-host';
import { useShortcut, useShortcutList } from './shortcuts';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('an interface icon loads no asset');
  },
}));

const FILE =
  'https://app.example.test/_expo/static/js/web/shortcut-list-dialog-0123456789abcdef.js';
/** The requests for the list's code, each answered when a case says so. */
const code = vi.hoisted(() => ({
  asked: [] as { come: () => Promise<unknown>; fail: () => void }[],
  forget: (): void => undefined,
}));

vi.mock('@/lib/on-demand', async (importOriginal) => {
  type Source = { useParts: () => unknown };
  const actual = await importOriginal<{ onDemand: (fetch: () => Promise<unknown>) => Source }>();
  return {
    ...actual,
    onDemand: (fetchParts: () => Promise<unknown>) => {
      const fresh = (): Source =>
        actual.onDemand(
          () =>
            new Promise((resolve, reject) => {
              code.asked.push({
                // The file itself is read with the first answer, so whoever answers waits for it.
                come: () => {
                  const parts = fetchParts();
                  resolve(parts);
                  return parts;
                },
                fail: () => {
                  reject(new Error(`Loading module ${FILE} failed.\n(error: ${FILE})`));
                },
              });
            }),
        );
      let source = fresh();
      code.forget = () => {
        source = fresh();
      };
      return { useParts: () => source.useParts() };
    },
  };
});

// The file itself is read once, before the first case: an answer that comes is then there at once,
// whichever case is the first to ask for it.
beforeAll(async () => {
  await import('./shortcut-list-dialog');
});

beforeEach(() => {
  resetRouterMock();
  // Each case starts with none of the list's code loaded.
  code.forget();
  code.asked = [];
});

function press(key: string): void {
  act(() => {
    linksFake.emitKey({
      key,
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      inTextField: false,
      preventDefault: () => undefined,
    });
  });
}

function openPage(path: string): void {
  act(() => {
    routerModule.router.push(path);
  });
}

/** The list's place, as shortcut-list-slot.tsx fills it once this file's code is there. */
function ShortcutListSlot(): JSX.Element | null {
  const { entries, close } = useShortcutList();
  return entries === null ? null : <ShortcutListHost count={entries.length} onClose={close} />;
}

function NextItem(): null {
  useShortcut({ key: 'j', description: 'Next item', handler: () => undefined });
  return null;
}

/** Waits until the list that took the frame's place has the focus on its close button. */
async function focusOnClose(): Promise<void> {
  await waitFor(() => {
    expect(document.activeElement).toBe(screen.getByTestId('shortcuts.dialog-close'));
  });
}

function draw(): HTMLElement {
  renderWithProviders(
    <>
      <NextItem />
      <button type="button">Before</button>
      <ShortcutListSlot />
    </>,
  );
  const before = screen.getByRole('button', { name: 'Before' });
  before.focus();
  return before;
}

async function answer(index: number, how: 'come' | 'fail'): Promise<void> {
  await act(async () => {
    await code.asked[index]?.[how]();
    await Promise.resolve();
  });
}

it('stands at ? with a loading row for each key, and closes while it waits', () => {
  const before = draw();
  expect(screen.queryByTestId('shortcuts.dialog')).toBeNull();
  expect(code.asked).toHaveLength(0);
  press('?');
  expect(screen.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeDefined();
  // `?` itself and the one key of the page.
  expect(screen.getByTestId('shortcuts.waiting').children).toHaveLength(2);
  const close = screen.getByTestId('shortcuts.dialog-close');
  expect(document.activeElement).toBe(close);
  fireEvent.click(close);
  expect(screen.queryByTestId('shortcuts.dialog')).toBeNull();
  expect(document.activeElement).toBe(before);
});

it('gives its place to the list, focus on its close button, and closing gives focus back', async () => {
  const before = draw();
  press('?');
  await answer(0, 'come');
  expect(await screen.findAllByTestId('shortcuts.dialog-row')).toHaveLength(2);
  expect(screen.queryByTestId('shortcuts.waiting')).toBeNull();
  // One dialog, which stands: nothing leaves and comes again.
  expect(screen.getAllByTestId('shortcuts.dialog')).toHaveLength(1);
  await focusOnClose();
  const close = screen.getByTestId('shortcuts.dialog-close');
  expect(document.activeElement).toBe(close);
  fireEvent.click(close);
  expect(screen.queryByTestId('shortcuts.dialog')).toBeNull();
  expect(document.activeElement).toBe(before);
});

it('opens the list itself once its code is there', async () => {
  draw();
  press('?');
  await answer(0, 'come');
  await screen.findAllByTestId('shortcuts.dialog-row');
  cleanup();
  draw();
  press('?');
  expect(screen.getAllByTestId('shortcuts.dialog-row')).toHaveLength(2);
  expect(code.asked).toHaveLength(1);
});

it('says that the code did not come, and tries again', async () => {
  draw();
  press('?');
  await answer(0, 'fail');
  expect(await screen.findByTestId('shortcuts.failed')).toBeDefined();
  expect(screen.getByTestId('shortcuts.dialog-close')).toBeDefined();
  fireEvent.click(screen.getByTestId('shortcuts.retry'));
  expect(await screen.findByTestId('shortcuts.waiting')).toBeDefined();
  await answer(1, 'come');
  expect(await screen.findAllByTestId('shortcuts.dialog-row')).toHaveLength(2);
});

it('closes when another page opens, also while it waits for its code', async () => {
  draw();
  press('?');
  expect(screen.getByTestId('shortcuts.waiting')).toBeDefined();
  openPage('/explore');
  expect(screen.queryByTestId('shortcuts.dialog')).toBeNull();
  await answer(0, 'come');
  expect(screen.queryByTestId('shortcuts.dialog')).toBeNull();
  press('?');
  expect(screen.getAllByTestId('shortcuts.dialog-row')).toHaveLength(2);
  openPage('/activity');
  expect(screen.queryByTestId('shortcuts.dialog')).toBeNull();
});

/** Two pages, of which the first stays under the second, as the navigator keeps it. */
function Pages(): JSX.Element {
  const covered = routerModule.usePathname() !== '/';
  return (
    <>
      <div style={covered ? { display: 'none' } : {}}>
        <h1 tabIndex={-1}>Fixture home</h1>
      </div>
      {covered ? <h1 tabIndex={-1}>Fixture office</h1> : null}
      <ShortcutListSlot />
    </>
  );
}

it.each(['waiting', 'open'] as const)(
  'closed by a link while it is %s, it leaves the focus on the page that opened',
  async (stage) => {
    renderWithProviders(<Pages />);
    press('?');
    if (stage === 'open') {
      await answer(0, 'come');
      await screen.findByTestId('shortcuts.dialog-row');
      await focusOnClose();
    }
    expect(document.activeElement).toBe(screen.getByTestId('shortcuts.dialog-close'));
    openPage('/office/fixture');
    expect(screen.queryByTestId('shortcuts.dialog')).toBeNull();
    await waitFor(() => {
      expect(document.activeElement?.textContent).toBe('Fixture office');
    });
  },
);
